require "securerandom"

# A printed run of Rewards QR cards for one brand (spec §3 reward_qr_batches). Created only through
# RewardQrBatchCreator, which builds the one-time card PDF while the raw tokens are in memory.
class RewardQrBatch < ApplicationRecord
  # Spec Phase 2: the admin prints a 3-5 card demo sheet per batch.
  CODES_RANGE = (3..5)
  POINTS_RANGE = (1..1000)
  MAX_LIFETIME = 2.years
  LABEL_MAX_LENGTH = 120

  belongs_to :brand
  belongs_to :created_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :voided_by_staff_user, class_name: "StaffUser", optional: true
  has_many :reward_qr_codes, -> { order(:serial) }, dependent: :restrict_with_exception, inverse_of: :reward_qr_batch

  before_validation :assign_public_reference, on: :create
  before_validation { self.label = label.to_s.strip.presence }

  validates :public_reference, presence: true, uniqueness: true
  validates :label, presence: true, length: { maximum: LABEL_MAX_LENGTH }
  validates :points_value, numericality: { only_integer: true, in: POINTS_RANGE }
  validates :codes_count, numericality: { only_integer: true, in: CODES_RANGE }, on: :create
  validates :expires_at, :pdf_generated_at, presence: true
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
