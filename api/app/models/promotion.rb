require "tzinfo"

# A Current Guam promotion (spec §3 promotions): one or more brands, a run window, official rules
# and the no-purchase-necessary (SASE/AMOE) instructions. Active promotions publish as soon as
# they're saved and show on the Drop tab while they run.
#
# Compliance rules (spec §4, kept in code whatever a role allows):
#   * no tobacco brand, ever (validation here, plus the enforce_promotion_brand_not_tobacco trigger);
#   * no beer-branded non-alcoholic line together with its alcohol variant (Beer Institute §4.k).
#     Brands already record that link: an NA brand and its alcohol variant share a
#     brand_family_id (for example "Lager" in beer and "Lager Zero" in non-alcoholic).
#   * the hero photo never shows minors or tobacco, and needs a cleared license in production;
#   * only an explicitly approved hero (og_image_approved) becomes the social card. Every other
#     promotion shares the default "21+ · Enjoy responsibly" card.
class Promotion < ApplicationRecord
  include RichTextFields

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  DEFAULT_TIMEZONE = "Pacific/Guam".freeze
  TITLE_MAX = 120
  SUMMARY_MAX = 160
  MAX_BRANDS = 12
  NON_ALCOHOLIC_CATEGORY_SLUG = "non-alcoholic".freeze
  # Media scopes that may carry alcohol imagery on a promotion: alcohol brand creative and
  # Current Guam's own promo creative. Open/archival corporate media flagged as depicting alcohol
  # or tobacco could be tobacco, so it stays refused.
  ALCOHOL_IMAGERY_SCOPES = %w[gated_alcohol current_guam].freeze

  SHARE_ADVISORY = "Please don't share with anyone under 21".freeze
  ELIGIBILITY_NOTE = "Rewards are for Guam residents 21 and older.".freeze
  RAFFLE_DEMO_NOTICE = "Demo — Official Rules / AMOE required before live launch".freeze
  DEFAULT_OG_DESCRIPTION = "21+ · Enjoy responsibly.".freeze
  DEFAULT_OG_IMAGE_ALT = "Current Guam. 21+ · Enjoy responsibly.".freeze
  # Every write that can create an NA/alcohol pair (a promotion's brand set, a brand's family or
  # division) takes this transaction-scoped advisory lock, then re-reads the brands and re-checks
  # inside it. Under READ COMMITTED two such writes could otherwise each pass their check against
  # the other's old data and together leave a pair on a promotion.
  BRAND_PAIRING_LOCK_KEY = 7_203_001

  belongs_to :hero_media, class_name: "MediaAsset", optional: true
  belongs_to :created_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :updated_by_staff_user, class_name: "StaffUser", optional: true
  has_many :promotion_brands, -> { order(:position, :id) }, dependent: :delete_all, inverse_of: :promotion, autosave: true
  has_many :brands, through: :promotion_brands

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }
  validates :title, presence: true, length: { maximum: TITLE_MAX }
  validates :summary, presence: true, length: { maximum: SUMMARY_MAX }
  validates :timezone, presence: true
  validates :starts_at, :ends_at, presence: true
  validates :official_rules_markdown, presence: true
  validates :sase_amoe_instructions, presence: true
  rich_text_fields :official_rules_markdown, :sase_amoe_instructions
  validates :og_image_approved, :is_raffle_demo, :active, :is_sample, inclusion: { in: [ true, false ] }

  validate :validate_timezone
  validate :validate_window
  validate :validate_brands
  validate :validate_hero_media
  validate :refuse_sample_in_production

  scope :publicly_visible, lambda { |mode: PlatformMode.current|
    rel = where(active: true)
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    rel
  }
  scope :not_ended, ->(at: Time.current) { where("promotions.ends_at > ?", at) }

  # Serializes pairing-sensitive writes (see BRAND_PAIRING_LOCK_KEY). Held until the surrounding
  # transaction ends; a no-op outside one (a bare `valid?` writes nothing).
  def self.lock_brand_pairing!
    return unless connection.transaction_open?

    connection.execute("SELECT pg_advisory_xact_lock(#{BRAND_PAIRING_LOCK_KEY})")
  end

  # Media a promotion hero may use, filtered in SQL so a result limit never drops an eligible photo
  # behind ineligible ones. Same rule as #hero_refusal_reasons plus the production license check.
  def self.eligible_hero_media(mode: PlatformMode.current)
    rel = MediaAsset.ready.where(shows_minors: false)
                    .where("media_assets.depicts_alcohol_or_tobacco = FALSE OR media_assets.usage_scope IN (?)",
                           ALCOHOL_IMAGERY_SCOPES)
    if mode.to_s == "production"
      rel = rel.where.not(license_status: MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES)
               .where(needs_supplier_clearance: false)
    end
    rel
  end

  # Brand ids pairing a beer-branded NA line with its alcohol variant, grouped by family:
  # [[na_brand, alcohol_brand, ...], ...]. Empty when the set is fine.
  def self.na_alcohol_conflicts(brands)
    brands.compact.select { |b| b.brand_family_id.present? }.group_by(&:brand_family_id).values.filter_map do |family|
      na = family.select { |b| b.brand_category&.slug == NON_ALCOHOLIC_CATEGORY_SLUG }
      alcohol = family.select(&:alcohol_brand?)
      (na + alcohol) if na.any? && alcohol.any?
    end
  end

  def running?(at: Time.current)
    starts_at <= at && at < ends_at
  end

  def kicker
    names = ordered_brands.map(&:name)
    names.empty? ? "Current Guam" : names.join(" × ")
  end

  def ordered_brands
    promotion_brands.reject(&:marked_for_destruction?).sort_by { |link| [ link.position, link.id || 0 ] }.map(&:brand).compact
  end

  # The hero, as the public app may show it: nil when it isn't serveable in this mode.
  def hero_payload(mode: PlatformMode.current)
    return nil if hero_media.nil? || hero_refusal_reasons(hero_media).any?

    hero_media.public_payload(mode: mode)
  end

  # Social card. Only an approved hero becomes og:image, and only one that is cleared (no supplier
  # clearance pending, even in preview: unfurls travel beyond the app). Everything else gets the
  # default card, which the app serves as /og-default.png.
  def og_metadata(mode: PlatformMode.current)
    title_text = "#{title} · Current Guam"
    image = approved_og_image(mode: mode)
    if image
      {
        title: title_text,
        description: "#{summary} #{DEFAULT_OG_DESCRIPTION}",
        image_url: image[:url],
        image_alt: image[:alt_text],
        default_card: false
      }
    else
      {
        title: title_text,
        description: DEFAULT_OG_DESCRIPTION,
        image_url: nil,
        image_alt: DEFAULT_OG_IMAGE_ALT,
        default_card: true
      }
    end
  end

  def hero_refusal_reasons(asset)
    reasons = asset.status_refusal_reasons
    reasons << "cannot show minors" if asset.shows_minors?
    if asset.depicts_alcohol_or_tobacco? && !ALCOHOL_IMAGERY_SCOPES.include?(asset.usage_scope)
      reasons << "can depict alcohol only with the gated_alcohol or current_guam usage_scope (tobacco imagery is refused everywhere)"
    end
    reasons
  end

  private

  def approved_og_image(mode:)
    return nil unless og_image_approved?
    return nil if hero_media.nil? || hero_media.needs_supplier_clearance?

    payload = hero_payload(mode: mode)
    payload if payload && payload[:url].to_s.start_with?("https://")
  end

  def normalize_fields
    self.slug = slug.to_s.strip.downcase
    self.title = title.to_s.strip
    self.summary = summary.to_s.strip.gsub(/\s+/, " ")
    self.timezone = timezone.to_s.strip.presence || DEFAULT_TIMEZONE
    self.official_rules_markdown = official_rules_markdown.to_s.strip.presence
    self.sase_amoe_instructions = sase_amoe_instructions.to_s.strip.presence
  end

  def validate_timezone
    return if timezone.blank?

    TZInfo::Timezone.get(timezone)
  rescue TZInfo::InvalidTimezoneIdentifier
    errors.add(:timezone, "must be a valid IANA timezone")
  end

  def validate_window
    return if starts_at.blank? || ends_at.blank?

    errors.add(:ends_at, "must be after starts_at") if ends_at <= starts_at
  end

  def validate_brands
    links = promotion_brands.reject(&:marked_for_destruction?)
    if links.empty?
      errors.add(:brand_ids, "must include at least one brand")
      return
    end
    errors.add(:brand_ids, "can include at most #{MAX_BRANDS} brands") if links.size > MAX_BRANDS

    brands = links.map(&:brand)
    if brands.any?(&:nil?)
      errors.add(:brand_ids, "must reference existing brands")
      return
    end
    if brands.map(&:id).uniq.size != brands.size
      errors.add(:brand_ids, "cannot list the same brand twice")
    end

    tobacco = brands.select(&:tobacco_listing?)
    if tobacco.any?
      errors.add(:brand_ids, "cannot include a tobacco brand (#{tobacco.map(&:name).join(', ')}): tobacco is never on promotions")
    end

    # Under the pairing lock, read every brand's family and division as committed now, not as
    # they were when the request loaded them.
    self.class.lock_brand_pairing!
    fresh = Brand.includes(:brand_category).where(id: brands.map(&:id)).to_a
    self.class.na_alcohol_conflicts(fresh).each do |family|
      errors.add(
        :brand_ids,
        "cannot pair a non-alcoholic line with its alcohol variant in one promotion (#{family.map(&:name).join(' and ')})"
      )
    end
  end

  def validate_hero_media
    return if hero_media_id.nil?

    if hero_media.nil?
      errors.add(:hero_media_id, "must reference an existing media asset")
      return
    end

    hero_refusal_reasons(hero_media).each { |reason| errors.add(:hero_media_id, reason) }
    return if hero_media.serveable_in_current_mode?

    errors.add(
      :hero_media_id,
      "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
    )
  end

  def refuse_sample_in_production
    return unless PlatformMode.current == "production" && is_sample?
    return unless new_record? || active? || will_save_change_to_is_sample?

    errors.add(:is_sample, "cannot create or activate sample promotions in production mode")
  end
end
