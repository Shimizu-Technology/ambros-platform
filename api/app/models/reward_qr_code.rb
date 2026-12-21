# One printed QR card. Stores only the HMAC of its token (see RewardQrToken); the
# protect_reward_qr_code_claims trigger keeps a claim from being undone or reassigned.
class RewardQrCode < ApplicationRecord
  belongs_to :reward_qr_batch, inverse_of: :reward_qr_codes
  belongs_to :claimed_by_consumer, class_name: "ConsumerAccount", optional: true

  validates :serial, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
  validates :code_hmac_hash, presence: true, format: { with: /\A[0-9a-f]{64}\z/ }

  # nil for anything that can't be a token, or a token that was never issued.
  def self.find_by_token(raw)
    token = RewardQrToken.normalize(raw)
    token && find_by(code_hmac_hash: RewardQrToken.lookup_digests(token))
  end

  def claimed?
    claimed_at.present?
  end

  def voided?
    voided_at.present?
  end
end
