class ConsumerSession < ApplicationRecord
  belongs_to :consumer_account
  has_many :consumer_refresh_tokens, dependent: :delete_all

  MAX_LIFETIME = 90.days

  validates :public_id, :refresh_expires_at, :absolute_expires_at, presence: true

  scope :live, -> { where(revoked_at: nil) }

  def revoked?
    revoked_at.present?
  end

  def refresh_expired?(now: Time.current)
    refresh_expires_at <= now
  end

  def revoke!(reason:, at: Time.current)
    return if revoked?

    update!(revoked_at: at, revoked_reason: reason)
  end
end
