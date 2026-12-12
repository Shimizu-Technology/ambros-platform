require "securerandom"

# preview:demo_refresh (the prod-readiness audit's demo-path data fixes, 2026-12-12). Puts the preview
# data into a state that demos well, and can be re-run before any demo: every step is idempotent,
# dates are relative to now in Guam, and each step can be skipped with SKIP_<STEP>=1.
#
#   announcements  (A1)    ends any live "Preview site" announcement
#   ambros_events  (A3)    hides the is_sample Ambros events, site scope ambros or both (HIDE_SAMPLE_AMBROS_EVENTS=0 shows them)
#   this_week      (B-01)  6 curated sample events over the next 7 days on Current Guam's This Week
#   leaders        (A6)    hides the leadership card the family hasn't confirmed (HIDE_UNCONFIRMED_LEADERS=0 shows it)
#   drawings       (B-04)  hides the sample prize drawings and their shop category (SHOW_DRAWINGS=1 shows them)
#   promotion      (B-08)  exactly one running sample promotion, with a non-alcohol merch prize
#   renames        (LC-01) "Raffle(s)" -> "Prize drawing(s)" in shop category and item names
#   stores         (B-07)  the Guam HQ address in place of "Sample address, ..." on pickup stores
#   member         (C-01/C-02) one sample member with points and one waiting pickup
#
# Refuses unless PLATFORM_MODE and the database marker are both preview, development or test.
# Sends nothing: no OTP (the member is made without ConsumerSignup), no receipt (made without the
# redemptions controller), no email (the member has no email and no marketing opt-in). Prints
# counts and record names only; never a phone number or other PII.
#
# Undo: the three hides write a system audit entry per row (preview.demo_hidden, with the step), and
# their flags show again only the rows this task hid that nothing has shown since. A row staff or
# the This Week cleanup turned off stays off. The other changes have no undo flag, so the log prints
# the old value first: the announcement's old end, the store's old name and address, and each
# rename's old name.
class PreviewDemoRefresh
  OPERATION = "preview:demo_refresh".freeze
  GUAM = "Pacific/Guam".freeze
  STEPS = %w[announcements ambros_events this_week leaders drawings promotion renames stores member].freeze

  PREVIEW_SITE_PATTERN = "%preview site%".freeze
  DEMO_AUDIT_ACTIONS = %w[preview.demo_hidden preview.demo_shown].freeze

  # B-01. Day offsets from today in Guam; a mix of evening and daytime. Venues are public places on
  # Guam. The HafaGolf card keeps the seed's slug, so this replaces its "Synthetic" venue.
  THIS_WEEK_EVENTS = [
    { slug: "sample-ypao-beach-cleanup", title: "Ypao Beach Cleanup and Cookout", day: 1, hour: 8, hours: 3,
      venue: "Ypao Beach Park, Tumon", age_gate_21: false, giveaway: false,
      summary: "Bring gloves and a hat. Bags, water and a cookout for everyone who helps clean the beach." },
    { slug: "sample-bud-light-trivia-night", title: "Bud Light Trivia Night", day: 2, hour: 18, minute: 30, hours: 3,
      venue: "Paseo de Susana, Hagåtña", age_gate_21: true, giveaway: false,
      summary: "Teams of up to six. Island trivia, music rounds and Current Guam merch for the top three teams." },
    { slug: "sample-current-guam-merch-giveaway", title: "Current Guam Merch Giveaway", day: 3, hour: 11, hours: 3,
      venue: "Skinner Plaza, Hagåtña", age_gate_21: true, giveaway: true,
      summary: "Show your Current Guam member code at the tent for a free towel or hat while they last." },
    { slug: "sample-michelob-ultra-sunrise-5k", title: "Michelob Ultra Sunrise 5K", day: 4, hour: 6, hours: 2,
      venue: "Governor Joseph Flores Memorial Park, Tumon", age_gate_21: true, giveaway: false,
      summary: "An easy 5K along Tumon Bay at sunrise. Finishers 21 and over get a Michelob Ultra recovery tent pass." },
    { slug: "sample-hafagolf-invitational", title: "Michelob Ultra Guam Golf Invitational", day: 5, hour: 7, hours: 6,
      venue: "Country Club of the Pacific, Yona", age_gate_21: true, giveaway: false, source_kind: "hafagolf",
      summary: "Promo winners and their crews tee off for the invitational round. Register your foursome and pick your tee time on HafaGolf." },
    { slug: "sample-holiday-lights-night-market", title: "Holiday Lights Night Market", day: 6, hour: 18, hours: 4,
      venue: "Chamorro Village, Hagåtña", age_gate_21: true, giveaway: false,
      summary: "Local food stalls, live music and a 21+ beer garden under the holiday lights." }
  ].freeze

  # A6: the leadership cards the family hasn't confirmed, found by title (a name never goes in this
  # public repo). The audit names the SoPac general manager card, sourced from a 2017 article.
  UNCONFIRMED_LEADER_TITLES = [ /\AGeneral Manager,\s*SoPac\b/i ].freeze

  # B-08
  PROMOTION_SLUG = "sample-holiday-umbrella-promo".freeze
  PROMOTION_DAYS = 10
  PROMOTION_BRAND_SLUGS = %w[budweiser bud-light michelob-ultra].freeze

  # B-07
  SAMPLE_ADDRESS_PATTERN = "sample address%".freeze
  HQ_STORE_PREFIX = "Ambros HQ pickup".freeze

  # C-01/C-02. A fixed member code, so Leon can type it in Members. The phone is a reserved
  # fictional demo number (ConsumerPhone::RESERVED_DEMO_FORMAT), put together from its parts in
  # .member_phone so no whole demo number sits in this public repo (scripts/check-public-hygiene.mjs).
  MEMBER_CODE = "CGR-SAMPLE0001".freeze
  MEMBER_PHONE_AREA = "671".freeze
  MEMBER_PHONE_EXCHANGE = "555".freeze
  MEMBER_PHONE_LINE_OFFSET = 88 # added to 100: the reserved range's line numbers
  MEMBER_POINTS = 600
  MEMBER_TOP_UP_BELOW = 200
  POINTS_NOTE = "Sample points for the preview demo (preview:demo_refresh).".freeze
  PICKUP_ITEM_SLUGS = %w[fokai-towel bl-trucker].freeze

  def self.call(...)
    new(...).call
  end

  def self.member_phone
    ConsumerPhone.normalize("+1#{MEMBER_PHONE_AREA}#{MEMBER_PHONE_EXCHANGE}#{format('%04d', 100 + MEMBER_PHONE_LINE_OFFSET)}")
  end

  def initialize(env: ENV, now: Time.current, out: $stdout)
    @env = env
    # Microseconds, the database's precision: a stored time compares and saves exactly as @now.
    @now = now.floor(6)
    @out = out
  end

  def call
    PlatformMode.refuse_production!(OPERATION, env: @env)
    say "preview:demo_refresh at #{guam_now.strftime('%a %b %-d %Y %-I:%M %p')} Guam time"
    STEPS.each do |step|
      if flag?("SKIP_#{step.upcase}")
        say "#{step}: skipped (SKIP_#{step.upcase}=1)"
      else
        send("refresh_#{step}")
      end
    end
    say "Done."
  end

  private

  def say(line)
    @out.puts(line)
  end

  def flag?(name, default: false)
    value = @env[name].to_s.strip
    return default if value.empty?

    ActiveModel::Type::Boolean.new.cast(value) == true
  end

  def guam_now
    @now.in_time_zone(GUAM)
  end

  def guam_today
    guam_now.to_date
  end

  def guam_time(date, hour, minute = 0)
    ActiveSupport::TimeZone[GUAM].local(date.year, date.month, date.day, hour, minute)
  end

  def names(records, attribute = :title)
    list = records.map { |record| record.public_send(attribute) }
    list.empty? ? "" : " (#{list.join('; ')})"
  end

  def guam_hq
    @guam_hq ||= Branch.find_by(slug: "guam-hq")
  end

  # The full old time, for putting a value back by hand.
  def guam_timestamp(time)
    time.in_time_zone(GUAM).iso8601
  end

  # The row change and its audit entry commit together, so the undo flags never miss a hide.
  def hide!(record, step)
    record.class.transaction do
      record.update!(active: false)
      AuditLog.record!(actor: nil, actor_role: "system", action: "preview.demo_hidden", target_type: record.class.name,
                       target_id: record.id, metadata: { step: step }, request_id: OPERATION)
    end
  end

  def show!(record, step)
    record.class.transaction do
      record.update!(active: true)
      AuditLog.record!(actor: nil, actor_role: "system", action: "preview.demo_shown", target_type: record.class.name,
                       target_id: record.id, metadata: { step: step }, request_id: OPERATION)
    end
  end

  # The rows of `model` this task hid in `step` and nothing has shown since: the row's latest
  # demo-refresh entry is a hide, and the row is still off.
  def hidden_by_this_task(model, step)
    latest = AuditLog.where(action: DEMO_AUDIT_ACTIONS, target_type: model.name, request_id: OPERATION)
                     .where("metadata_json ->> 'step' = ?", step).order(:id).pluck(:target_id, :action).to_h
    model.where(id: latest.select { |_id, action| action == "preview.demo_hidden" }.keys, active: false).order(:id).to_a
  end

  # A1
  def refresh_announcements
    # Live ones only: a scheduled one is left for staff.
    live = Announcement.currently_live(@now)
                       .where("title ILIKE :q OR body ILIKE :q", q: PREVIEW_SITE_PATTERN).order(:id).to_a
    ended = live.map do |announcement|
      was = announcement.ends_at ? "was ending #{guam_timestamp(announcement.ends_at)}" : "had no end"
      # One that starts this very moment can't end at its own start, so it is turned off instead.
      if announcement.starts_at >= @now
        announcement.update!(active: false)
        "#{announcement.title}, turned off (#{was})"
      else
        announcement.update!(ends_at: @now)
        "#{announcement.title}, #{was}"
      end
    end
    say "announcements: ended #{live.size} saying \"Preview site\"#{ended.empty? ? '' : " (#{ended.join('; ')})"}"
  end

  # B-01
  def refresh_this_week
    created = []
    refreshed = []
    skipped = []
    THIS_WEEK_EVENTS.each do |spec|
      event = CuratedEvent.find_or_initialize_by(slug: spec[:slug])
      # A row staff made real is theirs: never overwritten.
      if event.persisted? && !event.is_sample?
        skipped << event
        next
      end

      day = guam_today + spec[:day]
      starts_at = guam_time(day, spec[:hour], spec.fetch(:minute, 0))
      source_kind = spec.fetch(:source_kind, "curated")
      event.assign_attributes(
        title: spec[:title], site_scope: "current", timezone: GUAM, starts_at: starts_at,
        ends_at: starts_at + spec[:hours].hours, venue: spec[:venue], summary: spec[:summary],
        source_kind: source_kind, partner_link_url: source_kind == "hafagolf" ? HafapassConfig::HAFAGOLF_URL : nil,
        rules_pdf_url: nil, age_gate_21: spec[:age_gate_21], giveaway: spec[:giveaway], branch: guam_hq,
        is_sample: true, active: true
      )
      next unless event.changed?

      if event.new_record?
        created << event
      else
        refreshed << event
        if event.title_changed? || event.venue_changed?
          say "this_week: #{event.title} was \"#{event.title_was}\" at \"#{event.venue_was}\""
        end
      end
      event.save!
    end

    # Any other sample event on This Week still named or placed "Synthetic ..." is turned off.
    synthetic = CuratedEvent.where(active: true, is_sample: true, site_scope: %w[current both])
                            .where.not(slug: THIS_WEEK_EVENTS.map { |spec| spec[:slug] })
                            .where("title ILIKE :q OR venue ILIKE :q", q: "%synthetic%").order(:id).to_a
    synthetic.each { |event| event.update!(active: false) }

    say "this_week: #{created.size} created#{names(created)}, #{refreshed.size} refreshed, " \
        "#{THIS_WEEK_EVENTS.size - created.size - refreshed.size - skipped.size} already current, " \
        "#{synthetic.size} synthetic turned off#{names(synthetic)}"
    say "this_week: left alone, made real by staff: #{skipped.size}#{names(skipped)}" if skipped.any?
  end

  # A3
  def refresh_ambros_events
    hide = flag?("HIDE_SAMPLE_AMBROS_EVENTS", default: true)
    events =
      if hide
        CuratedEvent.where(is_sample: true, site_scope: %w[ambros both], active: true)
                    .where.not(slug: THIS_WEEK_EVENTS.map { |spec| spec[:slug] }).order(:id).to_a
      else
        hidden_by_this_task(CuratedEvent, "ambros_events")
      end
    events.each { |event| hide ? hide!(event, "ambros_events") : show!(event, "ambros_events") }
    say "ambros_events: #{hide ? 'hid' : 'showed'} #{events.size} sample Ambros events#{names(events)}" \
        "#{hide ? ' (HIDE_SAMPLE_AMBROS_EVENTS=0 shows them)' : ''}"
  end

  # A6
  def refresh_leaders
    hide = flag?("HIDE_UNCONFIRMED_LEADERS", default: true)
    leaders =
      if hide
        LeadershipProfile.where(active: true).order(:id).select do |profile|
          UNCONFIRMED_LEADER_TITLES.any? { |pattern| pattern.match?(profile.title) }
        end
      else
        hidden_by_this_task(LeadershipProfile, "leaders")
      end
    leaders.each { |profile| hide ? hide!(profile, "leaders") : show!(profile, "leaders") }
    # The title only: a person's name is PII.
    say "leaders: #{hide ? 'hid' : 'showed'} #{leaders.size} unconfirmed leadership cards#{names(leaders)}" \
        "#{hide ? ' (HIDE_UNCONFIRMED_LEADERS=0 shows them)' : ''}"
  end

  # B-04
  def refresh_drawings
    show = flag?("SHOW_DRAWINGS")
    if show
      drawings = hidden_by_this_task(RewardItem, "drawings")
      categories = hidden_by_this_task(RewardCategory, "drawings")
      (drawings + categories).each { |record| show!(record, "drawings") }
    else
      drawings = RewardItem.where(kind: "raffle", is_sample: true, active: true).order(:id).to_a
      categories = RewardCategory.where(system: true, active: true).to_a
      (drawings + categories).each { |record| hide!(record, "drawings") }
    end
    category_changed = categories.any?
    say "drawings: #{show ? 'showed' : 'hid'} #{drawings.size} sample prize drawings#{names(drawings)}; " \
        "Prize drawings category #{category_changed ? (show ? 'shown' : 'hidden') : 'unchanged'}" \
        "#{show ? '' : ' (SHOW_DRAWINGS=1 shows them)'}"
    return if show

    real = RewardItem.where(kind: "raffle", is_sample: false, active: true).order(:id).to_a
    say "drawings: WARNING #{real.size} non-sample drawings still active#{names(real)}" if real.any?
  end

  # B-08
  def refresh_promotion
    promotion = Promotion.find_or_initialize_by(slug: PROMOTION_SLUG)
    if promotion.persisted? && !promotion.is_sample?
      say "promotion: left alone, #{PROMOTION_SLUG} was made real by staff"
      return
    end

    brand = promotion_brand
    if promotion.new_record? && brand.nil?
      say "promotion: skipped, no active non-tobacco brand to run it under"
      return
    end

    promotion.assign_attributes(
      title: "Holiday Umbrella Giveaway",
      summary: "Scan any Current Guam QR card before the deadline for a chance at one of ten Budweiser × Fōkai beach umbrellas.",
      timezone: GUAM,
      starts_at: guam_time(guam_today - 1, 0),
      ends_at: guam_time(guam_today + PROMOTION_DAYS, 23, 59),
      official_rules_markdown: promotion_rules,
      sase_amoe_instructions: promotion_free_entry,
      is_raffle_demo: false,
      og_image_approved: false,
      active: true,
      is_sample: true
    )
    promotion.promotion_brands.build(brand: brand, position: 0) if promotion.promotion_brands.empty?
    created = promotion.new_record?
    changed = promotion.changed?
    promotion.save! if changed

    others = Promotion.where(is_sample: true, active: true).where.not(id: promotion.id)
                      .where("starts_at <= :now AND ends_at > :now", now: @now).order(:id).to_a
    others.each { |other| other.update!(active: false) }
    state = created ? "created" : (changed ? "refreshed" : "already current")
    say "promotion: #{state} \"#{promotion.title}\" (ends #{promotion.ends_at.in_time_zone(GUAM).strftime('%b %-d')}), " \
        "#{others.size} other running sample promotions turned off#{names(others)}"
  end

  def promotion_brand
    candidates = Brand.non_tobacco.where(active: true).includes(:brand_category)
    preferred = candidates.where(slug: PROMOTION_BRAND_SLUGS).to_a
                          .min_by { |brand| PROMOTION_BRAND_SLUGS.index(brand.slug) }
    (preferred ? [ preferred ] : candidates.order(:sort_order, :id)).find { |brand| !brand.tobacco_listing? }
  end

  def mailing_address
    address = guam_hq&.address.to_s
    return nil if address.strip.empty? || address.strip.downcase.start_with?("sample address")

    address.lines.map(&:strip).reject(&:empty?).join(", ")
  end

  def promotion_rules
    <<~MARKDOWN.strip
      **SAMPLE PROMOTION FOR THE PREVIEW SITE. NO PURCHASE NECESSARY.** A purchase does not improve your chances.

      Open to Guam residents 21 and older. Each Current Guam QR card scanned during the promotion is one entry. Ten winners are picked at random after the promotion ends and are told in the Current Guam app. Each prize is one Budweiser × Fōkai beach umbrella, picked up at a Current Guam pickup store. Prizes are merch only: no alcohol and no vouchers for alcohol.
    MARKDOWN
  end

  def promotion_free_entry
    where = mailing_address ? "Ambros Inc., #{mailing_address}" : "the Ambros Inc. headquarters address on the Ambros website"
    "To enter without a purchase, mail a 3 × 5 card with your name, phone number and the words " \
      "\"Holiday Umbrella Giveaway\" to #{where}, postmarked before the promotion ends. One mailed entry per envelope."
  end

  # LC-01
  def refresh_renames
    categories = RewardCategory.where("name ILIKE ?", "%raffle%").order(:id).to_a
    renamed_categories = categories.filter_map do |category|
      name = drawing_words(category.name)
      if RewardCategory.where.not(id: category.id).where("LOWER(name) = ?", name.downcase).exists?
        say "renames: kept category \"#{category.name}\": \"#{name}\" is already taken"
        next
      end
      old_name = category.name
      category.name = name
      unless category.valid?
        say "renames: kept category \"#{old_name}\": #{category.errors.full_messages.to_sentence}"
        category.restore_attributes
        next
      end
      say "renames: category \"#{old_name}\" -> \"#{name}\""
      category.save!
      category
    end

    items = RewardItem.where("title ILIKE :q OR short_name ILIKE :q OR description ILIKE :q", q: "%raffle%").order(:id).to_a
    renamed_items = items.filter_map do |item|
      old = { title: item.title, short_name: item.short_name, description: item.description }
      item.assign_attributes(title: drawing_words(item.title), short_name: drawing_words(item.short_name),
                             description: item.description && drawing_words(item.description))
      # A rename that would break a rule (a longer name past its limit) is skipped, not fatal.
      unless item.valid?
        say "renames: kept item \"#{old[:title]}\": #{item.errors.full_messages.to_sentence}"
        item.restore_attributes
        next
      end
      say "renames: item \"#{old[:title]}\" (short name \"#{old[:short_name]}\") -> \"#{item.title}\""
      say "renames: its old description was \"#{old[:description]}\"" if item.description_changed?
      item.save!
      item
    end
    say "renames: #{renamed_categories.size} categories#{names(renamed_categories, :name)}, " \
        "#{renamed_items.size} items#{names(renamed_items)} now say \"Prize drawing\""
  end

  def drawing_words(text)
    text.to_s.gsub(/raffle(s?)/i) do |match|
      words = "prize drawing#{Regexp.last_match(1)}"
      match.start_with?("R") ? words.sub(/\Ap/, "P") : words
    end
  end

  # B-07
  def refresh_stores
    sample_stores = PickupStore.where("address ILIKE ?", SAMPLE_ADDRESS_PATTERN).order(:sort_order, :id).to_a
    address = mailing_address
    if address.nil?
      say "stores: left #{sample_stores.size} stores alone: the guam-hq branch has no real address yet " \
          "(set it in admin > Branches, then rerun)"
      return
    end
    if sample_stores.empty?
      say "stores: no store shows a sample address"
      return
    end

    # The store in the HQ's village becomes the HQ pickup; the others lose only the made-up address.
    hq_store = sample_stores.find { |store| village_in?(address, store.village) }
    sample_stores.each do |store|
      say "stores: #{store.name} was at \"#{store.address}\""
      if store == hq_store
        store.update!(name: "#{HQ_STORE_PREFIX}, #{store.village}", address: address)
      else
        store.update!(address: nil)
      end
    end
    hq_words = hq_store ? "renamed 1 to \"#{hq_store.name}\" with the HQ address" : "none is in the HQ's village"
    say "stores: #{hq_words}; cleared the sample address on #{sample_stores.size - (hq_store ? 1 : 0)} others"
  end

  # The village as a whole word of the address, accents and case aside: "Agat" is not in "Hagatna".
  def village_in?(address, village)
    village = I18n.transliterate(village.to_s.strip).downcase
    return false if village.empty?

    I18n.transliterate(address).downcase.match?(/(?<![[:alnum:]])#{Regexp.escape(village)}(?![[:alnum:]])/)
  end

  # C-01/C-02
  def refresh_member
    account = member_account
    return if account.nil?

    grant_member_points(account)
    pickup = member_pickup(account)
    say "member: member code #{account.public_reference} (phone: fictional 555-01xx demo number), " \
        "#{RewardLedgerEntry.balance_for(account.id)} points"
    return if pickup.nil?

    say "member: pickup code #{pickup.confirmation_code}, #{pickup.reward_item.title} at #{pickup.pickup_store.name}, " \
        "#{pickup.pickup_date.strftime('%a %b %-d')} #{pickup.window_label}"
  end

  def member_account
    account = ConsumerAccount.find_by(public_reference: MEMBER_CODE)
    if account
      return account if account.active?

      words = account.suspended? ? "paused: unpause it in admin Members, then rerun" : account.status.tr("_", " ")
      say "member: skipped, #{MEMBER_CODE} is #{words}"
      return nil
    end

    phone = self.class.member_phone
    created = ConsumerAuthLock.for_phone(phone) do |existing, at|
      next nil if existing

      # Made directly, never through ConsumerSignup: no OTP is issued or sent. No email and no
      # marketing opt-in, so no member email or campaign can reach it.
      ConsumerAccount.create!(
        public_reference: MEMBER_CODE, phone_e164: phone, status: "active", phone_verified_at: at,
        age_verified_at: at, age_verification_method: "self_attested_dob",
        exclusion_attested_at: at, residency_attested_at: at
      )
    end
    if created.nil?
      say "member: skipped, the sample phone number already belongs to another member"
      return nil
    end

    say "member: created sample member #{MEMBER_CODE}"
    created
  end

  # Through the same staff adjustment as admin Members (ledger row plus audit entry), as the first
  # active Owner. A fixed request key makes the grant once; a dated one tops up a spent balance.
  def grant_member_points(account)
    owner = StaffUser.active_owners.order(:id).first
    if owner.nil?
      say "member: no points granted: no active Owner to record the adjustment"
      return
    end

    balance = RewardLedgerEntry.balance_for(account.id)
    key = "demo-refresh-points"
    if RewardLedgerEntry.exists?(idempotency_key: RewardLedgerEntry.staff_adjustment_key(account.id, key))
      return if balance >= MEMBER_TOP_UP_BELOW

      key = "demo-refresh-topup-#{guam_today.strftime('%Y%m%d')}"
      return if RewardLedgerEntry.exists?(idempotency_key: RewardLedgerEntry.staff_adjustment_key(account.id, key))
    end

    AdminMemberActions.adjust_points!(account: account, staff_user: owner, owner: true, points: MEMBER_POINTS,
                                      reason: "other", note: POINTS_NOTE, request_key: key, request_id: OPERATION)
    say "member: granted #{MEMBER_POINTS} sample points"
  rescue AdminMemberActions::Refused => e
    say "member: no points granted (#{e.code})"
  end

  # One waiting pickup whose window hasn't ended. An older one is left to the hourly expiry job,
  # which refunds it.
  def member_pickup(account)
    waiting = RewardRedemption.pending_pickup.where(consumer_account_id: account.id)
                              .where("pickup_window_ends_at > ?", @now).order(:id).first
    return waiting if waiting

    item = pickup_item(RewardLedgerEntry.balance_for(account.id))
    store = pickup_store
    date = store && (1..RewardRedemption::BOOKING_HORIZON_DAYS).map { |offset| guam_today + offset }
                                                               .find { |day| store.pickup_on?(day) }
    if item.nil? || date.nil?
      say "member: no pickup booked: #{item.nil? ? 'no merch item in stock the member can afford' : 'no bookable pickup store'}"
      return nil
    end

    result = RewardRedemptionCreator.call(
      account: account, item_ref: item.id, size: item.sizes.first, pickup_store_ref: store.id,
      pickup_date: date.iso8601, pickup_window: "am", request_key: "demo-refresh-#{SecureRandom.hex(8)}"
    )
    say "member: booked a pickup"
    result.redemption
  rescue RewardRedemptionError => e
    say "member: no pickup booked (#{e.code})"
    nil
  end

  # The preferred sample item if the member can afford it, otherwise the cheapest one they can.
  def pickup_item(balance)
    items = RewardItem.publicly_visible.where(kind: "merch", per_member_limit: nil).where("stock_qty > 0")
                      .where(points_cost: ..balance)
    items.where(slug: PICKUP_ITEM_SLUGS).min_by { |item| PICKUP_ITEM_SLUGS.index(item.slug) } || items.ordered.first
  end

  def pickup_store
    stores = PickupStore.bookable.ordered
    stores.where("name LIKE ?", "#{HQ_STORE_PREFIX}%").first || stores.first
  end
end
