class MediaAsset < ApplicationRecord
  LICENSE_STATUSES = %w[placeholder needs_rights licensed ambros_official].freeze
  UNSERVEABLE_PRODUCTION_LICENSE_STATUSES = %w[placeholder needs_rights].freeze
  USAGE_SCOPES = %w[open_corporate gated_alcohol archival_corporate current_guam].freeze

  before_validation :normalize_fields

  validates :object_key, presence: true, uniqueness: true
  validates :alt_text, presence: true
  validates :license_status, presence: true, inclusion: { in: LICENSE_STATUSES }
  validates :usage_scope, presence: true, inclusion: { in: USAGE_SCOPES }
  validates :depicts_alcohol_or_tobacco, inclusion: { in: [ true, false ] }
  validates :needs_supplier_clearance, inclusion: { in: [ true, false ] }

  validate :refuse_alcohol_or_tobacco_in_open_corporate
  validate :refuse_invalidating_attached_open_hero_slots, on: :update

  def serveable_in_current_mode?(mode: PlatformMode.current)
    return true unless mode.to_s == "production"

    !UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(license_status) && !needs_supplier_clearance?
  end

  def resolved_url
    return public_url if public_url.present?

    cdn_base = ENV["MEDIA_CDN_BASE_URL"].to_s.strip
    return nil if cdn_base.empty?

    "#{cdn_base.chomp('/')}/#{object_key.delete_prefix('/')}"
  end

  def public_payload(mode: PlatformMode.current)
    return nil unless serveable_in_current_mode?(mode: mode)

    {
      id: id,
      object_key: object_key,
      url: resolved_url,
      alt_text: alt_text,
      license_status: license_status,
      usage_scope: usage_scope
    }
  end

  private

  def normalize_fields
    self.object_key = object_key.to_s.strip
    self.public_url = public_url.to_s.strip.presence
    self.alt_text = alt_text.to_s.strip
    self.license_status = license_status.to_s.strip if license_status.present?
    self.usage_scope = usage_scope.to_s.strip if usage_scope.present?
  end

  def refuse_alcohol_or_tobacco_in_open_corporate
    return unless depicts_alcohol_or_tobacco? && usage_scope == "open_corporate"

    errors.add(:depicts_alcohol_or_tobacco, "cannot be true for open_corporate media slots")
  end

  def refuse_invalidating_attached_open_hero_slots
    return unless persisted?

    attached_to_hero = SiteSetting.where(hero_then_media_id: id).or(SiteSetting.where(hero_now_media_id: id)).exists?
    return unless attached_to_hero

    if depicts_alcohol_or_tobacco?
      errors.add(:depicts_alcohol_or_tobacco, "cannot be set to true while attached to an open corporate hero slot")
    end

    unless serveable_in_current_mode?
      errors.add(:license_status, "cannot be downgraded to an unserveable production status while attached to an open corporate hero slot")
    end
  end
end
