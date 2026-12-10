require "uri"

class Brand < ApplicationRecord
  include TriggersNetlifyRebuild

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  GUAM_TIMEZONE = "Pacific/Guam"
  MAX_SORT_ORDER = 2_147_483_647
  TOBACCO_STATUTORY_NOTICE =
    "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).".freeze

  belongs_to :brand_category, optional: true
  belongs_to :logo_media_asset, class_name: "MediaAsset", optional: true
  belongs_to :hero_media_asset, class_name: "MediaAsset", optional: true
  has_many :reward_qr_batches, dependent: :restrict_with_error
  has_many :promotion_brands, dependent: :restrict_with_error
  has_many :reward_items, dependent: :restrict_with_error

  ALCOHOL_CATEGORY_SLUGS = %w[beer wine liquor].freeze
  # The columns the NA/alcohol pairing rule reads (family, and the division that makes a brand NA
  # or alcohol).
  PAIRING_ATTRIBUTES = %w[brand_family_id brand_category_id].freeze

  before_validation :normalize_fields
  before_validation :sync_regulated_age_gate_flag

  validates :brand_category_id, presence: true
  validates :slug,
            presence: true,
            uniqueness: true,
            format: { with: SLUG_FORMAT },
            exclusion: { in: BrandCategory::SLUGS, message: "cannot use a reserved division slug" }
  validates :name, presence: true
  validates :age_gate_21, inclusion: { in: [ true, false ] }
  validates :is_tobacco_corporate_only, inclusion: { in: [ true, false ] }
  validates :featured, inclusion: { in: [ true, false ] }
  validates :active, inclusion: { in: [ true, false ] }
  validates :is_sample, inclusion: { in: [ true, false ] }
  validates :sort_order,
            numericality: {
              only_integer: true,
              greater_than_or_equal_to: 0,
              less_than_or_equal_to: MAX_SORT_ORDER
            }

  validate :validate_brand_category_exists
  validate :validate_tobacco_compliance
  validate :refuse_tobacco_reclassification_of_reward_brand
  validate :refuse_tobacco_reclassification_of_promoted_brand
  validate :refuse_tobacco_reclassification_of_reward_item_brand
  validate :refuse_na_alcohol_pairing_on_promotions
  validate :validate_external_url
  validate :validate_territory_slugs
  validate :validate_service_market_ids
  validate :validate_media_assets_compliance
  validate :refuse_sample_in_production

  # Featured brands first, then A to Z by name (spec decision 2026-12-10: no hand ordering, so
  # `sort_order` is no longer read or set by staff).
  scope :ordered, -> { order(featured: :desc).order(arel_table[:name].lower.asc, arel_table[:id].asc) }

  scope :publicly_visible, lambda { |mode: PlatformMode.current|
    rel = joins(:brand_category).where(active: true, brand_categories: { active: true })
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    rel
  }

  scope :non_tobacco, -> { where(is_tobacco_corporate_only: false) }

  scope :new_arrivals, lambda { |today: guam_today|
    where("brands.new_until IS NOT NULL AND brands.new_until >= ?", today)
  }

  scope :for_territory, lambda { |territory_slug|
    normalized = territory_slug.to_s.strip.downcase
    where("brands.territory_slugs @> ?::jsonb", [ normalized ].to_json)
  }

  scope :for_service_market, lambda { |market_id|
    where("brands.service_market_ids @> ?::jsonb", [ market_id.to_i ].to_json)
  }

  def self.guam_today(at: Time.current)
    at.in_time_zone(GUAM_TIMEZONE).to_date
  end

  def new_arrival?(today: self.class.guam_today)
    new_until.present? && new_until >= today
  end

  def regulated_category?
    brand_category&.regulated? == true
  end

  def tobacco_category?
    brand_category&.tobacco? == true
  end

  # Beer, wine and liquor brands: their logos and product imagery may show on the brands
  # directory and brand detail pages (spec v8 §4.0). Tobacco is never an alcohol brand.
  def alcohol_brand?
    ALCOHOL_CATEGORY_SLUGS.include?(brand_category&.slug)
  end

  # Tobacco stays a text-only corporate listing: no logos, pack shots, flavors or OG image.
  def tobacco_listing?
    is_tobacco_corporate_only? || tobacco_category?
  end

  # The brand directory / detail slot payloads. Every public brand path reads media here.
  def logo_page_payload(mode: PlatformMode.current)
    return nil if tobacco_listing?

    logo_media_asset&.brand_page_payload(self, mode: mode)
  end

  def hero_page_payload(mode: PlatformMode.current)
    return nil if tobacco_listing?

    hero_media_asset&.brand_page_payload(self, mode: mode)
  end

  def og_metadata(mode: PlatformMode.current)
    if tobacco_listing?
      corporate_name = supplier_name.presence || name
      title = "#{corporate_name} · Tobacco Division · Ambros Inc."
      description = "#{TOBACCO_STATUTORY_NOTICE} 21+ only."
      {
        title: title,
        description: description,
        image_url: nil,
        og_title: title,
        og_description: description,
        og_image: nil,
        age_restricted: true
      }
    else
      title = "#{name} · Ambros Inc."
      description = (summary.presence || "#{name} distributed by Ambros Inc. in Guam, Saipan, Palau and American Samoa.").truncate(160)
      # Social unfurls travel beyond the brand pages, so the OG image keeps the stricter
      # open-corporate rule: an alcohol brand's gated_alcohol imagery never becomes og:image.
      image_url =
        hero_media_asset&.public_payload(mode: mode, for_open_corporate: true)&.dig(:url) ||
        logo_media_asset&.public_payload(mode: mode, for_open_corporate: true)&.dig(:url)
      {
        title: title,
        description: description,
        image_url: image_url,
        og_title: title,
        og_description: description,
        og_image: image_url,
        age_restricted: false
      }
    end
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase
    self.name = name.to_s.strip
    self.supplier_name = supplier_name.to_s.strip.presence
    self.brand_family_id = brand_family_id.to_s.strip.downcase.presence
    self.summary = summary.to_s.strip.presence
    self.tasting_notes = tasting_notes.to_s.strip.presence
    self.external_url = external_url.to_s.strip.presence

    if territory_slugs.is_a?(Array)
      self.territory_slugs = territory_slugs.map { |entry| entry.is_a?(String) ? entry.strip.downcase : entry }
    end

    if service_market_ids.is_a?(Array)
      self.service_market_ids = service_market_ids.map do |entry|
        if entry.is_a?(Integer)
          entry
        elsif entry.is_a?(String) && entry.strip.match?(/\A\d+\z/)
          entry.strip.to_i
        else
          entry
        end
      end
    end
  end

  def validate_brand_category_exists
    return if brand_category_id.blank?
    return if brand_category.present?

    errors.add(:brand_category, "must reference an existing brand category")
  end

  # `age_gate_21` is a data-only column since spec v8 §4.0: nothing on the Ambros site reads
  # it. The database still requires it to be true for regulated categories (a trigger and
  # the tobacco check constraint), so keep the value in step with the category instead of
  # asking staff to set it.
  def sync_regulated_age_gate_flag
    self.age_gate_21 = true if brand_category&.regulated?
  end

  # Mirrors the prevent_reward_qr_brand_tobacco_reclassification trigger so the admin gets a 422
  # instead of a database error: a brand printed on QR cards can never become tobacco.
  def refuse_tobacco_reclassification_of_reward_brand
    return if new_record?
    return unless will_save_change_to_brand_category_id? || will_save_change_to_is_tobacco_corporate_only?
    return unless brand_category&.tobacco? || is_tobacco_corporate_only?
    return unless RewardQrBatch.exists?(brand_id: id)

    errors.add(:brand_category_id, "cannot move to tobacco while the brand is on Rewards QR batches")
  end

  # Mirrors the prevent_promotion_brand_tobacco_reclassification trigger: a brand on any Current
  # Guam promotion can never become tobacco.
  def refuse_tobacco_reclassification_of_promoted_brand
    return if new_record?
    return unless will_save_change_to_brand_category_id? || will_save_change_to_is_tobacco_corporate_only?
    return unless brand_category&.tobacco? || is_tobacco_corporate_only?
    return unless PromotionBrand.exists?(brand_id: id)

    errors.add(:brand_category_id, "cannot move to tobacco while the brand is on a Current Guam promotion")
  end

  # Mirrors the prevent_reward_item_brand_tobacco_reclassification trigger: a brand on any Rewards
  # shop item can never become tobacco.
  def refuse_tobacco_reclassification_of_reward_item_brand
    return if new_record?
    return unless will_save_change_to_brand_category_id? || will_save_change_to_is_tobacco_corporate_only?
    return unless brand_category&.tobacco? || is_tobacco_corporate_only?
    return unless RewardItem.exists?(brand_id: id)

    errors.add(:brand_category_id, "cannot move to tobacco while the brand is on a Rewards shop item")
  end

  # Beer Institute §4.k: a beer-branded NA line and its alcohol variant never share a promotion.
  # Promotion validates its own brand set; this catches the other way in, a brand edit (family or
  # division) that would create that pair on a promotion it is already on.
  def refuse_na_alcohol_pairing_on_promotions
    return if new_record?
    return unless will_save_change_to_brand_family_id? || will_save_change_to_brand_category_id?

    # Serialized with promotion brand-set changes and other family/division edits; every read
    # below happens inside the lock, so it sees whatever those writes committed.
    Promotion.lock_brand_pairing!
    # The brand as it will be after this save: its committed row (read inside the lock, so a
    # concurrent edit to this same brand that committed first is included) with only this save's
    # own family and division changes applied on top. `self` may hold stale values for whatever
    # this request didn't change.
    merged = pairing_state_after_save
    PromotionBrand.where(brand_id: id).distinct.pluck(:promotion_id).each do |promotion_id|
      siblings = Brand.includes(:brand_category)
                      .joins(:promotion_brands)
                      .where(promotion_brands: { promotion_id: promotion_id })
                      .where.not(id: id)
                      .to_a
      next if Promotion.na_alcohol_conflicts(siblings + [ merged ]).empty?

      errors.add(:brand_family_id, "would pair a non-alcoholic line with its alcohol variant on a Current Guam promotion")
      break
    end
  end

  def pairing_state_after_save
    committed = Brand.includes(:brand_category).find_by(id: id)
    return self if committed.nil?

    PAIRING_ATTRIBUTES.each do |attribute|
      committed[attribute] = self[attribute] if will_save_change_to_attribute?(attribute)
    end
    committed
  end

  def validate_tobacco_compliance
    if brand_category&.tobacco?
      unless is_tobacco_corporate_only?
        errors.add(:is_tobacco_corporate_only, "must be true for tobacco brands")
      end

      if logo_media_asset_id.present?
        errors.add(:logo_media_asset_id, "must be blank for tobacco corporate-only listings")
      end

      if hero_media_asset_id.present?
        errors.add(:hero_media_asset_id, "must be blank for tobacco corporate-only listings")
      end
    elsif is_tobacco_corporate_only?
      errors.add(:is_tobacco_corporate_only, "can only be true for brands in the tobacco category")
    end
  end

  def validate_external_url
    return if external_url.blank?

    uri = URI.parse(external_url)
    return if uri.is_a?(URI::HTTPS) && uri.host.present?

    errors.add(:external_url, "must be a valid https:// URL")
  rescue URI::InvalidURIError
    errors.add(:external_url, "must be a valid https:// URL")
  end

  def validate_territory_slugs
    unless territory_slugs.is_a?(Array)
      errors.add(:territory_slugs, "must be an array of active branch slugs")
      return
    end

    if territory_slugs.any? { |entry| !entry.is_a?(String) || entry.blank? }
      errors.add(:territory_slugs, "must contain only valid branch slug strings")
      return
    end

    deduped = territory_slugs.uniq
    self.territory_slugs = deduped
    return if deduped.empty?

    active_branch_slugs = Branch.where(active: true).pluck(:slug)
    invalid = deduped - active_branch_slugs
    return if invalid.empty?

    errors.add(:territory_slugs, "contains unknown or inactive territories: #{invalid.join(', ')}")
  end

  def validate_service_market_ids
    unless service_market_ids.is_a?(Array)
      errors.add(:service_market_ids, "must be an array of service market IDs")
      return
    end

    if service_market_ids.any? { |entry| !entry.is_a?(Integer) || entry <= 0 }
      errors.add(:service_market_ids, "must contain only valid service market IDs")
      return
    end

    deduped = service_market_ids.uniq
    self.service_market_ids = deduped
    return if deduped.empty?

    existing_ids = ServiceMarket.where(id: deduped).pluck(:id)
    missing = deduped - existing_ids
    return if missing.empty?

    errors.add(:service_market_ids, "contains unknown service market IDs: #{missing.join(', ')}")
  end

  def validate_media_assets_compliance
    validate_media_slot(:logo_media_asset, logo_media_asset_id, logo_media_asset)
    validate_media_slot(:hero_media_asset, hero_media_asset_id, hero_media_asset)
  end

  def validate_media_slot(attribute, media_id, asset)
    return if media_id.nil?
    # Tobacco listings refuse any media in validate_tobacco_compliance.
    return if tobacco_listing?

    if asset.nil?
      errors.add(attribute, "must reference an existing media asset")
      return
    end

    asset.brand_page_refusal_reasons(self).each do |reason|
      errors.add(attribute, reason)
    end

    return if asset.serveable_in_current_mode?

    errors.add(
      attribute,
      "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
    )
  end

  def refuse_sample_in_production
    return unless PlatformMode.current == "production" && is_sample?
    return unless new_record? || active? || will_save_change_to_is_sample?

    errors.add(:is_sample, "cannot create or activate sample brands in production mode")
  end
end
