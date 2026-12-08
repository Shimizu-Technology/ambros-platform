require "openssl"
require "securerandom"

class PendingUpload < ApplicationRecord
  STATUSES = %w[pending consumed expired rejected].freeze
  DEFAULT_TTL = 15.minutes
  SHA256_HEX_REGEX = /\A[0-9a-f]{64}\z/

  encrypts :original_filename

  belongs_to :job_posting
  belongs_to :consumed_by_job_application, class_name: "JobApplication", optional: true

  validates :token_digest, presence: true, uniqueness: true, format: { with: SHA256_HEX_REGEX }
  validates :incoming_object_key, presence: true, uniqueness: true, format: { with: /\Aincoming\/[a-zA-Z0-9._-]+\z/ }
  validates :original_filename, presence: true, length: { maximum: 255 }
  validates :declared_content_type, presence: true, inclusion: { in: ApplicantDocumentVerifier::ALLOWED_CONTENT_TYPES }
  validates :declared_byte_size, presence: true,
                                 numericality: {
                                   only_integer: true,
                                   greater_than_or_equal_to: PrivateDocumentStorage::MIN_BYTE_SIZE,
                                   less_than_or_equal_to: PrivateDocumentStorage::MAX_BYTE_SIZE
                                 }
  validates :status, presence: true, inclusion: { in: STATUSES }
  validates :expires_at, presence: true
  validates :submitted_ip_hash, format: { with: SHA256_HEX_REGEX }, allow_nil: true

  scope :pending_status, -> { where(status: "pending") }
  scope :expired_unconsumed, ->(at: Time.current) { pending_status.where("expires_at <= ?", at) }

  def self.generate_raw_token
    SecureRandom.urlsafe_base64(32)
  end

  def self.digest_token(raw_token)
    cleaned = raw_token.to_s.strip
    return "" if cleaned.empty?

    OpenSSL::HMAC.hexdigest("SHA256", Rails.application.secret_key_base.to_s, cleaned)
  end

  def self.find_by_raw_token(raw_token)
    digest = digest_token(raw_token)
    return nil if digest.empty?

    find_by(token_digest: digest)
  end

  def expired?(at: Time.current)
    expires_at <= at
  end
end
