require "uri"
require "tzinfo"

class CuratedEvent < ApplicationRecord
  include TriggersNetlifyRebuild

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  SITE_SCOPES = %w[ambros current both].freeze
  SOURCE_KINDS = %w[curated hafapass hafagolf].freeze
  PARTNER_SOURCE_KINDS = %w[hafapass hafagolf].freeze

  belongs_to :branch, optional: true
  belongs_to :media, class_name: "MediaAsset", optional: true
  has_many :outbound_clicks, -> { where(target_type: "CuratedEvent") }, foreign_key: :target_id, dependent: :delete_all

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }
  validates :title, presence: true
  validates :site_scope, presence: true, inclusion: { in: SITE_SCOPES }
  validates :timezone, presence: true
  validates :starts_at, presence: true
  validates :summary, presence: true
  validates :source_kind, presence: true, inclusion: { in: SOURCE_KINDS }
  validates :age_gate_21, inclusion: { in: [ true, false ] }
  validates :is_sample, inclusion: { in: [ true, false ] }
  validates :active, inclusion: { in: [ true, false ] }
  validates :giveaway, inclusion: { in: [ true, false ] }

  validate :validate_timezone
  validate :validate_ends_at_after_starts_at
  validate :validate_https_urls
  validate :validate_partner_link_host
  validate :validate_branch_exists

  # The one normalization for site_scope, shared with the admin scope check so a permission
  # lookup and the saved value never disagree ("AMBROS", " both ").
  def self.normalize_site_scope(value)
    value.to_s.strip.downcase
  end
  validate :validate_media_compliance
  validate :refuse_sample_in_production

  scope :upcoming, ->(at: Time.current) { where("COALESCE(ends_at, starts_at) >= ?", at) }

  scope :publicly_visible, lambda { |mode: PlatformMode.current, include_past: false|
    rel = where(active: true)
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    include_past ? rel : rel.upcoming
  }

  scope :for_site_scope, lambda { |scope_name|
    case scope_name.to_s
    when "ambros"
      where(site_scope: %w[ambros both])
    when "current"
      where(site_scope: %w[current both])
    when "both"
      where(site_scope: "both")
    else
      all
    end
  }

  # The stored partner link is https and on its partner's host (re-checked at redirect time, so a
  # row written around the model can't turn the click redirect into an open redirect).
  def valid_partner_destination?
    uri = URI.parse(partner_link_url.to_s)
    return false unless uri.is_a?(URI::HTTPS) && uri.host.present? && uri.userinfo.nil?

    expected = case source_kind
    when "hafapass" then HafapassConfig.web_host
    when "hafagolf" then HafapassConfig::HAFAGOLF_HOST
    end
    expected.present? && uri.host.casecmp?(expected)
  rescue URI::InvalidURIError
    false
  end

  def og_metadata(mode: PlatformMode.current)
    if age_gate_21?
      {
        title: "#{title} · Ambros Inc.",
        description: "21+ · Enjoy responsibly. Event details intended for adults 21+ only.",
        image_url: nil,
        age_restricted: true
      }
    else
      {
        title: "#{title} · Ambros Inc.",
        description: summary.truncate(160),
        image_url: media&.public_payload(mode: mode, for_open_corporate: true)&.dig(:url),
        age_restricted: false
      }
    end
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase
    self.title = title.to_s.strip
    self.site_scope = self.class.normalize_site_scope(site_scope) if site_scope.present?
    self.timezone = timezone.to_s.strip if timezone.present?
    self.venue = venue.to_s.strip.presence
    self.summary = summary.to_s.strip
    self.rules_pdf_url = rules_pdf_url.to_s.strip.presence
    self.partner_link_url = partner_link_url.to_s.strip.presence
    self.source_kind = source_kind.to_s.strip.downcase if source_kind.present?
  end

  def validate_timezone
    return if timezone.blank?

    TZInfo::Timezone.get(timezone)
  rescue TZInfo::InvalidTimezoneIdentifier
    errors.add(:timezone, "must be a valid IANA timezone")
  end

  def validate_ends_at_after_starts_at
    return if starts_at.blank? || ends_at.blank?
    return if ends_at >= starts_at

    errors.add(:ends_at, "must be on or after starts_at")
  end

  def validate_https_urls
    validate_https_url(:rules_pdf_url, rules_pdf_url)
    validate_https_url(:partner_link_url, partner_link_url)
  end

  def validate_https_url(attribute, value)
    return if value.blank?

    uri = URI.parse(value)
    return if uri.is_a?(URI::HTTPS) && uri.host.present?

    errors.add(attribute, "must be a valid https:// URL")
  rescue URI::InvalidURIError
    errors.add(attribute, "must be a valid https:// URL")
  end

  # Partner events only ever link to their partner (spec §5), so the outbound click redirect can
  # never be pointed anywhere else: HåfaPass events to the HåfaPass site, HafaGolf events to HafaGolf.
  def validate_partner_link_host
    return if partner_link_url.blank? || errors.include?(:partner_link_url)
    return unless PARTNER_SOURCE_KINDS.include?(source_kind)
    return if valid_partner_destination?

    host = source_kind == "hafagolf" ? HafapassConfig::HAFAGOLF_HOST : (HafapassConfig.web_host || "the HåfaPass site")
    errors.add(:partner_link_url, "must be on #{host} for #{source_kind} events")
  end

  def validate_branch_exists
    return if branch_id.nil?
    return if branch.present?

    errors.add(:branch, "must reference an existing branch")
  end

  def validate_media_compliance
    return if media_id.nil?

    if media.nil?
      errors.add(:media, "must reference an existing media asset")
      return
    end
    errors.add(:media, MediaAsset::NOT_READY_MESSAGE) if !media.ready? && (new_record? || will_save_change_to_media_id?)

    unless age_gate_21?
      unless MediaAsset::OPEN_CORPORATE_HERO_SCOPES.include?(media.usage_scope)
        errors.add(:media, "must use open_corporate or archival_corporate usage_scope for ungated events")
      end

      if media.depicts_alcohol_or_tobacco?
        errors.add(:media, "cannot depict alcohol or tobacco on an ungated event")
      end
    end

    return if media.serveable_in_current_mode?

    errors.add(
      :media,
      "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
    )
  end

  def refuse_sample_in_production
    return unless PlatformMode.current == "production" && is_sample?
    return unless new_record? || active? || will_save_change_to_is_sample?

    errors.add(:is_sample, "cannot create or activate sample events in production mode")
  end
end
