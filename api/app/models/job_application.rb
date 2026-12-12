require "openssl"
require "securerandom"

class JobApplication < ApplicationRecord
  STATUSES = %w[new reviewing interview closed].freeze
  # How it came in (slice C5): the apply page, or a paper form HR typed in or scanned.
  SOURCES = %w[online paper].freeze
  # SiteSetting.next_applicant_notice_version's shape: the Guam month, then a count.
  NOTICE_VERSION_FORMAT = /\A\d{4}-\d{2}-v\d+\z/
  DEFAULT_RETENTION_PERIOD = 12.months
  # How a closed application ended (LC-16). Each is a hiring decision: the keep-until date becomes
  # at least 12 months after it.
  CLOSED_REASONS = %w[hired not_selected withdrew].freeze
  SHA256_HEX_REGEX = /\A[0-9a-f]{64}\z/
  # A whole reference as generate_public_reference makes it: APP-20261209-AB12CD (6 letters or
  # digits), or the rare 8-character hex fallback. Any case, so a pasted lowercase one matches.
  REFERENCE_FORMAT = /\Aapp-\d{8}-[a-z0-9]{6,8}\z/i

  serialize :answers_json, coder: JSON

  encrypts :applicant_full_name
  encrypts :applicant_email
  encrypts :applicant_phone
  encrypts :applicant_address
  encrypts :answers_json
  encrypts :internal_notes
  encrypts :legal_hold_reason

  belongs_to :job_posting
  belongs_to :branch
  belongs_to :reviewed_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :entered_by_staff_user, class_name: "StaffUser", optional: true
  has_many :job_application_documents, dependent: :destroy
  has_many :pending_uploads, foreign_key: :consumed_by_job_application_id, dependent: :delete_all, inverse_of: :consumed_by_job_application

  before_validation :assign_creation_defaults, on: :create
  before_validation :normalize_fields
  before_save :record_hiring_decision
  after_save :extend_own_retention
  after_save :extend_siblings_after_hire

  validates :public_reference, presence: true, uniqueness: true
  validates :applicant_full_name, presence: true, length: { maximum: 160 }
  validates :applicant_email, presence: true, format: { with: URI::MailTo::EMAIL_REGEXP }, length: { maximum: 200 }
  validates :applicant_phone, presence: true, length: { maximum: 40 }
  validates :applicant_address, length: { maximum: 300 }, allow_blank: true
  validates :consent_attested, inclusion: { in: [ true ], message: "must be accepted to submit your application" }
  validates :consent_attested_at, presence: true
  validates :privacy_notice_version, presence: true, length: { maximum: 64 }
  validates :status, presence: true, inclusion: { in: STATUSES }
  validates :source, inclusion: { in: SOURCES }
  # HR types the version printed on the paper form, so it must look like one we issue.
  validates :privacy_notice_version, format: { with: NOTICE_VERSION_FORMAT, message: "must look like 2026-12-v1" }, if: :paper?
  validates :retain_until, presence: true
  validates :submitted_ip_hash, format: { with: SHA256_HEX_REGEX }, allow_nil: true
  validates :closed_reason, inclusion: { in: CLOSED_REASONS }, allow_nil: true

  validate :validate_branch_matches_posting
  validate :validate_answers_snapshot

  scope :expired_for_purge, ->(at: Time.current) { where("retain_until <= ?", at).where(legal_hold_at: nil) }
  scope :expired_on_legal_hold, ->(at: Time.current) { where("retain_until <= ?", at).where.not(legal_hold_at: nil) }
  scope :recent_first, -> { order(created_at: :desc, id: :desc) }

  def self.generate_public_reference(now: Time.current)
    date_part = now.utc.strftime("%Y%m%d")
    10.times do
      candidate = "APP-#{date_part}-#{SecureRandom.alphanumeric(6).upcase}"
      return candidate unless exists?(public_reference: candidate)
    end
    "APP-#{date_part}-#{SecureRandom.hex(4).upcase}"
  end

  def self.hash_ip(raw_ip, env: ENV)
    cleaned = raw_ip.to_s.strip
    return nil if cleaned.empty?

    salt = env["APPLICANT_IP_HASH_SALT"].to_s.strip.presence ||
           Rails.application.secret_key_base.to_s
    OpenSSL::HMAC.hexdigest("SHA256", salt, cleaned)
  end

  # LC-16: a personnel action about a job (it closed, or someone was hired for it) is one about
  # every applicant to it (29 CFR 1602.14, "all other candidates for the same position"), so each
  # application to it is kept at least 12 months from `at`. Never shortens a date.
  def self.extend_retention_for_posting!(job_posting_id, at: Time.current)
    keep_until = at + DEFAULT_RETENTION_PERIOD
    where(job_posting_id: job_posting_id)
      .where("retain_until < ?", keep_until)
      .update_all([ "retain_until = GREATEST(retain_until, ?), updated_at = ?", keep_until, Time.current ])
  end

  def paper?
    source == "paper"
  end

  def legal_hold?
    legal_hold_at.present?
  end

  private

  # Closing an application, or changing how it ended, is a hiring decision (LC-16): it's dated now
  # and the application is kept at least 12 months from it. Reopening one keeps its dates; closing it
  # again is a new decision. A hire is a decision about everyone who applied for that job.
  def record_hiring_decision
    self.closed_reason = nil unless status == "closed"
    return unless status == "closed"
    return unless new_record? || will_save_change_to_status? || will_save_change_to_closed_reason?

    now = Time.current
    self.decided_at = now
    if new_record?
      self.retain_until = [ retain_until, now + DEFAULT_RETENTION_PERIOD ].compact.max
    else
      # Moved in SQL after the save (extend_own_retention), so a later date that a job closing or
      # another hire wrote meanwhile is never overwritten by the date this copy loaded.
      @extend_retention_to = now + DEFAULT_RETENTION_PERIOD
    end
    @hired_for_posting = closed_reason == "hired"
  end

  def extend_own_retention
    keep_until = @extend_retention_to
    return if keep_until.nil?

    @extend_retention_to = nil
    self.class.where(id: id).update_all([ "retain_until = GREATEST(retain_until, ?)", keep_until ])
    self[:retain_until] = self.class.where(id: id).pick(:retain_until)
    clear_attribute_changes([ :retain_until ])
  end

  def extend_siblings_after_hire
    return unless @hired_for_posting

    @hired_for_posting = false
    self.class.extend_retention_for_posting!(job_posting_id, at: decided_at)
  end

  def assign_creation_defaults
    self.branch_id ||= job_posting&.branch_id
    self.public_reference ||= self.class.generate_public_reference
    self.retain_until ||= DEFAULT_RETENTION_PERIOD.from_now
    # The applicant notice's version on the server right now (SiteSetting bumps it on each edit).
    self.privacy_notice_version = privacy_notice_version.presence || SiteSetting.current.applicant_notice_version
    if consent_attested == true && consent_attested_at.nil?
      self.consent_attested_at = Time.current
    end
    self.answers_json = [] if answers_json.nil?
  end

  def normalize_fields
    self.applicant_full_name = applicant_full_name.to_s.strip if applicant_full_name.present?
    self.applicant_email = applicant_email.to_s.strip.downcase if applicant_email.present?
    self.applicant_phone = applicant_phone.to_s.strip if applicant_phone.present?
    self.applicant_address = applicant_address.to_s.strip.presence
    self.status = status.to_s.strip.downcase if status.present?
    self.closed_reason = closed_reason.to_s.strip.downcase.presence
    self.legal_hold_reason = legal_hold_reason.to_s.strip.presence
    self.internal_notes = internal_notes.to_s.strip.presence
  end

  def validate_branch_matches_posting
    return if job_posting.nil? || branch_id.nil?
    return if branch_id == job_posting.branch_id

    errors.add(:branch_id, "must match the job posting branch")
  end

  def validate_answers_snapshot
    unless answers_json.is_a?(Array)
      errors.add(:answers_json, "must be an array of snapshotted answers")
      return
    end

    answers_json.each_with_index do |entry, index|
      unless entry.is_a?(Hash) && entry["key"].present? && entry["label"].present? && entry["field_type"].present?
        errors.add(:answers_json, "entry ##{index + 1} must snapshot key, label, and field_type")
      end
    end
  end
end
