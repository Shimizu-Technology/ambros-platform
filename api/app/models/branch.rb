require "uri"
require "tzinfo"

class Branch < ApplicationRecord
  include TriggersNetlifyRebuild

  ALLOWED_HOURS_KEYS = %w[warehouse office].freeze
  MAX_HOURS_ENTRIES = 14
  MAX_HOURS_FIELD_LENGTH = 80
  UNSAFE_URL_CHARS = /[\x00-\x20\x7f\\]/

  has_many :staff_role_assignments, dependent: :restrict_with_exception
  has_many :service_markets,
           foreign_key: :serving_branch_id,
           inverse_of: :serving_branch,
           dependent: :restrict_with_exception
  has_many :announcements, dependent: :destroy
  has_many :inquiries, dependent: :restrict_with_exception
  has_many :application_form_templates, dependent: :destroy
  has_many :job_postings, dependent: :restrict_with_exception
  has_many :job_applications, dependent: :restrict_with_exception
  has_many :contact_desks, dependent: :restrict_with_exception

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

      if value.match?(UNSAFE_URL_CHARS)
        errors.add(attr, "must be a valid https:// URL")
        next
      end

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
    unless hours_json.is_a?(Hash)
      errors.add(:hours_json, "must be a JSON object")
      return
    end

    unknown_keys = hours_json.keys.map(&:to_s) - ALLOWED_HOURS_KEYS
    if unknown_keys.any?
      errors.add(:hours_json, "contains unsupported keys: #{unknown_keys.join(', ')}")
      return
    end

    hours_json.each do |key, entries|
      unless entries.is_a?(Array)
        errors.add(:hours_json, "#{key} must be an array of schedule rows")
        next
      end

      if entries.length > MAX_HOURS_ENTRIES
        errors.add(:hours_json, "#{key} cannot exceed #{MAX_HOURS_ENTRIES} schedule rows")
        next
      end

      entries.each_with_index do |row, index|
        unless row.is_a?(Hash)
          errors.add(:hours_json, "#{key}[#{index}] must be an object with days and hours")
          next
        end

        row_keys = row.keys.map(&:to_s)
        unless (row_keys - %w[days hours]).empty?
          errors.add(:hours_json, "#{key}[#{index}] may only contain days and hours")
          next
        end

        days = row.key?("days") ? row["days"] : row[:days]
        hours = row.key?("hours") ? row["hours"] : row[:hours]

        unless days.is_a?(String) && days.strip.present? && days.length <= MAX_HOURS_FIELD_LENGTH
          errors.add(:hours_json, "#{key}[#{index}].days must be a string between 1 and #{MAX_HOURS_FIELD_LENGTH} characters")
        end

        unless hours.is_a?(String) && hours.strip.present? && hours.length <= MAX_HOURS_FIELD_LENGTH
          errors.add(:hours_json, "#{key}[#{index}].hours must be a string between 1 and #{MAX_HOURS_FIELD_LENGTH} characters")
        end
      end
    end
  end

  def validate_open_corporate_media_slots
    validate_open_corporate_slot(:crest_media, crest_media_id, crest_media)
    validate_open_corporate_slot(:hero_media, hero_media_id, hero_media)
    validate_crest_open_page_rule
  end

  # Crests show on the homepage companies row and follow the heritage road, so a crest must
  # pass the same open-page rule as the other homepage-owned photos (MediaAsset#open_page_safe?).
  # Like those slots, it is checked when the crest is set or changed, so a branch manager's
  # hours edit never fails because a crest was flagged later (the public read hides it).
  def validate_crest_open_page_rule
    return if crest_media_id.nil? || crest_media.nil?
    return unless new_record? || will_save_change_to_crest_media_id?

    crest_media.open_page_refusal_reasons.each do |reason|
      errors.add(:crest_media, "#{reason} on a company crest (open homepage)")
    end
  end

  def validate_open_corporate_slot(attribute_name, media_id, media_asset)
    return if media_id.nil?

    if media_asset.nil?
      errors.add(attribute_name, "must reference an existing media asset")
      return
    end
    if !media_asset.ready? && (new_record? || will_save_change_to_attribute?("#{attribute_name}_id"))
      errors.add(attribute_name, MediaAsset::NOT_READY_MESSAGE)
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
