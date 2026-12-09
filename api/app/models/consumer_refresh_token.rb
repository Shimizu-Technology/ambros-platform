# One row per refresh token a session has ever been issued (digest only). The row with
# superseded_at IS NULL is current; any other generation presented again means the token leaked.
class ConsumerRefreshToken < ApplicationRecord
  belongs_to :consumer_session

  validates :token_digest, :generation, presence: true

  scope :current, -> { where(superseded_at: nil) }

  def current?
    superseded_at.nil?
  end
end
