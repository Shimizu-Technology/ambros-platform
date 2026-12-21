# One text we tried to send: a sign-in code (purpose "otp") or a reply to a texted HELP, STOP or
# START ("keyword_reply"). SmsSender writes it before calling the provider and updates it after.
#
# Holds no number, code or message body: the number's keyed digest (ConsumerPhone.digest) and last
# four digits, the provider's message id, a status and a short error code.
#
#   sending  claimed, provider call in progress (or interrupted: never retried, see SmsSender)
#   sent     the provider accepted it (delivery receipts are a follow-up; see the SMS runbook)
#   failed   the provider refused it, or the call failed or timed out
#
# idempotency_key is unique: "otp:<challenge id>" or "reply:<inbound message id>". A second attempt
# with the same key finds the row and sends nothing.
class SmsDelivery < ApplicationRecord
  PURPOSES = %w[otp keyword_reply].freeze
  STATUSES = %w[sending sent failed].freeze
  # Kept this long for support questions ("did my code go out?"), then ConsumerAuthRetentionJob
  # removes it. The daily cap only looks back one day.
  RETENTION = 90.days

  validates :purpose, inclusion: { in: PURPOSES }
  validates :status, inclusion: { in: STATUSES }
  validates :idempotency_key, :provider, :phone_digest, :phone_last_four, presence: true

  scope :in_last_day, ->(now = Time.current) { where(created_at: (now - 1.day)..) }
end
