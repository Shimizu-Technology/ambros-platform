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
    terms_markdown: <<~MARKDOWN.strip,
      # Terms of Use

      These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.

      ## Responsible Beverage Marketing (21+)

      Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

      ## Tobacco Corporate Information

      Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.
    MARKDOWN
    privacy_markdown: <<~MARKDOWN.strip,
      # Privacy Policy

      Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

      ## Age Verification Cookies

      The Ambros Inc. site has no age verification and sets no age cookie. Current Guam stores its age verification status in a host-only cookie (`cg_age`) without retaining your date of birth.
    MARKDOWN
    applicant_privacy_notice: "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.",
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
            :footer_greeting,
            *THEN_NOW_COPY_LIMITS.keys,
            presence: true

  THEN_NOW_COPY_LIMITS.each do |field, limit|
    validates field, length: { maximum: limit }
  end

  validates :hero_mosaic_caption, :team_media_caption, length: { maximum: 80 }

  rich_text_fields :terms_markdown, :privacy_markdown, :applicant_privacy_notice

  before_validation :normalize_captions
  before_validation :normalize_homepage_words

  validate :validate_hero_media_compliance
  validate :validate_open_page_media_slots
  validate :validate_founder_media_slots
  validate :validate_company_cards, if: -> { new_record? || will_save_change_to_company_cards? }

  def self.current
    includes(*MEDIA_INCLUDES).first || ensure_defaults!
  end

  def self.ensure_defaults!
    existing = includes(*MEDIA_INCLUDES).first
    return existing if existing

    create!(DEFAULT_ATTRIBUTES)
  rescue ActiveRecord::RecordNotUnique
    includes(*MEDIA_INCLUDES).first!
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

  # Brands the public directory lists right now (the same rule as its division counts).
  def self.public_brand_count(mode: PlatformMode.current)
    Brand.publicly_visible(mode: mode).count
  end

  private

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
end
