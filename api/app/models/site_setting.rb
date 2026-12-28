class SiteSetting < ApplicationRecord
  include MediaSlotAttachment
  include TriggersNetlifyRebuild
  include RichTextFields

  DEFAULT_ATTRIBUTES = {
    singleton_guard: true,
    age_gate_copy_version: 1,
    hero_eyebrow: "Ambros Inc. · Family-owned since 1949",
    hero_headline: "Generations serving Micronesia.",
    hero_subheadline: "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949.",
    hero_then_label: "Tamuning · 1960s",
    hero_now_label: "Harmon · Today",
    responsible_drinking_notice: "21+ · Enjoy responsibly",
    current_guam_bridge_copy: "Current Guam — Guam's 21+ guide to weekly events, promotions, and 12-pack rewards — is coming soon.",
    terms_markdown: LegalPageDefaults::AMBROS_TERMS,
    privacy_markdown: LegalPageDefaults::AMBROS_PRIVACY,
    applicant_privacy_notice: LegalPageDefaults::APPLICANT_PRIVACY_NOTICE,
    current_terms_markdown: LegalPageDefaults::CURRENT_TERMS,
    current_privacy_markdown: LegalPageDefaults::CURRENT_PRIVACY,
    current_official_rules_markdown: LegalPageDefaults::CURRENT_OFFICIAL_RULES,
    applicant_notice_version: "2026-12-v1",
    eeo_statement: LegalPageDefaults::EEO_STATEMENT,
    footer_greeting: "Håfa Adai!",
    then_now_heading: "Same family. New address.",
    then_now_lede: "Drag across the photo. On the left, the Ypao Road warehouse the team rebuilt after " \
                   "Typhoon Karen. On the right, the Harmon headquarters, opened in 2014.",
    then_caption_title: "Then · Ypao Road, Tamuning",
    then_caption_text: "The warehouse rebuilt after Super Typhoon Karen in 1962.",
    now_caption_title: "Now · Harmon Industrial Park",
    now_caption_text: "The 60,000 sq ft headquarters, opened in 2014.",
    company_cards: [
      { "branch_slug" => "guam-hq", "name" => "Ambros Inc.", "detail" => "Headquarters, Harmon Industrial Park",
        "label" => "Guam · since 1949" },
      { "branch_slug" => "saipan-marpac", "name" => "MarPac", "detail" => "Marianas Pacific Distributors",
        "label" => "Saipan, Tinian & Rota · since 1974" },
      { "branch_slug" => "palau-shimbros", "name" => "Shimbros", "detail" => "Shimbros International",
        "label" => "Koror, Palau · since 1990" },
      { "branch_slug" => "american-samoa-sopac", "name" => "SoPac", "detail" => "South Pacific Distributors",
        "label" => "Pago Pago, American Samoa · since 2014" }
    ]
  }.freeze

  # The homepage's "Then and now" words (slice W2), each with its length limit.
  THEN_NOW_COPY_LIMITS = {
    then_now_heading: 80,
    then_now_lede: 300,
    then_caption_title: 80,
    then_caption_text: 160,
    now_caption_title: 80,
    now_caption_text: 160
  }.freeze

  # The four island companies are fixed (like the seven brand divisions); staff edit each card's
  # words. The card links to the island's page and shows its crest, both found by this slug.
  COMPANY_CARD_SLUGS = %w[guam-hq saipan-marpac palau-shimbros american-samoa-sopac].freeze
  COMPANY_CARD_LIMITS = { "name" => 60, "detail" => 120, "label" => 80 }.freeze
  COMPANY_CARD_WORDS = { "name" => "company name", "detail" => "detail line", "label" => "since line" }.freeze
  HEADQUARTERS_BRANCH_SLUG = "guam-hq".freeze
  EEO_STATEMENT_LIMIT = 1500
  ACCOMMODATION_CONTACT_LIMIT = 200
  # Current Guam's member support contact (MemberSupportContact), on the Legal pages screen.
  SUPPORT_EMAIL_LIMIT = 254
  SUPPORT_PHONE_LIMIT = 40
  SUPPORT_LABEL_LIMIT = 60

  # Each legal text (slice L1) and the column holding when its words last changed, for the
  # "Last updated" line on its public page and on the Legal pages screen.
  LEGAL_TEXT_STAMPS = {
    terms_markdown: :terms_updated_at,
    privacy_markdown: :privacy_updated_at,
    applicant_privacy_notice: :applicant_privacy_notice_updated_at,
    current_terms_markdown: :current_terms_updated_at,
    current_privacy_markdown: :current_privacy_updated_at,
    current_official_rules_markdown: :current_official_rules_updated_at
  }.freeze

  # The founder story's two photos (homepage and /about), picked by staff in the "founder" slot
  # (MediaSlots): open-corporate photos, so archival prints can be used.
  FOUNDER_MEDIA_SLOTS = {
    founder_media: "the founder portrait",
    founder_family_media: "the founder family photo"
  }.freeze

  belongs_to :hero_then_media, class_name: "MediaAsset", optional: true
  belongs_to :hero_now_media, class_name: "MediaAsset", optional: true
  # Homepage-owned open-page photo slots. Each must pass MediaAsset#open_page_safe? on write
  # (422 / seed error) and is re-checked on every public read.
  OPEN_PAGE_MEDIA_SLOTS = {
    hero_mosaic_target_media: "the homepage hero photo",
    brands_door_media: "the homepage brands door photo",
    team_media: "the homepage team photo"
  }.freeze
  MEDIA_INCLUDES = [ :hero_then_media, :hero_now_media, *OPEN_PAGE_MEDIA_SLOTS.keys, *FOUNDER_MEDIA_SLOTS.keys ].freeze

  [ *OPEN_PAGE_MEDIA_SLOTS.keys, *FOUNDER_MEDIA_SLOTS.keys ].each do |slot|
    belongs_to slot, class_name: "MediaAsset", optional: true
  end

  validates :singleton_guard, inclusion: { in: [ true ] }
  validates :age_gate_copy_version,
            presence: true,
            numericality: { only_integer: true, greater_than_or_equal_to: 1 }
  validates :hero_eyebrow,
            :hero_headline,
            :hero_subheadline,
            :hero_then_label,
            :hero_now_label,
            :responsible_drinking_notice,
            :current_guam_bridge_copy,
            :terms_markdown,
            :privacy_markdown,
            :applicant_privacy_notice,
            :current_terms_markdown,
            :current_privacy_markdown,
            :current_official_rules_markdown,
            :applicant_notice_version,
            :footer_greeting,
            *THEN_NOW_COPY_LIMITS.keys,
            presence: true

  THEN_NOW_COPY_LIMITS.each do |field, limit|
    validates field, length: { maximum: limit }
  end

  validates :hero_mosaic_caption, :team_media_caption, length: { maximum: 80 }
  validates :eeo_statement, presence: true, length: { maximum: EEO_STATEMENT_LIMIT }
  validates :accommodation_contact, length: { maximum: ACCOMMODATION_CONTACT_LIMIT }
  validates :current_support_email, length: { maximum: SUPPORT_EMAIL_LIMIT },
                                    format: { with: MemberSupportContact::EMAIL_FORMAT,
                                              message: "can only use letters, digits and . _ % + - around one @" },
                                    allow_nil: true
  validates :current_support_phone, length: { maximum: SUPPORT_PHONE_LIMIT },
                                    format: { with: MemberSupportContact::PHONE_FORMAT,
                                              message: "needs a digit, and can only use digits, spaces and + ( ) - ." },
                                    allow_nil: true
  validates :current_support_label, length: { maximum: SUPPORT_LABEL_LIMIT },
                                    format: { without: MemberSupportContact::CONTROL_CHARACTERS,
                                              message: "can't contain control characters" },
                                    allow_nil: true

  # The Rewards daily limit (blank = no limit). RewardRedemptionCreator reads it with
  # rewards_daily_points_cap, under the member's lock.
  REWARDS_DAILY_POINTS_CAP_MAX = 1_000_000
  validates :rewards_points_per_pack, numericality: { only_integer: true, greater_than: 0 }, allow_nil: true
  validates :rewards_daily_points_cap,
            numericality: { only_integer: true, greater_than_or_equal_to: 1,
                            less_than_or_equal_to: REWARDS_DAILY_POINTS_CAP_MAX },
            allow_nil: true

  # Slice R4: the store visit rules (StoreVisitRules reads them). The database checks the same ranges.
  validates :rewards_visit_window_minutes, numericality: { only_integer: true, in: StoreVisitRules::WINDOW_MINUTES_RANGE }
  validate { errors.add(:rewards_visit_window_minutes, "must be in steps of 15 minutes") if rewards_visit_window_minutes.to_i % 15 != 0 }
  validates :rewards_visit_days_ahead, numericality: { only_integer: true, in: StoreVisitRules::DAYS_AHEAD_RANGE }
  validates :rewards_visit_same_day, inclusion: { in: [ true, false ] }
  validate :rewards_visit_same_day_given_as_boolean
  after_save { remove_instance_variable(:@rewards_visit_same_day_input) if defined?(@rewards_visit_same_day_input) }

  # Slice R4: keeps the same-day input as sent, for rewards_visit_same_day_given_as_boolean.
  def rewards_visit_same_day=(value)
    @rewards_visit_same_day_input = value
    super
  end
  validates :rewards_visit_lead_minutes, numericality: { only_integer: true, in: StoreVisitRules::LEAD_MINUTES_RANGE }
  validates :rewards_missed_visit_policy, inclusion: { in: StoreVisitRules::MISSED_POLICIES }

  rich_text_fields :terms_markdown, :privacy_markdown, :applicant_privacy_notice,
                   :current_terms_markdown, :current_privacy_markdown, :current_official_rules_markdown

  before_validation :normalize_captions
  before_validation :normalize_homepage_words

  validate :validate_hero_media_compliance
  validate :validate_open_page_media_slots
  validate :validate_founder_media_slots
  validate :validate_company_cards, if: -> { new_record? || will_save_change_to_company_cards? }

  before_save :sync_default_terms_contact
  before_save :stamp_legal_text_changes

  def self.current
    includes(*MEDIA_INCLUDES).first || ensure_defaults!
  end

  # The daily limit alone, without loading the row and its photos. Nil means no limit.
  def self.rewards_daily_points_cap
    pick(:rewards_daily_points_cap)
  end

  # Before setup, use the column default without writing a row. A saved NULL hides estimates.
  def self.rewards_points_per_pack
    select(:rewards_points_per_pack).first_or_initialize.rewards_points_per_pack
  end

  def self.ensure_defaults!
    existing = includes(*MEDIA_INCLUDES).first
    return existing if existing

    create!(default_attributes)
  rescue ActiveRecord::RecordNotUnique
    includes(*MEDIA_INCLUDES).first!
  end

  # DEFAULT_ATTRIBUTES with the Current Guam Terms and Official Rules naming today's support contact
  # and headquarters mailing address.
  def self.default_attributes
    DEFAULT_ATTRIBUTES.merge(
      current_terms_markdown: LegalPageDefaults.current_terms,
      current_official_rules_markdown: LegalPageDefaults.current_official_rules
    )
  end

  # Add the live rule only to the response, never to staff's editable copy.
  def public_current_terms
    cap = rewards_daily_points_cap
    return current_terms_markdown unless cap

    "#{current_terms_markdown}\n\n# Daily redemption limit\n\n" \
      "You can redeem up to #{cap.to_fs(:delimited)} #{'point'.pluralize(cap)} per day. The limit resets at midnight Guam time."
  end

  # Current Guam's member support contact ({ email:, phone:, label: }), for the public payloads.
  def member_support
    MemberSupportContact.current(self)
  end

  # Public mosaic payload. Every tile and the target photo are re-checked against the
  # MediaAsset mosaic invariant at read time, so a photo flagged after it was added
  # (alcohol/tobacco, supplier clearance, minors, or a non-open scope) drops out immediately.
  # `target: null` means "no photo": the homepage then renders the empty hero frame. It
  # never falls back to a built-in photo, so a flagged target cannot come back.
  def public_hero_mosaic(mode: PlatformMode.current)
    tiles = HeroMosaicTile.public_tiles(mode: mode).filter_map do |tile|
      payload = tile.media_asset.open_page_payload(mode: mode)
      next if payload.nil?

      payload.slice(:id, :object_key, :url, :alt_text).merge(focal_point: tile.focal_point)
    end

    { target: public_open_page_media(:hero_mosaic_target_media, mode: mode), tiles: tiles }
  end

  def public_open_page_media(slot, mode: PlatformMode.current)
    raise ArgumentError, "unknown open-page slot #{slot}" unless OPEN_PAGE_MEDIA_SLOTS.key?(slot)

    public_send(slot)&.open_page_payload(mode: mode)
  end

  # The founder photos follow the open-corporate rule (like the history stops they came from),
  # re-checked on every read.
  def public_founder_media(slot, mode: PlatformMode.current)
    raise ArgumentError, "unknown founder slot #{slot}" unless FOUNDER_MEDIA_SLOTS.key?(slot)

    public_send(slot)&.public_payload(mode: mode, for_open_corporate: true)
  end

  # The four company cards in their fixed order, each with its saved words (today's words when the
  # row has none yet).
  def ordered_company_cards
    cards = company_cards.is_a?(Array) ? company_cards : DEFAULT_ATTRIBUTES[:company_cards]
    saved = cards.select { |card| card.is_a?(Hash) }.index_by { |card| card["branch_slug"] }
    COMPANY_CARD_SLUGS.map do |slug|
      card = saved[slug] || {}
      { "branch_slug" => slug }.merge(COMPANY_CARD_LIMITS.keys.to_h { |key| [ key, card[key].to_s ] })
    end
  end

  # The headquarters address and phone come from the Guam island record (Islands screen), so the
  # homepage, the footer and the island page can never disagree. Nil when the island is hidden.
  def self.public_headquarters
    branch = Branch.active.find_by(slug: HEADQUARTERS_BRANCH_SLUG)
    return nil if branch.nil?

    { name: branch.name, address: branch.address, phone: branch.phone, map_url: branch.map_url }
  end

  # How an applicant asks for an accommodation (LC-18): HR's own words when set, otherwise the
  # headquarters phone from the Guam island record, so there's always a way to reach someone.
  def accommodation_contact_line
    saved = accommodation_contact.to_s.strip
    return saved if saved.present?

    phone = self.class.public_headquarters&.dig(:phone).to_s.strip
    phone.present? ? "Call Ambros Inc. at #{phone} and ask for Human Resources." : "Ask for Human Resources at Ambros Inc. headquarters."
  end

  # The version after `version` ("2026-12-v1" → "2027-03-v2"): the Guam month it changed, then a
  # count that only goes up, so each wording an applicant agreed to has its own label.
  def self.next_applicant_notice_version(version, at: Time.current)
    count = version.to_s[/-v(\d+)\z/, 1].to_i
    "#{at.in_time_zone('Pacific/Guam').strftime('%Y-%m')}-v#{count + 1}"
  end

  # Brands the public directory lists right now (the same rule as its division counts).
  def self.public_brand_count(mode: PlatformMode.current)
    Brand.publicly_visible(mode: mode).count
  end

  private

  # Follow contact edits only while the entire document is still the generated default.
  def sync_default_terms_contact
    return unless will_save_change_to_current_support_email? || will_save_change_to_current_support_phone?

    previous = MemberSupportContact.from_values(current_support_email_in_database, current_support_phone_in_database)
    return unless current_terms_markdown == LegalPageDefaults.current_terms(previous)

    self.current_terms_markdown = LegalPageDefaults.current_terms(member_support)
  end

  # Stamps "Last updated" on each legal text whose words changed, and gives a changed applicant
  # notice a new version on the server, so no client can record the wrong one.
  def stamp_legal_text_changes
    now = Time.current
    LEGAL_TEXT_STAMPS.each do |field, stamp|
      public_send(:"#{stamp}=", now) if new_record? ? public_send(stamp).nil? : will_save_change_to_attribute?(field)
    end
    self.current_terms_updated_at = now if will_save_change_to_rewards_daily_points_cap?
    return if new_record? || !will_save_change_to_applicant_privacy_notice?

    self.applicant_notice_version = self.class.next_applicant_notice_version(applicant_notice_version_in_database, at: now)
  end

  def normalize_homepage_words
    THEN_NOW_COPY_LIMITS.each_key do |field|
      value = public_send(field)
      public_send(:"#{field}=", value.strip) if value.is_a?(String)
    end
    return unless company_cards.is_a?(Array)

    self.company_cards = company_cards.map do |card|
      next card unless card.is_a?(Hash)

      card.to_h.transform_keys(&:to_s).transform_values { |value| value.is_a?(String) ? value.strip : value }
    end
  end

  def validate_company_cards
    unless company_cards.is_a?(Array) && company_cards.all?(Hash)
      errors.add(:company_cards, "must list the four island companies")
      return
    end

    slugs = company_cards.map { |card| card["branch_slug"] }
    unless slugs.sort == COMPANY_CARD_SLUGS.sort
      errors.add(:company_cards, "must have one card for each of the four island companies")
      return
    end

    company_cards.each do |card|
      errors.add(:company_cards, "can only hold a company name, a detail line and a since line") if (card.keys - [ "branch_slug", *COMPANY_CARD_LIMITS.keys ]).any?
      COMPANY_CARD_LIMITS.each do |key, limit|
        value = card[key]
        if !value.is_a?(String) || value.empty?
          errors.add(:company_cards, "need a #{COMPANY_CARD_WORDS.fetch(key)} on every card")
        elsif value.length > limit
          errors.add(:company_cards, "need a #{COMPANY_CARD_WORDS.fetch(key)} of #{limit} characters or fewer")
        end
      end
    end
  end

  def validate_founder_media_slots
    FOUNDER_MEDIA_SLOTS.each_key { |slot| validate_media_slot(:"#{slot}_id", slot: "founder") }
  end

  def normalize_captions
    self.hero_mosaic_caption = hero_mosaic_caption.to_s.strip.presence
    self.team_media_caption = team_media_caption.to_s.strip.presence
    self.eeo_statement = eeo_statement.strip if eeo_statement.is_a?(String)
    self.accommodation_contact = accommodation_contact.to_s.strip.presence
    # Only plain spaces are trimmed: a control character stays, so validation refuses it.
    self.current_support_email = trim_spaces(current_support_email)&.downcase
    self.current_support_phone = trim_spaces(current_support_phone)
    self.current_support_label = trim_spaces(current_support_label)
  end

  def trim_spaces(value)
    value.to_s.gsub(/\A +| +\z/, "").presence
  end

  # Every homepage photo (then/now, hero, brands door, team) uses the homepage slot's open-page
  # rule, checked when the photo is set or changed (MediaSlotAttachment).
  def validate_open_page_media_slots
    OPEN_PAGE_MEDIA_SLOTS.each_key { |slot| validate_media_slot(:"#{slot}_id", slot: "homepage") }
  end

  def validate_hero_media_compliance
    validate_media_slot(:hero_then_media_id, slot: "homepage")
    validate_media_slot(:hero_now_media_id, slot: "homepage")
  end

  # A boolean column casts any other word ("maybe", "off", a list) to true or false: the input as
  # sent is kept on every assignment (the writer above) and refused unless it is plainly on or off,
  # even when the cast value matches what is saved.
  BOOLEAN_INPUTS = [ true, false, "true", "false", "1", "0", 1, 0 ].freeze
  def rewards_visit_same_day_given_as_boolean
    return unless defined?(@rewards_visit_same_day_input)
    return if BOOLEAN_INPUTS.include?(@rewards_visit_same_day_input)

    errors.add(:rewards_visit_same_day, "must be on or off")
  end
end
