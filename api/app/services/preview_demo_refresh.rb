require "securerandom"

# preview:demo_refresh (the prod-readiness audit's demo-path data fixes, 2026-12-12). Puts the preview
# data into a state that demos well, and can be re-run before any demo: every step is idempotent,
# dates are relative to now in Guam, and each step can be skipped with SKIP_<STEP>=1.
#
# Every piece of content it leaves on the preview is real, or sample data made through the same
# models and services admin uses and tagged as sample in the data (is_sample, or a SampleRecord row
# where a table has none), so sample_data:clear can remove exactly it at go-live. Sample content
# reads like the real thing: dates count from the run, times fit the event, venues fit the
# audience, and the only sponsor named is Current Guam. No page says "sample" or "demo".
#
#   announcements  (A1)    ends any live "Preview site" announcement
#   ambros_events  (A3)    hides the is_sample Ambros events, site scope ambros or both (HIDE_SAMPLE_AMBROS_EVENTS=0 shows them)
#   this_week      (B-01)  tonight, six upcoming events and a countdown during New Year’s week
#   leaders        (A6)    hides the leadership card the family hasn't confirmed (HIDE_UNCONFIRMED_LEADERS=0 shows it)
#   shop                   the sample shop items (SampleRewardCatalog), made again after a clear
#   drawings       (B-04)  hides the sample prize drawings and their shop category
#   promotion      (B-08)  turns off sample promotions unless the umbrella giveaway is requested
#   renames        (LC-01) "Raffle(s)" -> "Prize drawing(s)" in shop category and item names
#   stores         (B-07)  the 6 pickup stores the public locator lists; the sample stores are hidden (SHOW_SAMPLE_STORES=1 shows them)
#   desks                  no 555 demo numbers or demo labels on contact desks; those desks show the main line (RESTORE_DESK_NUMBERS=1 puts them back)
#   qr_batch               one sample QR card batch, made like admin makes one
#   member         (C-01/C-02) one sample member with points and two booked store visits (slice R4)
#
# Refuses unless PLATFORM_MODE and the database marker are both preview, development or test.
# Sends nothing: no OTP (the member is made without ConsumerSignup), no receipt (made without the
# redemptions controller), no email (the member has no email and no marketing opt-in). Prints
# counts and record names only; never a phone number or other PII.
#
# Undo: the hides write a system audit entry per row (preview.demo_hidden, with the step), and
# their flags show again only the rows this task hid that nothing has shown since. A row staff
# turned off stays off. The other changes have no undo flag, so the log prints the old value first:
# the announcement's old end, each moved pickup's old store, each rename's old name and each slug's
# old path.
class PreviewDemoRefresh
  OPERATION = "preview:demo_refresh".freeze
  GUAM = "Pacific/Guam".freeze
  STEPS = %w[announcements ambros_events this_week leaders shop drawings promotion renames stores desks qr_batch member].freeze

  PREVIEW_SITE_PATTERN = "%preview site%".freeze
  DEMO_AUDIT_ACTIONS = %w[preview.demo_hidden preview.demo_shown].freeze
  THIS_WEEK_DAYS = 7

  # The six rotating events skip holidays. Tonight and New Year's Eve have their own dates.
  TONIGHT = { slug: "tumon-beach-sessions", title: "Tumon Beach Sessions", hour: 19, hours: 4,
              venue: "Beachfront concert tent, Tumon", age_gate_21: true, giveaway: false, photo: "fokai-umbrella",
              summary: "Two local bands play acoustic sets by the water. Doors open at 7 PM. Bring a photo ID." }.freeze
  COUNTDOWN = { slug: "new-years-eve-countdown", title: "New Year’s Eve Countdown", hour: 21, hours: 4,
                venue: "Waterfront events pavilion, Hagåtña", age_gate_21: true, giveaway: false,
                summary: "Dance to a live DJ set and count down to midnight on the waterfront. Bring a photo ID." }.freeze

  THIS_WEEK_EVENTS = [
    { slug: "ypao-beach-cleanup-and-cookout", old_slug: "sample-ypao-beach-cleanup", title: "Ypao Beach Cleanup and Cookout", hour: 7, minute: 30, hours: 3,
      venue: "Ypao Beach Park, Tumon", no_alcohol_served: true, age_gate_21: false, giveaway: false,
      summary: "Bring gloves and a hat. Bags and water are on hand, and everyone who helps gets lunch off the grill." },
    { slug: "current-guam-trivia-night", old_slug: "sample-bud-light-trivia-night", title: "Current Guam Trivia Night", hour: 18, minute: 30, hours: 2,
      venue: "Quiz hall, Tumon events center", age_gate_21: true, giveaway: false,
      summary: "Teams of up to six. Island trivia and music rounds, with Current Guam merch for the top three teams." },
    { slug: "current-guam-merch-giveaway", old_slug: "sample-current-guam-merch-giveaway", title: "Current Guam Merch Giveaway", hour: 16, hours: 3,
      venue: "Pop-up event tent, Tamuning fairgrounds", photo: "fokai-towel", age_gate_21: true, giveaway: true,
      summary: "Show your Current Guam member code at the tent for a free towel or hat while they last." },
    { slug: "tumon-bay-sunrise-5k", old_slug: "sample-michelob-ultra-sunrise-5k", title: "Tumon Bay Sunrise 5K", hour: 6, minute: 15, hours: 2,
      venue: "Start line: Ypao Beach Park entrance, Tumon", age_gate_21: false, giveaway: false,
      summary: "An easy 5K along Tumon Bay at sunrise. Walkers welcome, and water at the finish." },
    { slug: "current-guam-golf-day", old_slug: "sample-hafagolf-invitational", title: "Current Guam Golf Day", hour: 7, hours: 5,
      venue: "South golf course, first tee, Yona", age_gate_21: true, giveaway: false, source_kind: "hafagolf",
      summary: "Get your foursome together for a morning round. Book your tee time on HafaGolf." },
    { slug: "holiday-night-market", old_slug: "sample-holiday-lights-night-market", title: "Holiday Night Market", hour: 18, hours: 3,
      venue: "Chamorro Village, Hagåtña", age_gate_21: false, giveaway: false,
      summary: "Food stalls, live music and holiday lights. Bring the family and an appetite." }
  ].freeze

  # A6: the leadership cards the family hasn't confirmed, found by title (a name never goes in this
  # public repo). The audit names the SoPac general manager card, sourced from a 2017 article.
  UNCONFIRMED_LEADER_TITLES = [ /\AGeneral Manager,\s*SoPac\b/i ].freeze

  # B-08
  PROMOTION_SLUG = "holiday-umbrella-giveaway".freeze
  OLD_PROMOTION_SLUG = "sample-holiday-umbrella-promo".freeze
  PROMOTION_DAYS = 10
  PROMOTION_BRAND_SLUGS = %w[budweiser bud-light michelob-ultra].freeze

  # B-07. The Current Guam pickup stores: exactly the 6 the public store locator lists, from
  # https://www.currentguam.com/store-locator/ (read 2026-12-12: the page's own `customCheckout.locations`
  # data, each store's map address and its one listed pickup date and time slot). An address is
  # kept only where the locator names a road; otherwise it stays blank and members see the village.
  #
  # The locator lists one dated slot per store, but a store's schedule here is weekly (a later slice
  # adds dated store visits), so each listed date becomes its weekday and the slot becomes the
  # store's hours text, word for word. `window` is the member booking window with exactly those
  # hours; Inarajan's 2 to 4 PM has none (the windows are 10-12, 1-3 and 4-6), so no pickup is ever
  # booked or moved there by this task.
  REAL_PICKUP_STORES = [
    { slug: "parks-market", name: "Park’s Market", village: "Dededo", address: "Y-Sengsong Rd, Y Sengsong, Guam",
      weekdays: [ 2 ], hours_text: "Pickups 4 – 6 PM", window: "pm" },
    { slug: "ncs-market", name: "NCS Market", village: "Dededo", address: "Y-Sengsong Rd, Astumbo, Guam",
      weekdays: [ 6 ], hours_text: "Pickups 4 – 6 PM", window: "pm" },
    { slug: "maxi-mart", name: "Maxi Mart", village: "Tamuning", weekdays: [ 4 ], hours_text: "Pickups 10 AM – 12 PM",
      window: "am" },
    { slug: "inarajan-papa-niyoc", name: "Inarajan Papa Niyoc", village: "Inalåhan", weekdays: [ 3 ],
      hours_text: "Pickups 2 – 4 PM", window: nil },
    { slug: "hafa-adai-market", name: "Hafa Adai Market", village: "Yigo", weekdays: [ 5 ], hours_text: "Pickups 4 – 6 PM",
      window: "pm" },
    { slug: "agat-kimchee-store", name: "Agat Kimchee Store", village: "Agat", weekdays: [ 1 ], hours_text: "Pickups 4 – 6 PM",
      window: "pm" }
  ].freeze

  # Ambros's public main line, from https://ambrosguam.com/contact/ (read 2026-12-12).
  AMBROS_MAIN_LINE = "(671) 477-1826".freeze

  # The member code is stable for staff lookup. Only the sandbox configuration supplies the phone.
  MEMBER_CODE = "CGR-SAMPLE0001".freeze
  MEMBER_POINTS = 70
  POINTS_NOTE = "Balance restored by the daily refresh.".freeze
  PICKUP_ITEM_SLUGS = %w[fokai-towel bl-trucker].freeze
  # Slice R4: the sample member's booked store visits (each a waiting pickup on its own day).
  MEMBER_VISITS = 2

  # The sample QR card batch. Its label and note show only in admin.
  QR_BATCH_LABEL = "Sample QR cards".freeze
  QR_BATCH_NOTE = "Sample data for the preview (preview:demo_refresh). sample_data:clear removes it.".freeze
  QR_BATCH_POINTS = 10
  QR_BATCH_CODES = 12

  def self.call(...)
    new(...).call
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

  def guam_holiday?(date)
    return true if %w[01-01 07-04 07-21 11-11 12-08 12-24 12-25 12-31].include?(date.strftime("%m-%d"))
    return true if date.monday? && date.month == 5 && date.day >= 25 # Memorial Day
    return true if date.monday? && date.month == 9 && date.day <= 7 # Labor Day
    return true if date.thursday? && date.month == 11 && date.day.between?(22, 28) # Thanksgiving

    # Christmas and New Year's Day fall on Sunday in some years.
    date.monday? && %w[12-26 01-02].include?(date.strftime("%m-%d"))
  end

  def this_week_dates
    tomorrow = guam_today + 1
    dates = (tomorrow..).lazy.reject { |date| guam_holiday?(date) }.first(THIS_WEEK_EVENTS.size)

    # Give each event its own day where possible. To stay in This Week, pair golf
    # with the market first, then the giveaway with the 5K, then cleanup with trivia.
    # If even those pairs won't fit, keep the next eligible dates beyond this week.
    overflow = dates.count { |date| date >= guam_today + THIS_WEEK_DAYS }
    [ 0, 2, 4 ].last(overflow).each { |index| dates.insert(index, dates.fetch(index)) }
    dates.first(THIS_WEEK_EVENTS.size)
  end

  def event_schedule
    schedule = THIS_WEEK_EVENTS.zip(this_week_dates)
    nye = guam_today.end_of_year
    schedule << [ TONIGHT, guam_today ] unless guam_today == nye
    schedule << [ COUNTDOWN, nye ] if nye < guam_today + THIS_WEEK_DAYS

    # The nightly refresh can run while the previous year's countdown is still underway.
    previous_nye = guam_today.beginning_of_year - 1
    ends_at = guam_time(previous_nye, COUNTDOWN.fetch(:hour)) + COUNTDOWN.fetch(:hours).hours
    schedule << [ COUNTDOWN, previous_nye ] if guam_now < ends_at
    schedule
  end

  # Catalog photos live at fixed preview keys. Register them without claiming production
  # rights. The normal media slot rules still apply if staff reclassify or archive a photo.
  def event_photo(slug)
    item = SampleRewardCatalog::ITEMS.find { |entry| entry[:slug] == slug }
    key = "poc-v1/current-guam/#{item.fetch(:image_path)}"
    photo = MediaAsset.transaction do
      asset = MediaAsset.find_or_create_by!(object_key: key) do |record|
        record.alt_text = item.fetch(:image_alt)
        record.usage_scope = "current_guam"
        record.license_status = "needs_rights"
        record.depicts_alcohol_or_tobacco = true
        record.needs_supplier_clearance = true
        record.public_url = event_photo_fallback(key)
      end
      SampleRecord.tag!(asset) if asset.previously_new_record?
      asset
    end
    photo if MediaSlots.refusal_reasons(photo, "event_21").empty?
  end

  def event_photo_fallback(key)
    bucket = @env["AWS_S3_MEDIA_BUCKET"].to_s.strip
    return if @env["MEDIA_CDN_BASE_URL"].present? || bucket.empty?

    region = @env["AWS_S3_MEDIA_REGION"].to_s.strip.presence || @env["AWS_REGION"].to_s.strip.presence || PublicMediaStorage::DEFAULT_REGION
    "https://#{bucket}.s3.#{region}.amazonaws.com/#{key}"
  end

  # B-01. Made through the CuratedEvent model with is_sample, like an admin event, and rewritten in
  # place on each run. Real events come from HåfaPass curation: those are only counted, never
  # published here.
  def refresh_this_week
    created = []
    refreshed = []
    skipped = []
    schedule = event_schedule
    schedule.each do |spec, day|
      event = CuratedEvent.find_by(slug: spec[:slug]) ||
              (spec[:old_slug] && CuratedEvent.find_by(slug: spec[:old_slug], is_sample: true)) || CuratedEvent.new(slug: spec[:slug])
      # A row staff made real is theirs: never overwritten.
      if event.persisted? && !event.is_sample?
        skipped << event
        next
      end

      starts_at = guam_time(day, spec[:hour], spec.fetch(:minute, 0))
      source_kind = spec.fetch(:source_kind, "curated")
      event.media ||= event_photo(spec[:photo]) if spec[:photo]
      event.assign_attributes(
        slug: spec[:slug], title: spec[:title], site_scope: "current", timezone: GUAM, starts_at: starts_at,
        ends_at: starts_at + spec[:hours].hours, venue: spec[:venue], summary: spec[:summary],
        source_kind: source_kind, partner_link_url: source_kind == "hafagolf" ? HafapassConfig::HAFAGOLF_URL : nil,
        rules_pdf_url: nil, no_alcohol_served: spec[:no_alcohol_served], age_gate_21: spec[:age_gate_21], giveaway: spec[:giveaway], branch: guam_hq,
        is_sample: true, active: true
      )
      next unless event.changed?

      if event.new_record?
        created << event
      else
        refreshed << event
        say "this_week: #{event.title} moved from /#{event.slug_was} to /#{event.slug}" if event.slug_changed?
        if event.title_changed? || event.venue_changed?
          say "this_week: #{event.title} was \"#{event.title_was}\" at \"#{event.venue_was}\""
        end
      end
      event.save!
    end

    # Any other sample event only on This Week (a seed fixture or an older card) is turned off.
    others = CuratedEvent.where(active: true, is_sample: true, site_scope: "current")
                         .where.not(slug: schedule.map { |spec, _| spec[:slug] }).order(:id).to_a
    others.each { |event| event.update!(active: false) }

    say "this_week: #{created.size} created#{names(created)}, #{refreshed.size} refreshed, " \
        "#{schedule.size - created.size - refreshed.size - skipped.size} already current, " \
        "#{others.size} other sample events turned off#{names(others)}"
    say "this_week: left alone, made real by staff: #{skipped.size}#{names(skipped)}" if skipped.any?

    waiting = ExternalEventSnapshot.candidates.where(source: HafapassSnapshotSync::SOURCE)
                                   .where(starts_at: @now..(@now + THIS_WEEK_DAYS.days)).count
    feed = HafapassConfig.api_base_url(env: @env) ? "on" : "off (HAFAPASS_API_BASE_URL unset)"
    say "this_week: #{waiting} HåfaPass events this week waiting for staff in admin curation " \
        "(none published by this task); HåfaPass feed #{feed}"
  end

  # The sample shop items, made again when sample_data:clear removed them.
  def refresh_shop
    created = SampleRewardCatalog.ensure!
    # Upgrade only the old catalog assets and wording. Keep staff photos, stock and prices.
    %w[bl-trucker bud-stein bud-winter-hat].each do |slug|
      item = RewardItem.find_by(slug: slug, is_sample: true)
      next unless item

      catalog = SampleRewardCatalog::ITEMS.find { |entry| entry[:slug] == slug }
      item.image_path = catalog.fetch(:image_path) if item.image_path == "merch/#{slug}.webp"
      if slug == "bud-winter-hat"
        item.image_alt = catalog.fetch(:image_alt) if item.image_alt == "Budweiser knit winter hat"
        item.description = item.description&.sub(/knit winter hat/i, "cream and red snapback")
      end
      item.save! if item.changed?
    end
    say "shop: #{created.size} sample items made#{names(created)}, " \
        "#{SampleRewardCatalog::ITEMS.size - created.size} already there"
  end

  # A3
  def refresh_ambros_events
    hide = flag?("HIDE_SAMPLE_AMBROS_EVENTS", default: true)
    events =
      if hide
        CuratedEvent.where(is_sample: true, site_scope: %w[ambros both], active: true).order(:id).to_a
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
    drawings = RewardItem.where(kind: "raffle", is_sample: true, active: true).order(:id).to_a
    categories = RewardCategory.where(system: true, active: true).to_a
    (drawings + categories).each { |record| hide!(record, "drawings") }
    say "drawings: hid #{drawings.size} sample prize drawings#{names(drawings)}"

    real = RewardItem.where(kind: "raffle", is_sample: false, active: true).order(:id).to_a
    say "drawings: WARNING #{real.size} non-sample drawings still active#{names(real)}" if real.any?
  end

  # B-08
  def refresh_promotion
    samples = Promotion.where(is_sample: true, active: true)
    running = samples.where("starts_at <= :now AND ends_at > :now", now: @now)
    unless flag?("SHOW_SAMPLE_PROMOTION")
      # Retire the umbrella even outside its run window. Other scheduled samples stay scheduled.
      umbrella = samples.where(slug: [ PROMOTION_SLUG, OLD_PROMOTION_SLUG ])
      hidden = running.or(umbrella).order(:id).to_a
      hidden.each { |row| hide!(row, "promotion") }
      say "promotion: turned off #{hidden.size} sample promotions#{names(hidden)}"
      return
    end

    promotion = Promotion.find_by(slug: PROMOTION_SLUG) || Promotion.find_by(slug: OLD_PROMOTION_SLUG, is_sample: true) ||
                Promotion.new(slug: PROMOTION_SLUG)
    others = running.where.not(id: promotion.id).order(:id).to_a
    others.each { |other| hide!(other, "promotion") }
    if promotion.persisted? && !promotion.is_sample?
      say "promotion: left alone, #{PROMOTION_SLUG} was made real by staff"
      return
    end

    brand = promotion_brand
    if promotion.new_record? && brand.nil?
      say "promotion: skipped, no active non-tobacco brand to run it under"
      return
    end

    say "promotion: #{promotion.title} moved from /promos/#{promotion.slug} to /promos/#{PROMOTION_SLUG}" if promotion.persisted? && promotion.slug != PROMOTION_SLUG
    promotion.assign_attributes(
      slug: PROMOTION_SLUG,
      title: "Holiday Umbrella Giveaway",
      summary: "The first ten eligible members to request a beach umbrella can pick one up while supplies last.",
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

    state = created ? "created" : (changed ? "refreshed" : "already current")
    say "promotion: #{state} \"#{promotion.title}\" (ends #{promotion.ends_at.in_time_zone(GUAM).strftime('%b %-d')}), " \
        "#{others.size} other running sample promotions turned off#{names(others)}"
    say "promotion: SHOW_SAMPLE_PROMOTION=1 enabled the sample giveaway on Drop"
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
      **NO PURCHASE NECESSARY.** Open to Guam residents 21 and older. The first ten eligible requests received during the promotion get one beach umbrella each. Limit one per member. Pick up at a Current Guam pickup store.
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

  # B-07. The real stores are made once and then left to staff. Each sample store's open pickups
  # move to a real store first (never deleted), then the sample store is hidden.
  def refresh_stores
    if flag?("SHOW_SAMPLE_STORES")
      shown = hidden_by_this_task(PickupStore, "stores")
      shown.each { |store| show!(store, "stores") }
      say "stores: showed #{shown.size} sample pickup stores#{names(shown, :name)}; moved pickups stay where they are"
      return
    end

    created = []
    off = []
    real = REAL_PICKUP_STORES.each_with_index.map do |spec, index|
      store = real_store(spec)
      if store.nil?
        store = PickupStore.create!(
          slug: spec[:slug], name: spec[:name], village: spec[:village], address: spec[:address],
          hours_text: spec[:hours_text],
          pickup_weekdays: spec[:weekdays], sort_order: (index + 1) * 10, active: true, is_sample: false
        )
        created << store
      end
      if store.slug == "ncs-market" && store.address == "Y-Sensong Rd, Astumbo, Guam"
        store.update!(address: spec.fetch(:address))
      end
      off << store unless store.active?
      store
    end
    say "stores: #{created.size} real Current Guam stores created#{names(created, :name)}, " \
        "#{REAL_PICKUP_STORES.size - created.size} already there"
    say "stores: WARNING #{off.size} real stores are turned off in admin#{names(off, :name)}" if off.any?

    bookable = real.select(&:active?)
    sample = PickupStore.where(is_sample: true).order(:sort_order, :id).to_a
    moved = sample.sum { |store| move_open_pickups(store, bookable) }
    hidden = sample.select(&:active?)
    hidden.each { |store| hide!(store, "stores") }
    say "stores: moved #{moved} open pickups to a real store; hid #{hidden.size} sample stores#{names(hidden, :name)} " \
        "(SHOW_SAMPLE_STORES=1 shows them)"
  end

  # A store staff already made under the same name counts as the real one, and is never changed.
  def real_store(spec)
    PickupStore.find_by(slug: spec[:slug]) ||
      PickupStore.where(is_sample: false).order(:id).find { |store| store_key(store.name) == store_key(spec[:name]) }
  end

  def store_key(name)
    I18n.transliterate(name.to_s).downcase.gsub(/[^a-z0-9]+/, "")
  end

  # The store's pending pickups go to a real store open that day in the pickup's own window, in the
  # same village when one is. The day, window and code stay as booked, so the member's pickup still
  # reads the same. A pickup no real store takes that day and window stays where it is (the store is
  # hidden from new bookings, and the desk still sees the pickup), and the log says so.
  def move_open_pickups(store, real)
    store.class.transaction do
      # The same row lock a staff store removal takes, so a booking at this store waits or is seen.
      store.lock!
      store.reward_redemptions.pending_pickup.order(:id).to_a.count do |pickup|
        target = move_target(pickup, real, store.village)
        if target.nil?
          say "stores: WARNING pickup #{pickup.confirmation_code} stays at #{store.name}: no real store is open " \
              "#{pickup.pickup_date&.strftime('%a %b %-d')} #{pickup.window_label}"
          next false
        end
        pickup.update!(pickup_store: target)
        say "stores: pickup #{pickup.confirmation_code} moved from #{store.name} to #{target.name}"
        true
      end
    end
  end

  def move_target(pickup, real, village)
    open = real.select do |candidate|
      pickup.pickup_date && candidate.pickup_on?(pickup.pickup_date) && !candidate.closed_on?(pickup.pickup_date) &&
        store_window(candidate) == pickup.pickup_window
    end
    open.find { |candidate| store_key(candidate.village) == store_key(village) } || open.first
  end

  # The booking window a real store's listed hours match exactly, or nil.
  def store_window(store)
    REAL_PICKUP_STORES.find { |spec| spec[:slug] == store.slug }&.fetch(:window)
  end

  # No 555 demo number or demo label stays on a desk. Only a desk that held one changes: its demo
  # number and WhatsApp go, and it shows its island's main line instead. The Guam HQ main line is
  # Ambros's public one when the branch holds none or a placeholder. A desk staff set up is left
  # alone. Each change prints the old values and writes them to a system audit entry, so
  # RESTORE_DESK_NUMBERS=1 can put them back. A desk's own number stays empty until the family gives
  # it; the Ambros site shows only the channels a desk has.
  def refresh_desks
    return restore_desks if flag?("RESTORE_DESK_NUMBERS")

    cleared = ContactDesk.order(:id).select do |desk|
      desk.is_demo_placeholder? || demo_number?(desk.phone) || demo_number?(desk.whatsapp_e164)
    end
    cleared.each do |desk|
      phone = desk.is_demo_placeholder? || demo_number?(desk.phone) ? nil : desk.phone
      whatsapp = desk.is_demo_placeholder? || demo_number?(desk.whatsapp_e164) ? nil : desk.whatsapp_e164
      record_change!(desk, "desks", { phone: phone, whatsapp_e164: whatsapp, is_demo_placeholder: false, uses_main_line: true },
                     %i[phone whatsapp_e164 is_demo_placeholder uses_main_line])
    end

    branches = Branch.where(id: ContactDesk.select(:branch_id)).or(Branch.where(slug: "guam-hq")).order(:sort_order, :id).to_a
    lines = branches.filter_map do |branch|
      if branch.slug == "guam-hq" && (branch.phone.blank? || demo_number?(branch.phone))
        record_change!(branch, "desks", { phone: AMBROS_MAIN_LINE }, %i[phone])
      elsif demo_number?(branch.phone)
        record_change!(branch, "desks", { phone: nil }, %i[phone])
      end
    end
    no_line = branches.reject { |branch| branch.reload.phone.present? || !branch.contact_desks.exists? }
    say "desks: cleared demo numbers on #{cleared.size} desks#{names(cleared, :name)}, each now shows its island's main line; " \
        "#{lines.size} island main lines changed#{names(lines, :name)} (RESTORE_DESK_NUMBERS=1 puts them back)"
    say "desks: WARNING no main line on #{no_line.size} islands with desks#{names(no_line, :name)}" if no_line.any?
  end

  # Saves the new values with an audit entry holding the old ones, after printing them. AuditLog drops
  # any metadata key naming a phone (it guards members' numbers), so a desk's or island's number is
  # kept under "line": these are business lines or fictional 555 placeholders, never a member's.
  AUDIT_KEYS = { "phone" => "line" }.freeze

  def record_change!(record, step, values, keys)
    was = keys.to_h { |key| [ key.to_s, record.public_send(key) ] }
    label = record.respond_to?(:name) ? record.name : "#{record.class.name} #{record.id}"
    say "#{step}: #{label} was #{was.map { |key, value| "#{key} #{value.nil? ? 'empty' : value.inspect}" }.join(', ')}"
    record.class.transaction do
      record.update!(values)
      AuditLog.record!(actor: nil, actor_role: "system", action: "preview.demo_hidden", target_type: record.class.name,
                       target_id: record.id, metadata: { step: step, was: was.transform_keys { |key| AUDIT_KEYS.fetch(key, key) } },
                       request_id: OPERATION)
    end
    record
  end

  # Puts back the old values of every desk and main line whose latest desks entry is a change by
  # this task, unless staff have changed that row since.
  def restore_desks
    latest = AuditLog.where(action: DEMO_AUDIT_ACTIONS, target_type: %w[ContactDesk Branch], request_id: OPERATION)
                     .where("metadata_json ->> 'step' = ?", "desks").order(:id).to_a
                     .group_by { |entry| [ entry.target_type, entry.target_id ] }.transform_values(&:last)
    restored = latest.values.select { |entry| entry.action == "preview.demo_hidden" }.filter_map do |entry|
      record = entry.target_type.constantize.find_by(id: entry.target_id)
      next if record.nil? || record.updated_at > entry.created_at + 1.second

      record.class.transaction do
        record.update!(entry.metadata_json.fetch("was").transform_keys { |key| AUDIT_KEYS.key(key) || key })
        AuditLog.record!(actor: nil, actor_role: "system", action: "preview.demo_shown", target_type: record.class.name,
                         target_id: record.id, metadata: { step: "desks" }, request_id: OPERATION)
      end
      record
    end
    say "desks: put back the old numbers on #{restored.size} desks and main lines#{names(restored, :name)}"
  end

  # A placeholder, not a line anyone answers: a North American number in the 555 exchange (every
  # demo number) or in an exchange starting with 0 or 1, which no real line has (the seed's
  # "(671) 000-0100").
  def demo_number?(number)
    digits = number.to_s.gsub(/\D/, "")
    digits = digits.delete_prefix("1") if digits.length == 11
    digits.length == 10 && (digits[3, 3] == "555" || %w[0 1].include?(digits[3]))
  end

  # A downloaded file is gone for good, but the printed cards still work.
  def refresh_qr_batch
    RewardQrBatch.transaction do
      # Serialize a manual run with the daily job, including when there is no batch yet.
      PlatformRuntimeMarker.lock.first!
      live = RewardQrBatch.where(id: SampleRecord.ids_for(RewardQrBatch), voided_at: nil).where("expires_at > ?", @now)
      batch = live.find_by(label: QR_BATCH_LABEL)
      if batch
        say "qr_batch: sample batch #{batch.public_reference} already there (#{batch.print_status})"
      else
        create_sample_batch(live)
      end
    end
  end

  def qr_batch_expiry
    year = guam_today.month <= 2 ? guam_today.year : guam_today.year + 1
    Date.new(year, 2, -1).in_time_zone(GUAM).end_of_day
  end

  def create_sample_batch(live)
    owner = StaffUser.active_owners.order(:id).first
    brand = promotion_brand
    base = @env["REWARD_QR_SHORT_LINK_BASE_URL"].to_s.strip.presence || @env["API_PUBLIC_URL"].to_s.strip.presence
    missing = { "no active Owner" => owner, "no active non-tobacco brand" => brand,
                "REWARD_QR_SHORT_LINK_BASE_URL and API_PUBLIC_URL unset" => base }.select { |_why, value| value.nil? }.keys
    if missing.any?
      say "qr_batch: skipped, #{missing.join(', ')}"
      return
    end

    # The previous 25-point PDF has different terms and cannot be reprinted with new ones.
    live.where(label: "Holiday cooler cards", points_value: 25).each do |legacy|
      RewardQrBatchVoider.call(batch: legacy, staff_user: owner, request_id: OPERATION)
    end
    batch = RewardQrBatchCreator.call(
      attributes: { brand_id: brand.id, label: QR_BATCH_LABEL, note: QR_BATCH_NOTE, points_value: QR_BATCH_POINTS,
                    codes_count: QR_BATCH_CODES, print_format: "pdf", expires_at: qr_batch_expiry },
      staff_user: owner, short_link_base_url: base, request_id: OPERATION
    ).batch
    SampleRecord.tag!(batch)
    say "qr_batch: made sample batch #{batch.public_reference} (#{QR_BATCH_CODES} cards, #{QR_BATCH_POINTS} points each); " \
        "download its card file in admin QR codes"
  end

  # C-01/C-02
  def refresh_member
    account = member_account
    return if account.nil?

    pickups = ConsumerAuthLock.for_account(account) do |locked, _at|
      next [] unless locked&.active?

      restore_member_points(locked)
      member_pickups(locked)
    end
    say "member: member code #{account.public_reference}, " \
        "#{RewardLedgerEntry.balance_for(account.id)} points"
    pickups.each do |pickup|
      say "member: pickup code #{pickup.confirmation_code}, #{pickup.reward_item.title} at #{pickup.pickup_store.name}, " \
          "#{pickup.pickup_date.strftime('%a %b %-d')} #{pickup.window_label}"
    end
  end

  def member_account
    account = ConsumerAccount.find_by(public_reference: MEMBER_CODE)
    if account && !account.active?
      words = account.suspended? ? "paused: unpause it in admin Members, then rerun" : account.status.tr("_", " ")
      say "member: skipped, #{MEMBER_CODE} is #{words}"
      return nil
    end
    if account && !SampleRecord.exists?(record_type: "ConsumerAccount", record_id: account.id)
      say "member: skipped, member code belongs to an untagged account"
      return nil
    end

    phones = ConsumerOtpDelivery.sandbox_allowlist(env: @env)
    return account if account && phones.include?(account.phone_e164)

    # Move the old fixture onto a reserved sandbox phone only if it is free.
    phones.each do |phone|
      member = ConsumerAuthLock.for_phone(phone) do |existing, at|
        # A competing first run may have committed the member while we waited for this phone.
        unless account
          concurrent = ConsumerAccount.find_by(public_reference: MEMBER_CODE)
          if concurrent
            next concurrent if concurrent.active? && SampleRecord.exists?(record_type: "ConsumerAccount", record_id: concurrent.id)

            next
          end
        end
        next if existing

        if account
          account.update!(phone_e164: phone, phone_verified_at: at)
          account
        else
          create_sample_member(phone, at)
        end
      end
      return member if member
    end
    say "member: sign-in unavailable, reserve an unused fictional phone in SANDBOX_OTP_ALLOWLIST"
    account
  end

  def create_sample_member(phone, at)
    account = ConsumerAccount.create!(
      public_reference: MEMBER_CODE, phone_e164: phone, status: "active", phone_verified_at: at,
      age_verified_at: at, age_verification_method: "self_attested_dob",
      exclusion_attested_at: at, residency_attested_at: at
    )
    SampleRecord.tag!(account)
    say "member: created sample member #{MEMBER_CODE}"
    account
  end

  # The caller holds the member lock across the balance read, adjustment and pickup.
  def restore_member_points(account)
    delta = MEMBER_POINTS - RewardLedgerEntry.balance_for(account.id)
    return if delta.zero?

    owner = StaffUser.active_owners.order(:id).first
    return say "member: no active Owner to record the adjustment" unless owner

    AdminMemberActions.adjust_points!(account: account, staff_user: owner, owner: true, points: delta,
                                      reason: "other", note: POINTS_NOTE, request_key: SecureRandom.uuid, request_id: OPERATION, now: @now)
    say "member: adjusted balance by #{delta} points"
  rescue AdminMemberActions::Refused => e
    say "member: balance adjustment refused (#{e.code})"
  end

  # MEMBER_VISITS waiting pickups whose windows haven't ended, each a store visit on its own day,
  # booked through the same creator and rules as the app (slice R4). Older ones are left to staff:
  # a missed visit keeps its points until staff rebook it or give them back.
  def member_pickups(account)
    waiting = RewardRedemption.pending_pickup.where(consumer_account_id: account.id)
                              .where("pickup_window_ends_at > ?", @now).order(:id).to_a
    return waiting if waiting.size >= MEMBER_VISITS

    store = pickup_store
    taken = waiting.map(&:pickup_date)
    slots = store ? open_visit_slots(store).reject { |date, _window| taken.include?(date) } : []
    (MEMBER_VISITS - waiting.size).times do
      item = pickup_item(RewardLedgerEntry.balance_for(account.id))
      date, window = slots.shift
      if item.nil? || date.nil?
        say "member: no pickup booked: #{item.nil? ? 'no merch item in stock the member can afford' : 'no open visit time'}"
        break
      end

      waiting << book_member_pickup(account, item, store, date, window)
      restore_member_points(account) if waiting.last
    end
    waiting.compact
  end

  def book_member_pickup(account, item, store, date, window)
    result = RewardRedemptionCreator.call(
      account: account, item_ref: item.id, size: item.sizes.first, pickup_store_ref: store.id,
      pickup_date: date.iso8601, pickup_window: window, request_key: "demo-refresh-#{SecureRandom.hex(8)}", now: @now
    )
    say "member: booked a store visit"
    result.redemption
  rescue RewardRedemptionError => e
    say "member: no pickup booked (#{e.code})"
    nil
  end

  # One visit per day. Prefer the listed window when the current rules still offer it.
  def open_visit_slots(store)
    wanted = store_window(store)
    StoreVisitSchedule.new(store, at: @now).days.filter_map do |day|
      open = day[:windows].select { |window| window[:open] }
      slot = open.find { |window| window[:id] == wanted } || open.first
      [ Date.iso8601(day[:date]), slot[:id] ] if slot
    end
  end

  # The preferred sample item if the member can afford it, otherwise the cheapest one they can.
  def pickup_item(balance)
    items = RewardItem.publicly_visible.where(kind: "merch", per_member_limit: nil).where("stock_qty > 0")
                      .where(points_cost: ..balance)
    items.where(slug: PICKUP_ITEM_SLUGS).min_by { |item| PICKUP_ITEM_SLUGS.index(item.slug) } || items.ordered.first
  end

  # A real store with a bookable window first; a sample one only when the stores step was skipped.
  def pickup_store
    stores = PickupStore.bookable.ordered
    stores.where(is_sample: false).find { |store| store_window(store) } || stores.where(is_sample: true).first
  end
end
