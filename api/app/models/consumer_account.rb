require "securerandom"

# Lane 2 identity: a Current Guam 21+ Rewards member. Never linked to staff_users or Clerk.
#
# No date of birth, birth year or age is stored. ConsumerSignup checks the submitted date in memory
# (ConsumerAgePolicy) and records only age_verified_at and age_verification_method.
class ConsumerAccount < ApplicationRecord
  STATUSES = %w[pending_verification active suspended closed].freeze
  SUSPENDED_REASON_MAX = 300
  AGE_VERIFICATION_METHODS = %w[self_attested_dob].freeze
  EMAIL_FORMAT = /\A[^@\s]+@[^@\s]+\.[^@\s]+\z/

  encrypts :phone_e164, deterministic: true
  encrypts :email

  has_many :consumer_otp_challenges, dependent: :delete_all
  has_many :consumer_sessions, dependent: :delete_all
  # Kept on closure (the account row stays, anonymized); the FK restricts deleting the account.
  has_many :reward_ledger_entries, dependent: :restrict_with_exception
  has_many :reward_redemptions, dependent: :restrict_with_exception
  belongs_to :suspended_by_staff_user, class_name: "StaffUser", optional: true

  before_validation :assign_public_reference, on: :create

  validates :public_reference, presence: true, uniqueness: true
  validates :status, inclusion: { in: STATUSES }
  validates :age_verification_method, inclusion: { in: AGE_VERIFICATION_METHODS }
  validates :age_verified_at, :exclusion_attested_at, :residency_attested_at, presence: true
  validates :phone_e164, presence: true, uniqueness: true, unless: :closed?
  validates :phone_e164, format: { with: ConsumerPhone::E164_FORMAT }, allow_nil: true
  validates :email, length: { maximum: 254 }, format: { with: EMAIL_FORMAT }, allow_nil: true
  validates :sms_consent_at, presence: true, if: :sms_marketing_opt_in?
  validates :email_consent_at, presence: true, if: :email_marketing_opt_in?
  validate :active_requires_age_verification

  scope :open_accounts, -> { where.not(status: "closed") }

  def active?
    status == "active"
  end

  def pending_verification?
    status == "pending_verification"
  end

  def closed?
    status == "closed"
  end

  # Paused by staff (slice M2): keeps its phone and points, but can't sign in, claim or redeem.
  def suspended?
    status == "suspended"
  end

  def age_verified?
    age_verified_at.present? && !closed?
  end

  # "CGR-•••••3XQ": enough for staff to tell members apart, never the phone or email.
  def self.mask_reference(reference)
    reference = reference.to_s
    return "•••" if reference.length < 4

    "#{reference[0, 4]}•••••#{reference[-3..]}"
  end

  def masked_reference
    self.class.mask_reference(public_reference)
  end

  def masked_phone
    ConsumerPhone.masked(phone_e164)
  end

  def activate!(at: Time.current)
    update!(status: "active", phone_verified_at: phone_verified_at || at)
  end

  # Strips every PII column. Called only by ConsumerAccountClosure, inside ConsumerAuthLock, after it
  # has opted the phone and email out (consent_events keep that, keyed by HMAC).
  def anonymize!(at: Time.current)
    update!(
      status: "closed",
      phone_e164: nil,
      email: nil,
      sms_marketing_opt_in: false,
      sms_consent_at: nil,
      sms_consent_version: nil,
      email_marketing_opt_in: false,
      email_consent_at: nil,
      email_consent_version: nil,
      email_verified_at: nil,
      closed_at: at,
      anonymized_at: at,
      suspended_at: nil,
      suspended_reason: nil,
      suspended_by_staff_user_id: nil,
      reopened_at: nil
    )
  end

  private

  def assign_public_reference
    return if public_reference.present?

    self.public_reference = "CGR-#{SecureRandom.alphanumeric(10).upcase}"
  end

  # Backstop: an account can only become (or stay) active with a recorded age verification.
  def active_requires_age_verification
    return unless active?
    return if age_verified_at.present? && AGE_VERIFICATION_METHODS.include?(age_verification_method)

    errors.add(:age_verified_at, "must be recorded before an account is active")
  end
end
