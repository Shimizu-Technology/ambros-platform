require "uri"
require "tzinfo"

class Branch < ApplicationRecord
  include MediaSlotAttachment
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
  # The island's contact email is also where staff alerts go when nobody more exact is set up
  # (StaffAlertEmail::TIERS). Checked only when it changes, so an older row can still be edited.
  validates :contact_email, format: { with: PlatformMode::SIMPLE_EMAIL_REGEX, message: "doesn't look like an email address" },
                            allow_blank: true, if: :will_save_change_to_contact_email?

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
    validate_media_slot(:hero_media_id, slot: "island_hero")
    validate_media_slot(:crest_media_id, slot: "island_crest")
  end
end
