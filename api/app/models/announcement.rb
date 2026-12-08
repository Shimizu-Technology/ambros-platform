require "uri"
require "tzinfo"

class Announcement < ApplicationRecord
  SAFE_RELATIVE_PATH_REGEX = %r{\A/(?!/)}

  belongs_to :branch, optional: true

  before_validation :normalize_fields

  validates :title, presence: true
  validates :body, presence: true
  validates :timezone, presence: true
  validates :starts_at, presence: true
  validates :active, inclusion: { in: [ true, false ] }

  validate :validate_iana_timezone
  validate :validate_ends_at_after_starts_at
  validate :validate_cta_url

  scope :currently_live, ->(now = Time.current) {
    where(active: true)
      .where("starts_at <= ?", now)
      .where("ends_at IS NULL OR ends_at > ?", now)
  }

  scope :for_public_branch, ->(branch_id) {
    branch_id.present? ? where(branch_id: [ nil, branch_id ]) : where(branch_id: nil)
  }

  scope :ordered_for_display, -> {
    order(Arel.sql("CASE WHEN branch_id IS NULL THEN 0 ELSE 1 END ASC"), starts_at: :desc, id: :desc)
  }

  def status_at(now = Time.current)
    return "inactive" unless active?
    return "scheduled" if starts_at.present? && starts_at > now
    return "expired" if ends_at.present? && ends_at <= now

    "live"
  end

  private

  def normalize_fields
    self.title = title.to_s.strip
    self.body = body.to_s.strip
    self.cta_label = cta_label.to_s.strip.presence
    self.cta_url = cta_url.to_s.strip.presence
    self.timezone = timezone.to_s.strip.presence || "Pacific/Guam"
  end

  def validate_iana_timezone
    return if timezone.blank?

    TZInfo::Timezone.get(timezone)
  rescue TZInfo::InvalidTimezoneIdentifier
    errors.add(:timezone, "must be a valid IANA timezone identifier")
  end

  def validate_ends_at_after_starts_at
    return if starts_at.blank? || ends_at.blank?
    return if ends_at > starts_at

    errors.add(:ends_at, "must be after starts_at")
  end

  def validate_cta_url
    return if cta_url.blank?
    return if cta_url.match?(SAFE_RELATIVE_PATH_REGEX)

    uri = URI.parse(cta_url)
    return if uri.is_a?(URI::HTTPS) && uri.host.present?

    errors.add(:cta_url, "must be a relative path starting with / or a valid https:// URL")
  rescue URI::InvalidURIError
    errors.add(:cta_url, "must be a relative path starting with / or a valid https:// URL")
  end
end
