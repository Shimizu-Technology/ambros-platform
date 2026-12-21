# Members (slice M1, `current.members`, sensitive): what staff see after an exact lookup. A member
# is shown by a masked member code and the masked phone only, never the whole number, email or
# anything else about them.
#
# The detail address carries a short-lived token instead of the account id: signed, bound to the
# staff member who looked the member up, and good for TOKEN_TTL. Ids are sequential, so a raw id
# would let anyone with the permission walk every member; a token can't be guessed, forged or
# passed to someone else.
class AdminMemberHistory
  PER_PAGE = 25
  TOKEN_TTL = 30.minutes
  TOKEN_PURPOSE = "admin_member_view".freeze
  # A pickup or drawing code as staff might type it: "CG-7K3QXM", "cg 7k3qxm" or just "7K3QXM".
  PICKUP_CODE_FORMAT = /\A(?:CG-?)?([A-Z0-9]{6})\z/
  MEMBER_CODE_FORMAT = /\ACGR-?([A-Z0-9]{10})\z/

  # Staff can find and open a member who finished signing up, paused (slice M2) or not.
  VISIBLE_STATUSES = %w[active suspended].freeze

  STATUS_WORDS = {
    "active" => "Active", "suspended" => "Paused", "pending_verification" => "Not finished signing up",
    "closed" => "Closed"
  }.freeze

  class << self
    def token_for(account, staff_user)
      verifier.generate({ "a" => account.id, "s" => staff_user.id }, purpose: TOKEN_PURPOSE, expires_in: TOKEN_TTL)
    end

    # The member a token points at, only for the staff member it was made for, only while it's
    # fresh, and only while the account is still open. nil otherwise.
    def account_for(token, staff_user)
      data = verifier.verified(token.to_s, purpose: TOKEN_PURPOSE)
      return nil unless data.is_a?(Hash) && data["s"] == staff_user.id

      id = StaffAbility.strict_id(data["a"])
      id && ConsumerAccount.find_by(id: id, status: VISIBLE_STATUSES)
    rescue ActiveSupport::MessageVerifier::InvalidSignature, ArgumentError
      nil
    end

    def normalize_member_code(raw)
      match = MEMBER_CODE_FORMAT.match(tidy(raw))
      match && "CGR-#{match[1]}"
    end

    def normalize_pickup_code(raw)
      match = PICKUP_CODE_FORMAT.match(tidy(raw))
      match && "CG-#{match[1]}"
    end

    private

    def tidy(raw)
      raw.to_s.upcase.gsub(/[\s–—]/, "").tr("_", "-")
    end

    def verifier
      @verifier ||= ActiveSupport::MessageVerifier.new(
        Rails.application.key_generator.generate_key("ambros-platform/admin-member-view/v1", 32),
        digest: "SHA256", serializer: JSON, url_safe: true
      )
    end
  end

  def initialize(account)
    @account = account
  end

  # The balance is the ledger's sum (as everywhere else); opening credits count as earned, corrections and reversals as adjustments.
  def summary(token)
    sums = RewardLedgerEntry.where(consumer_account_id: @account.id).group(:entry_kind).sum(:delta_points)
    {
      id: token,
      member_reference: @account.masked_reference,
      phone_masked: staff_phone_mask,
      status: @account.status,
      status_label: STATUS_WORDS.fetch(@account.status, @account.status),
      joined_at: (@account.phone_verified_at || @account.created_at).iso8601,
      points_balance: sums.values.sum,
      points_earned: sums.values_at("qr_claim", "legacy_code_claim", "legacy_opening_balance").compact.sum,
      points_spent: -sums.fetch("redemption", 0),
      points_returned: sums.fetch("redemption_refund", 0),
      points_adjusted: sums.values_at("staff_adjustment", "legacy_adjustment", "legacy_reversal").compact.sum,
      waiting_pickups: @account.reward_redemptions.where(kind: "pickup", status: "pending_pickup").count,
      suspension: suspension,
      consent: consent
    }
  end

  CONSENT_HISTORY_LIMIT = 50
  CONSENT_REFUSAL_WORDS = {
    not_active: "Not sent while the account is paused",
    no_contact: "No email on file",
    not_opted_in: "Off",
    suppressed: "Off: this contact unsubscribed",
    not_age_verified: "Not sent: 21+ not confirmed",
    email_unverified: "On, waiting for the email to be confirmed"
  }.freeze

  # Slice N2: each channel's status as the senders see it (MarketingEligibility), and the newest
  # consent events for this account or its current phone and email. Read-only, with no phone,
  # email or consent wording: the version names the words.
  def consent
    channels = ConsentEvent::CHANNELS.to_h do |channel|
      result = MarketingEligibility.check(@account, channel)
      cols = ConsentRecorder::COLUMNS.fetch(channel)
      [ channel, {
        opted_in: @account[cols[:flag]] == true,
        sendable: result.allowed?,
        status_label: result.allowed? ? "On" : CONSENT_REFUSAL_WORDS.fetch(result.reason),
        since: @account[cols[:at]]&.iso8601
      } ]
    end
    channels.merge(email_on_file: @account.email.present?, email_verified: @account.email_verified_at.present?,
                   history: consent_history)
  end

  # Points history, newest first: [rows, next_cursor]. The cursor is the last row's id (the rows
  # are this member's only, so it can't reach anyone else's).
  def ledger_page(before: nil)
    scope = @account.reward_ledger_entries
                    .includes({ reward_qr_code: { reward_qr_batch: :brand } }, { reward_redemption: :reward_item },
                              :adjusted_by_staff_user)
                    .order(id: :desc)
    page(scope, before) { |entry| ledger_row(entry) }
  end

  # Pickups and drawing entries, newest first: [rows, next_cursor].
  def redemptions_page(before: nil)
    scope = @account.reward_redemptions
                    .includes(:reward_item, :pickup_store, :id_checked_by_staff_user, :no_show_by_staff_user,
                              :cancelled_by_staff_user)
                    .order(id: :desc)
    page(scope, before) { |redemption| redemption_row(redemption) }
  end

  private

  # Why and since when a paused account is paused, and who paused it. nil when it isn't.
  def suspension
    return nil unless @account.suspended?

    {
      suspended_at: @account.suspended_at.iso8601,
      reason: @account.suspended_reason,
      by: RewardShopPayload.staff_name(@account.suspended_by_staff_user)
    }
  end

  def consent_history
    scope = ConsentEvent.where(consumer_account_id: @account.id)
    ConsentEvent::CHANNELS.each do |channel|
      hmac = ConsentEvent.contact_hmac(channel, ConsentRecorder.account_contact(@account, channel))
      scope = scope.or(ConsentEvent.where(channel: channel, contact_hmac: hmac)) if hmac
    end
    scope.newest_first.limit(CONSENT_HISTORY_LIMIT).map do |event|
      {
        id: event.id,
        channel: event.channel,
        action: event.action,
        source: event.source,
        source_label: ConsentEvent::SOURCE_WORDS.fetch(event.source, event.source),
        consent_text_version: event.consent_text_version,
        # A row from another account (open or closed) with the same phone or email.
        other_account: event.consumer_account_id != @account.id,
        occurred_at: event.occurred_at.iso8601
      }
    end
  end

  # Staff see the last two digits only ("•••-•••-••23"): enough to check with a caller, too little
  # to be someone's number. The member's own app keeps its four-digit mask.
  def staff_phone_mask
    phone = @account.phone_e164.to_s
    return nil if phone.length < 2

    "•••-•••-••#{phone[-2..]}"
  end

  def page(scope, before)
    scope = scope.where(id: ...before) if before
    rows = scope.limit(PER_PAGE + 1).to_a
    more = rows.size > PER_PAGE
    rows = rows.first(PER_PAGE)
    [ rows.map { |row| yield row }, more ? rows.last.id.to_s : nil ]
  end

  def ledger_row(entry)
    batch = entry.reward_qr_code&.reward_qr_batch
    redemption = entry.reward_redemption
    {
      id: entry.id,
      kind: entry.entry_kind,
      points: entry.delta_points,
      description: ledger_words(entry, batch, redemption),
      brand: batch&.brand&.name,
      batch_label: batch&.label,
      pickup_code: redemption&.confirmation_code,
      redemption_id: redemption&.id,
      adjustment: adjustment(entry),
      created_at: entry.created_at.iso8601
    }
  end

  # A staff adjustment's reason, staff note and who made it; nil for every other row.
  def adjustment(entry)
    return nil unless entry.entry_kind == "staff_adjustment"

    {
      reason: entry.adjustment_reason,
      note: entry.adjustment_note,
      by: RewardShopPayload.staff_name(entry.adjusted_by_staff_user)
    }
  end

  def ledger_words(entry, batch, redemption)
    case entry.entry_kind
    when "qr_claim"
      batch&.brand ? "Scanned a #{batch.brand.name} card" : "Scanned a QR card"
    when "redemption"
      title = redemption&.reward_item&.title || "a prize"
      redemption&.kind == "raffle_entry" ? "Entered the drawing for #{title}" : "Booked #{title} for pickup"
    when "redemption_refund"
      refund_words(redemption)
    when "staff_adjustment"
      RewardLedgerEntry.adjustment_words(entry.adjustment_reason)
    else
      entry.reason
    end
  end

  def refund_words(redemption)
    return "Points returned: the drawing was called off" if redemption&.kind == "raffle_entry"

    case redemption&.status
    when "no_show" then "Points returned: no-show"
    when "expired" then "Points returned: nobody picked it up in time"
    when "cancelled"
      redemption.cancel_source == "staff" ? "Points returned: cancelled by staff" : "Points returned: the member cancelled"
    else "Points returned"
    end
  end

  def redemption_row(redemption)
    store = redemption.pickup_store
    {
      id: redemption.id,
      confirmation_code: redemption.confirmation_code,
      kind: redemption.kind,
      status: redemption.status,
      item_title: redemption.reward_item.title,
      selected_size: redemption.selected_size,
      entries: redemption.entries,
      points_spent: redemption.points_spent,
      pickup_store: store && { id: store.id, name: store.name },
      pickup_date: redemption.pickup_date&.iso8601,
      pickup_window_label: redemption.window_label,
      expires_at: redemption.expires_at&.iso8601,
      created_at: redemption.created_at.iso8601,
      collected_at: redemption.id_checked_at&.iso8601,
      collected_by: redemption.status == "fulfilled" ? RewardShopPayload.staff_name(redemption.id_checked_by_staff_user) : nil,
      no_show_at: redemption.no_show_at&.iso8601,
      no_show_by: redemption.status == "no_show" ? RewardShopPayload.staff_name(redemption.no_show_by_staff_user) : nil,
      cancelled_at: redemption.cancelled_at&.iso8601,
      cancel_source: redemption.cancel_source,
      cancelled_by: redemption.cancel_source == "staff" ? RewardShopPayload.staff_name(redemption.cancelled_by_staff_user) : nil,
      expired_at: redemption.expired_at&.iso8601
    }
  end
end
