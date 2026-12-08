require "uri"
require "tzinfo"

class Branch < ApplicationRecord
  has_many :staff_role_assignments, dependent: :restrict_with_exception
  has_many :service_markets,
           foreign_key: :serving_branch_id,
           inverse_of: :serving_branch,
           dependent: :restrict_with_exception
  has_many :announcements, dependent: :destroy

  belongs_to :crest_media, class_name: "MediaAsset", optional: true
  belongs_to :hero_media, class_name: "MediaAsset", optional: true

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true
  validates :name, presence: true
  validates :territory_code, presence: true
  validates :timezone, presence: true
  validates :sort_order, numericality: { only_integer: true }

  validate :validate_iana_timezone
  validate :validate_https_urls
  validate :validate_hours_json
  validate :validate_open_corporate_media_slots

  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(sort_order: :asc, id: :asc) }

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.name = name.to_s.strip if name.present?
    self.territory_code = territory_code.to_s.strip.upcase if territory_code.present?
    self.timezone = timezone.to_s.strip if timezone.present?
    self.address = address.to_s.strip.presence
    self.map_url = map_url.to_s.strip.presence
    self.phone = phone.to_s.strip.presence
    self.contact_email = contact_email.to_s.strip.presence
    self.external_consumer_url = external_consumer_url.to_s.strip.presence
    self.external_consumer_label = external_consumer_label.to_s.strip.presence
    self.description = description.to_s.strip.presence
    self.hours_json = {} if hours_json.nil?
  end

  def validate_iana_timezone
    return if timezone.blank?

    TZInfo::Timezone.get(timezone)
  rescue TZInfo::InvalidTimezoneIdentifier
    errors.add(:timezone, "must be a valid IANA timezone identifier")
  end

  def validate_https_urls
    %i[map_url external_consumer_url].each do |attr|
      value = public_send(attr)
      next if value.blank?

      begin
        uri = URI.parse(value)
        unless uri.is_a?(URI::HTTPS) && uri.host.present?
          errors.add(attr, "must be a valid https:// URL")
        end
      rescue URI::InvalidURIError
        errors.add(attr, "must be a valid https:// URL")
      end
    end
  end

  def validate_hours_json
    return if hours_json.is_a?(Hash)

    errors.add(:hours_json, "must be a JSON object")
  end

  def validate_open_corporate_media_slots
    validate_open_corporate_slot(:crest_media, crest_media_id, crest_media)
    validate_open_corporate_slot(:hero_media, hero_media_id, hero_media)
  end

  def validate_open_corporate_slot(attribute_name, media_id, media_asset)
    return if media_id.nil?

    if media_asset.nil?
      errors.add(attribute_name, "must reference an existing media asset")
      return
    end

    unless MediaAsset::OPEN_CORPORATE_HERO_SCOPES.include?(media_asset.usage_scope)
      errors.add(attribute_name, "must use open_corporate or archival_corporate usage_scope on an open corporate branch slot")
    end

    if media_asset.depicts_alcohol_or_tobacco?
      errors.add(attribute_name, "cannot depict alcohol or tobacco on an open corporate branch slot")
    end

    unless media_asset.serveable_in_current_mode?
      errors.add(
        attribute_name,
        "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
      )
    end
  end
end
