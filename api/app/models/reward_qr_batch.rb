require "securerandom"

# A printed run of Rewards QR cards for one brand (spec §3 reward_qr_batches). Created only through
# RewardQrBatchCreator; RewardQrPrintJob then makes its codes and its one-time card file (a PDF, or a
# CSV for a print company) while the raw tokens are in memory, and keeps the file in the private
# bucket until it is downloaded once or PRINT_FILE_LIFETIME passes (RewardQrPrintFile).
class RewardQrBatch < ApplicationRecord
  # Slice Q6: a production run (a brand's 12-pack campaign) is thousands of cards.
  CODES_RANGE = (1..5_000)
  POINTS_RANGE = (1..1000)
  MAX_LIFETIME = 2.years
  LABEL_MAX_LENGTH = 120
  NOTE_MAX_LENGTH = 500
  PRINT_FORMATS = %w[pdf csv].freeze
  PRINT_STATUSES = %w[queued ready downloaded deleted failed].freeze
  PRINT_FILE_LIFETIME = 24.hours

  belongs_to :brand
  belongs_to :created_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :voided_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :print_downloaded_by_staff_user, class_name: "StaffUser", optional: true
  has_many :reward_qr_codes, -> { order(:serial) }, dependent: :restrict_with_exception, inverse_of: :reward_qr_batch

  before_validation :assign_public_reference, on: :create
  before_validation { self.label = label.to_s.strip.presence }
  before_validation { self.note = note.to_s.strip.presence }

  validates :public_reference, presence: true, uniqueness: true
  validates :label, presence: true, length: { maximum: LABEL_MAX_LENGTH }
  validates :points_value, numericality: { only_integer: true, in: POINTS_RANGE }
  validates :codes_count, numericality: { only_integer: true, in: CODES_RANGE }, on: :create
  validates :note, length: { maximum: NOTE_MAX_LENGTH }
  validates :print_format, inclusion: { in: PRINT_FORMATS }
  validates :print_status, inclusion: { in: PRINT_STATUSES }
  validates :expires_at, presence: true
  validate :brand_is_not_tobacco
  validate :expires_in_the_future, on: :create

  scope :newest_first, -> { order(created_at: :desc, id: :desc) }

  def voided?
    voided_at.present?
  end

  def expired?(now: Time.current)
    expires_at <= now
  end

  def status(now: Time.current)
    return "void" if voided?
    return "expired" if expired?(now: now)

    "active"
  end

  # The latest last day staff may move this batch to: MAX_LIFETIME after it was made.
  def latest_expires_at
    (created_at || Time.current) + MAX_LIFETIME
  end

  private

  def assign_public_reference
    self.public_reference ||= "QRB-#{SecureRandom.alphanumeric(8).upcase}"
  end

  # Mirrors the enforce_reward_qr_batch_brand_not_tobacco trigger so the admin gets a clean 422.
  def brand_is_not_tobacco
    return if brand.nil?
    return unless brand.tobacco_listing?

    errors.add(:brand_id, "cannot be a tobacco brand (tobacco is never on Rewards)")
  end

  def expires_in_the_future
    return if expires_at.nil?

    now = Time.current
    errors.add(:expires_at, "must be in the future") if expires_at <= now
    errors.add(:expires_at, "must be within 2 years") if expires_at > now + MAX_LIFETIME
  end
end
