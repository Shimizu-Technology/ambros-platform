# Slice N4: who a campaign goes to, worked out from our own records each time it's asked (never
# a stored copy of anyone's phone or email). A segment is a small hash saved on the campaign:
#
#   { "kind" => "all_opted_in" }                                   every member who said yes to emails
#   { "kind" => "island", "branch_id" => 1 }                       members whose phone is from that island
#   { "kind" => "drawing_entrants", "reward_item_id" => 5 }        entered that prize drawing (nil: any)
#   { "kind" => "redeemed_recently", "days" => 30 }                got a prize or entered a drawing lately
#   { "kind" => "notify_waiting", "target_type" => "promotion",    still waiting on Notify me for it
#     "target_id" => 7 }
#   { "kind" => "inactive", "days" => 60 }                         no points earned or spent lately
#   { "kind" => "list", "member_list_id" => 3 }                    on an imported list
#
# .account_ids gives the active members in the segment. Who actually gets the email is narrower:
# MarketingEligibility (said yes, confirmed, not unsubscribed, 21+, active) and a phone from one of
# our four islands (PLAN rule: never market to anyone outside them), checked again at send time.
module CampaignSegment
  class Invalid < StandardError; end

  KINDS = %w[all_opted_in island drawing_entrants redeemed_recently notify_waiting inactive list].freeze
  DAYS = 1..365
  # The calling code of each island's phones, by the branch's territory code.
  ISLAND_PREFIXES = { "GU" => "+1671", "MP" => "+1670", "PW" => "+680", "AS" => "+1684" }.freeze
  SAMPLE_SIZE = 5
  ELIGIBILITY_REASONS = %w[not_opted_in email_unverified suppressed no_contact not_age_verified not_active
                           outside_islands].freeze

  Preview = Data.define(:count, :eligible_count, :sample, :not_eligible)

  module_function

  # A clean copy with string keys, or Invalid with a sentence staff can read.
  def normalize(raw)
    raw = raw.to_unsafe_h if raw.respond_to?(:to_unsafe_h)
    raw = {} unless raw.is_a?(Hash)
    raw = raw.transform_keys(&:to_s)
    kind = raw["kind"].to_s
    raise Invalid, "Choose who gets this email." unless KINDS.include?(kind)

    case kind
    when "all_opted_in" then { "kind" => kind }
    when "island"
      branch = Branch.find_by(id: id_from(raw["branch_id"]))
      raise Invalid, "Choose an island." if branch.nil? || !ISLAND_PREFIXES.key?(branch.territory_code)

      { "kind" => kind, "branch_id" => branch.id }
    when "drawing_entrants"
      id = id_from(raw["reward_item_id"])
      raise Invalid, "That prize drawing no longer exists." if id && !RewardItem.exists?(id: id, kind: "raffle")

      { "kind" => kind, "reward_item_id" => id }
    when "redeemed_recently", "inactive" then { "kind" => kind, "days" => days_from(raw["days"]) }
    when "notify_waiting"
      type = raw["target_type"].to_s
      raise Invalid, "Choose what they're waiting for." unless NotifyInterest::TARGETS.key?(type)

      id = id_from(raw["target_id"])
      raise Invalid, "Choose what they're waiting for." if id.nil? || NotifyInterest.target_class(type).find_by(id: id).nil?

      { "kind" => kind, "target_type" => type, "target_id" => id }
    when "list"
      list = MemberList.find_by(id: id_from(raw["member_list_id"]))
      raise Invalid, "Choose a list." if list.nil?

      { "kind" => kind, "member_list_id" => list.id }
    end
  end

  def id_from(value)
    StaffAbility.strict_id(value.to_s)
  end

  def days_from(value)
    days = value.to_s.strip.match?(/\A\d{1,3}\z/) ? value.to_i : nil
    raise Invalid, "Choose a number of days from #{DAYS.first} to #{DAYS.last}." unless days && DAYS.cover?(days)

    days
  end

  # Ids of the active members in a saved (already normalized) segment, sorted. A drawing, island
  # or list removed since it was saved just matches nobody.
  def account_ids(segment, now: Time.current)
    segment = segment.to_h.transform_keys(&:to_s)
    active = ConsumerAccount.where(status: "active")
    scope =
      case segment["kind"]
      when "all_opted_in" then active.where(email_marketing_opt_in: true)
      when "island"
        code = Branch.find_by(id: segment["branch_id"])&.territory_code
        return ISLAND_PREFIXES.key?(code) ? island_ids(active, code) : []
      when "drawing_entrants"
        entries = RewardRedemption.where(kind: "raffle_entry").where.not(status: "cancelled")
        entries = entries.where(reward_item_id: segment["reward_item_id"]) if segment["reward_item_id"]
        active.where(id: entries.select(:consumer_account_id))
      when "redeemed_recently"
        recent = RewardRedemption.where.not(status: "cancelled").where(created_at: (now - segment["days"].days)..)
        active.where(id: recent.select(:consumer_account_id))
      when "notify_waiting"
        active.where(id: NotifyInterest.active.for_target(segment["target_type"], segment["target_id"])
                                       .select(:consumer_account_id))
      when "inactive"
        since = now - segment["days"].days
        active.where(created_at: ...since)
              .where.not(id: RewardLedgerEntry.where(created_at: since..).select(:consumer_account_id))
      when "list"
        active.where(id: MemberListEntry.where(member_list_id: segment["member_list_id"]).select(:consumer_account_id))
      else return []
      end
    scope.order(:id).pluck(:id)
  end

  # Phones are encrypted, so the island is read in Ruby, a page at a time.
  def island_ids(scope, territory_code)
    prefix = ISLAND_PREFIXES.fetch(territory_code)
    ids = []
    scope.in_batches(of: 1000) do |batch|
      batch.pluck(:id, :phone_e164).each { |id, phone| ids << id if phone.to_s.start_with?(prefix) }
    end
    ids.sort
  end

  def island_phone?(account)
    phone = account.phone_e164.to_s
    ISLAND_PREFIXES.each_value.any? { |prefix| phone.start_with?(prefix) }
  end

  # nil when the member may get a campaign email now, otherwise why not (a SKIP_WORDS key).
  def ineligible_reason(account)
    return "not_active" if account.nil?

    ineligible_reasons([ account ]).fetch(account.id)
  end

  # { account id => nil or a SKIP_WORDS key } for many accounts, in two consent queries
  # (MarketingEligibility.check_many) plus the island check. The sender checks every row it claims
  # this way, and the preview uses it in pages.
  def ineligible_reasons(accounts)
    by_id = accounts.index_by(&:id)
    MarketingEligibility.check_many(accounts, "email").to_h do |id, result|
      account = by_id.fetch(id)
      reason = if !result.allowed? then result.reason.to_s
      elsif !island_phone?(account) then "outside_islands"
      end
      [ id, reason ]
    end
  end

  # The screen's preview: how many members are in it, how many could get the email today, why the
  # rest can't, and up to SAMPLE_SIZE masked member codes (never a phone, email or name). A page of
  # PREVIEW_PAGE members at a time, two consent queries per page.
  PREVIEW_PAGE = 1000

  def preview(segment, now: Time.current)
    ids = account_ids(normalize(segment), now: now)
    eligible = 0
    sample = []
    reasons = Hash.new(0)
    ids.each_slice(PREVIEW_PAGE) do |slice|
      accounts = ConsumerAccount.where(id: slice).order(:id).to_a
      verdicts = ineligible_reasons(accounts)
      accounts.each do |account|
        reason = verdicts[account.id]
        if reason
          reasons[reason] += 1
        else
          eligible += 1
          sample << account.masked_reference if sample.size < SAMPLE_SIZE
        end
      end
    end
    Preview.new(count: ids.size, eligible_count: eligible, sample: sample, not_eligible: reasons.to_h)
  end

  # "Members on Guam Headquarters", for the list and the report.
  def describe(segment)
    segment = segment.to_h.transform_keys(&:to_s)
    case segment["kind"]
    when "all_opted_in" then "Everyone who said yes to emails"
    when "island" then "Members on #{Branch.find_by(id: segment['branch_id'])&.name || 'an island'}"
    when "drawing_entrants"
      title = segment["reward_item_id"] && RewardItem.find_by(id: segment["reward_item_id"])&.title
      title ? "Entered the drawing “#{title}”" : "Entered any prize drawing"
    when "redeemed_recently" then "Got a prize or entered a drawing in the last #{segment['days']} days"
    when "notify_waiting"
      type = segment["target_type"].to_s
      title = NotifyInterest::TARGETS.key?(type) ? NotifyInterest.target_class(type).find_by(id: segment["target_id"])&.title : nil
      "Waiting on Notify me for “#{title || 'something removed'}”"
    when "inactive" then "No points earned or spent in the last #{segment['days']} days"
    when "list" then "On the list “#{MemberList.find_by(id: segment['member_list_id'])&.name || 'removed'}”"
    else "Nobody chosen yet"
    end
  end
end
