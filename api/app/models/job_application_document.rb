class JobApplicationDocument < ApplicationRecord
  SHA256_HEX_REGEX = /\A[0-9a-f]{64}\z/

  encrypts :original_filename

  belongs_to :job_application
  belongs_to :branch

  validates :storage_key, presence: true, uniqueness: true, format: { with: /\Aresumes\/\d+\/[a-zA-Z0-9._-]+\z/ }
  validates :original_filename, presence: true, length: { maximum: 255 }
  validates :content_type, presence: true, inclusion: { in: ApplicantDocumentVerifier::ALLOWED_CONTENT_TYPES }
  validates :byte_size, presence: true,
                        numericality: {
                          only_integer: true,
                          greater_than_or_equal_to: PrivateDocumentStorage::MIN_BYTE_SIZE,
                          less_than_or_equal_to: PrivateDocumentStorage::MAX_BYTE_SIZE
                        }
  validates :sha256_checksum, presence: true, format: { with: SHA256_HEX_REGEX }
  validates :verified_magic_bytes_at, presence: true

  validate :validate_branch_matches_application

  def sanitized_filename
    PrivateDocumentStorage.sanitize_filename(original_filename)
  end

  private

  def validate_branch_matches_application
    return if job_application.nil? || branch_id.nil?
    return if branch_id == job_application.branch_id

    errors.add(:branch_id, "must match the job application branch")
  end
end
