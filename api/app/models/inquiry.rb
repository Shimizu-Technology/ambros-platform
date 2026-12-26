require "digest"
require "openssl"
require "securerandom"

class Inquiry < ApplicationRecord
  KINDS = %w[new_account bulk_event sponsorship brand_partner general].freeze
  TEAM_BY_KIND = {
    "new_account" => "sales_accounts",
    "bulk_event" => "events_orders",
    "sponsorship" => "marketing_community",
    "brand_partner" => "brand_partnerships",
    "general" => "island_desk"
  }.freeze
  KIND_LABELS = {
    "new_account" => "Open a Business Account",
    "bulk_event" => "Bulk / Event Beverage Order",
    "sponsorship" => "Sponsorship / Community Event",
    "brand_partner" => "Brand Partner / Supplier",
    "general" => "General Island Inquiry"
  }.freeze
  TEAM_LABELS = {
    "sales_accounts" => "New Accounts",
    "events_orders" => "Events & Sponsorships",
    "marketing_community" => "Events & Sponsorships",
    "brand_partnerships" => "Brand Partnerships",
    "island_desk" => "Island Desk"
  }.freeze
  # Alert recipients can subscribe to either queue at the shared desk.
  ROUTING_LABELS = TEAM_LABELS.merge(
    "events_orders" => "#{TEAM_LABELS.fetch('events_orders')} (bulk orders)",
    "marketing_community" => "#{TEAM_LABELS.fetch('marketing_community')} (sponsorship requests)"
  ).freeze
  # spam: "not a real inquiry". It leaves the New count and the open lists.
  STATUSES = %w[new assigned closed spam].freeze
  OPEN_STATUSES = %w[new assigned].freeze
  # How a closed inquiry ended. Approved and declined are for sponsorship requests.
  CLOSING_OUTCOMES = %w[done approved declined referred].freeze
  SPONSORSHIP_OUTCOMES = %w[approved declined].freeze
  SPONSORSHIP_SCOPES = %w[league_or_major_event individual_team].freeze
  ALLOWED_DETAILS_KEYS = %w[
    event_date
    estimated_headcount
    estimated_cases
    event_name
    sponsorship_scope
    business_type
    brand_portfolio
    territory_interest
  ].freeze
  EMAIL_REGEX = /\A[^@\s]+@[^@\s]+\.[^@\s]+\z/
  ISO_DATE_REGEX = /\A\d{4}-\d{2}-\d{2}\z/
  MAX_DETAIL_VALUE_LENGTH = 240
  # LC-19: a closed (or spam) inquiry keeps its details this long after closing, then they're
  # removed by InquiryRetentionJob. The reference, kind, island, status and dates stay.
  RETENTION_PERIOD = 24.months
  # Statuses that start the retention clock.
  FINISHED_STATUSES = %w[closed spam].freeze

  serialize :details_json, coder: JSON

  encrypts :contact_name
  encrypts :contact_email
  encrypts :contact_phone
  encrypts :organization_name
  encrypts :message
  encrypts :details_json
  encrypts :internal_notes
  encrypts :legal_hold_reason

  belongs_to :branch
  belongs_to :assigned_to_staff_user, class_name: "StaffUser", optional: true
  # Append-only (InquiryNote); the database deletes them with the inquiry.
  has_many :notes, -> { timeline }, class_name: "InquiryNote", inverse_of: :inquiry

  # A record whose details were removed (LC-19) is left as it is: nothing to tidy or re-route.
  before_validation :normalize_fields, unless: :anonymized?
  before_validation :assign_public_reference, on: :create
  before_validation :apply_code_mapped_routing, unless: :anonymized?

  validates :public_reference, presence: true, uniqueness: true, length: { maximum: 40 }
  validates :kind, presence: true, inclusion: { in: KINDS }
  validates :assigned_team, presence: true, inclusion: { in: TEAM_BY_KIND.values }
  validates :status, presence: true, inclusion: { in: STATUSES }
  validates :closing_outcome, inclusion: { in: CLOSING_OUTCOMES }, allow_nil: true
  with_options unless: :anonymized? do
    validates :contact_name, presence: true, length: { maximum: 160 }
    validates :contact_email, presence: true,
                              length: { maximum: 254 },
                              format: { with: EMAIL_REGEX, message: "must be a valid email address" }
    validates :message, presence: true, length: { minimum: 3, maximum: 4000 }
  end
  validates :contact_phone, length: { maximum: 40 }, allow_blank: true
  validates :organization_name, length: { maximum: 160 }, allow_blank: true
  validates :legal_hold_reason, length: { maximum: 500 }, allow_blank: true
  validates :internal_notes, length: { maximum: 4000 }, allow_blank: true
  validates :submitted_ip_hash,
            format: { with: /\A[0-9a-f]{64}\z/, message: "must be a valid SHA-256 hex digest" },
            allow_nil: true

  validate :validate_branch_active_on_create, on: :create
  validate :validate_bulk_event_age_attestation
  validate :validate_details_json, unless: :anonymized?
  validate :validate_sample_disallowed_in_production
  validate :validate_status_and_assignee
  validate :validate_closing_outcome
  validate :refuse_changes_once_anonymized, on: :update

  before_save :stamp_closed_at

  scope :recent_first, -> { order(created_at: :desc, id: :desc) }
  # Closed or spam for longer than the retention period, details still there, no legal hold.
  scope :due_for_retention, lambda { |at: Time.current, period: RETENTION_PERIOD|
    where(status: FINISHED_STATUSES, anonymized_at: nil, legal_hold_at: nil).where("closed_at <= ?", at - period)
  }
  scope :due_but_on_legal_hold, lambda { |at: Time.current, period: RETENTION_PERIOD|
    where(status: FINISHED_STATUSES, anonymized_at: nil).where.not(legal_hold_at: nil).where("closed_at <= ?", at - period)
  }

  def self.team_for_kind(kind)
    TEAM_BY_KIND[kind.to_s.strip.downcase]
  end

  def self.hash_ip(raw_ip)
    normalized = raw_ip.to_s.strip
    return nil if normalized.empty?

    salt = ENV["INQUIRY_IP_HASH_SALT"].presence ||
           Rails.application.config.active_record.encryption.key_derivation_salt.to_s
    OpenSSL::HMAC.hexdigest("SHA256", salt, normalized)
  end

  def kind_label
    KIND_LABELS.fetch(kind, kind.to_s.humanize)
  end

  def assigned_team_label
    TEAM_LABELS.fetch(assigned_team, assigned_team.to_s.humanize)
  end

  def details_hash
    details_json.is_a?(Hash) ? details_json : {}
  end

  def anonymized?
    anonymized_at.present?
  end

  def legal_hold?
    legal_hold_at.present?
  end

  # When its details will be removed (LC-19), or nil while it's open, held or already done.
  def details_removed_after
    return nil if closed_at.nil? || anonymized? || legal_hold?

    closed_at + InquiryRetentionJob.retention_period
  end

  # The period InquiryRetentionJob uses (INQUIRY_RETENTION_MONTHS, never under 24), in months.
  def self.retention_months
    (InquiryRetentionJob.retention_period / 1.month).round
  end

  private

  # The retention clock starts when it's closed or marked spam, and stops if it's reopened.
  def stamp_closed_at
    return unless new_record? || will_save_change_to_status?

    self.closed_at = FINISHED_STATUSES.include?(status) ? Time.current : nil
  end

  # Once its details are removed, an inquiry is a record of what happened: only its legal hold can
  # change (a hold placed later still matters for the record that's left).
  def refuse_changes_once_anonymized
    return unless anonymized_at_in_database.present?
    return if (changed - %w[legal_hold_at legal_hold_reason updated_at]).empty?

    errors.add(:base, "This inquiry's details were removed under our retention rule, so it can't be changed.")
  end

  def normalize_fields
    self.kind = kind.to_s.strip.downcase if kind.present?
    self.status = status.to_s.strip.downcase if status.present?
    self.status = "new" if status.blank?
    self.contact_name = contact_name.to_s.strip if contact_name.present?
    self.contact_email = contact_email.to_s.strip.downcase if contact_email.present?
    self.contact_phone = contact_phone.to_s.strip.presence
    self.organization_name = organization_name.to_s.strip.presence
    self.message = message.to_s.strip if message.present?
    self.internal_notes = internal_notes.to_s.strip.presence
    self.legal_hold_reason = legal_hold_reason.to_s.strip.presence
    self.closing_outcome = closing_outcome.to_s.strip.downcase.presence
    self.closing_outcome = nil unless status == "closed"
    self.attested_21_plus = ActiveModel::Type::Boolean.new.cast(attested_21_plus) == true
    self.is_individual_team_request = ActiveModel::Type::Boolean.new.cast(is_individual_team_request) == true
    self.is_sample = ActiveModel::Type::Boolean.new.cast(is_sample) == true

    if details_json.nil?
      self.details_json = {}
    elsif details_json.is_a?(Hash)
      cleaned = {}
      details_json.each do |key, value|
        str_key = key.to_s.strip
        next if str_key.empty?

        cleaned[str_key] = value.is_a?(String) ? value.strip.presence : value
      end
      if cleaned.key?("headcount")
        headcount_val = cleaned.delete("headcount")
        cleaned["estimated_headcount"] = headcount_val if cleaned["estimated_headcount"].nil? && !headcount_val.nil?
      end
      cleaned.compact!
      self.details_json = cleaned
    end
  end

  def assign_public_reference
    return if public_reference.present?

    date_part = Time.now.utc.strftime("%Y%m%d")
    5.times do
      candidate = "INQ-#{date_part}-#{SecureRandom.alphanumeric(6).upcase}"
      unless self.class.exists?(public_reference: candidate)
        self.public_reference = candidate
        return
      end
    end

    self.public_reference = "INQ-#{date_part}-#{SecureRandom.hex(4).upcase}"
  end

  def apply_code_mapped_routing
    mapped = self.class.team_for_kind(kind)
    self.assigned_team = mapped if mapped.present?

    if kind == "sponsorship"
      if details_json.is_a?(Hash)
        scope_value = details_json["sponsorship_scope"]
        if scope_value.present?
          normalized_scope = scope_value.to_s.strip.downcase
          details_json["sponsorship_scope"] = normalized_scope
          self.is_individual_team_request = (normalized_scope == "individual_team")
        elsif is_individual_team_request?
          details_json["sponsorship_scope"] = "individual_team"
        else
          details_json["sponsorship_scope"] = "league_or_major_event"
        end
      end
    else
      self.is_individual_team_request = false
    end
  end

  def validate_branch_active_on_create
    return if branch.nil?
    return if branch.active?

    errors.add(:branch, "is not currently accepting inquiries")
  end

  def validate_bulk_event_age_attestation
    return unless kind == "bulk_event"
    return if attested_21_plus?

    errors.add(:attested_21_plus, "must confirm you are 21 or older for bulk and event beverage inquiries")
  end

  def validate_details_json
    unless details_json.is_a?(Hash)
      errors.add(:details_json, "must be a JSON object")
      return
    end

    unknown_keys = details_json.keys - ALLOWED_DETAILS_KEYS
    if unknown_keys.any?
      errors.add(:details_json, "contains unsupported fields: #{unknown_keys.join(', ')}")
      return
    end

    if kind == "sponsorship"
      scope_value = details_json["sponsorship_scope"]
      unless SPONSORSHIP_SCOPES.include?(scope_value)
        errors.add(:sponsorship_scope, "must be league_or_major_event or individual_team")
      end
    end

    if kind == "bulk_event"
      if details_json["event_date"].blank?
        errors.add(:event_date, "is required for bulk and event beverage inquiries")
      end
      if details_json["estimated_headcount"].blank?
        errors.add(:estimated_headcount, "is required for bulk and event beverage inquiries")
      end
    end

    if details_json["event_date"].present?
      raw_date = details_json["event_date"].to_s
      if !ISO_DATE_REGEX.match?(raw_date)
        errors.add(:event_date, "must be formatted as YYYY-MM-DD")
      else
        begin
          Date.iso8601(raw_date)
        rescue Date::Error
          errors.add(:event_date, "must be a valid calendar date")
        end
      end
    end

    %w[estimated_headcount estimated_cases].each do |numeric_key|
      val = details_json[numeric_key]
      next if val.nil?

      int_val =
        if val.is_a?(Integer)
          val
        elsif val.is_a?(String) && /\A\d+\z/.match?(val)
          val.to_i
        end

      if int_val.nil? || int_val <= 0 || int_val > 100_000
        errors.add(numeric_key.to_sym, "must be a positive whole number between 1 and 100,000")
      else
        details_json[numeric_key] = int_val
      end
    end

    details_json.each do |key, val|
      next if val.is_a?(Integer)

      unless val.is_a?(String) && val.length <= MAX_DETAIL_VALUE_LENGTH
        errors.add(:details_json, "#{key} must be text up to #{MAX_DETAIL_VALUE_LENGTH} characters")
      end
    end
  end

  # "Assigned" means someone has it; "New" means nobody has it yet. The controller moves New to
  # Assigned when someone is assigned, so staff only see this when they pick a mismatched pair.
  def validate_status_and_assignee
    if status == "assigned" && assigned_to_staff_user_id.nil?
      errors.add(:base, "Choose who has it before marking it Assigned.")
    elsif status == "new" && assigned_to_staff_user_id.present?
      errors.add(:base, "An inquiry someone has can't be New. Remove the person first.")
    end
  end

  def validate_closing_outcome
    return unless status == "closed"

    if closing_outcome.blank?
      errors.add(:base, "Choose how it ended before closing it.")
    elsif SPONSORSHIP_OUTCOMES.include?(closing_outcome) && kind != "sponsorship"
      errors.add(:base, "Approved and Declined are only for sponsorship requests. Choose Done or Referred.")
    end
  end

  def validate_sample_disallowed_in_production
    return unless is_sample?
    return unless PlatformMode.current == "production"

    errors.add(:is_sample, "cannot be true when PLATFORM_MODE is production")
  end
end
