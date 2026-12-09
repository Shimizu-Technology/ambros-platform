class SiteSetting < ApplicationRecord
  include TriggersNetlifyRebuild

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

      Beverage alcohol content is intended strictly for adults aged 21 and older in Guam and applicable Oceania territories. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

      ## Tobacco Corporate Information

      Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.
    MARKDOWN
    privacy_markdown: <<~MARKDOWN.strip,
      # Privacy Policy

      Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

      ## Age Verification Cookies

      Age verification status is stored in a host-only cookie (`ambros_age` or `cg_age`) without retaining your date of birth.
    MARKDOWN
    applicant_privacy_notice: "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.",
    footer_greeting: "Håfa Adai!"
  }.freeze

  belongs_to :hero_then_media, class_name: "MediaAsset", optional: true
  belongs_to :hero_now_media, class_name: "MediaAsset", optional: true
  belongs_to :hero_mosaic_target_media, class_name: "MediaAsset", optional: true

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
            presence: true

  validate :validate_hero_media_compliance
  validate :validate_hero_mosaic_target

  def self.current
    includes(:hero_then_media, :hero_now_media, :hero_mosaic_target_media).first || ensure_defaults!
  end

  def self.ensure_defaults!
    existing = includes(:hero_then_media, :hero_now_media, :hero_mosaic_target_media).first
    return existing if existing

    create!(DEFAULT_ATTRIBUTES)
  rescue ActiveRecord::RecordNotUnique
    includes(:hero_then_media, :hero_now_media, :hero_mosaic_target_media).first!
  end

  # Public mosaic payload. Every tile and the target photo are re-checked against the
  # MediaAsset mosaic invariant at read time, so a photo flagged after it was added
  # (alcohol/tobacco, supplier clearance, minors, or a non-open scope) drops out immediately.
  def public_hero_mosaic(mode: PlatformMode.current)
    target = hero_mosaic_target_media
    target_payload =
      if target&.mosaic_safe?(mode: mode)
        target.public_payload(mode: mode, for_open_corporate: true)
      end

    tiles = HeroMosaicTile.public_tiles(mode: mode).filter_map do |tile|
      payload = tile.media_asset.public_payload(mode: mode, for_open_corporate: true)
      next if payload.nil? || payload[:url].blank?

      payload.slice(:id, :object_key, :url, :alt_text).merge(focal_point: tile.focal_point)
    end

    { target: target_payload, tiles: tiles }
  end

  private

  def validate_hero_mosaic_target
    return if hero_mosaic_target_media_id.nil?

    if hero_mosaic_target_media.nil?
      errors.add(:hero_mosaic_target_media, "must reference an existing media asset")
      return
    end

    hero_mosaic_target_media.mosaic_refusal_reasons.each do |reason|
      errors.add(:hero_mosaic_target_media, "#{reason} on the open homepage mosaic")
    end

    unless hero_mosaic_target_media.serveable_in_current_mode?
      errors.add(
        :hero_mosaic_target_media,
        "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
      )
    end
  end

  def validate_hero_media_compliance
    validate_open_hero_slot(:hero_then_media, hero_then_media_id, hero_then_media)
    validate_open_hero_slot(:hero_now_media, hero_now_media_id, hero_now_media)
  end

  def validate_open_hero_slot(attribute_name, media_id, media_asset)
    return if media_id.nil?

    if media_asset.nil?
      errors.add(attribute_name, "must reference an existing media asset")
      return
    end

    unless MediaAsset::OPEN_CORPORATE_HERO_SCOPES.include?(media_asset.usage_scope)
      errors.add(attribute_name, "must use open_corporate or archival_corporate usage_scope on an open corporate hero slot")
    end

    if media_asset.depicts_alcohol_or_tobacco?
      errors.add(attribute_name, "cannot depict alcohol or tobacco on an open corporate hero slot")
    end

    unless media_asset.serveable_in_current_mode?
      errors.add(
        attribute_name,
        "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
      )
    end
  end
end
