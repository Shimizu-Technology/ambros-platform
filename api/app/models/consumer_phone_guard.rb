# Per-number OTP throttle and lockout, keyed by ConsumerPhone.digest (never the number itself).
# The limits and their rules live in ConsumerOtpGuard.
#
# When codes are really texted (OTP_DELIVERY_MODE=sms) a number also has a daily cap, like an email
# address: each code costs a text, and a stranger could type someone else's number. It is
# OTP_PHONE_DAILY_SEND_LIMIT (default 10, at most MAX_DAILY_SEND_LIMIT, the most request times the
# table keeps; a value that isn't a positive integer means the default). In sandbox mode (preview,
# dev, test) codes go to the sandbox inbox at no cost and only the 15-minute window applies.
#
# Only use inside ConsumerAuthLock for the same phone.
class ConsumerPhoneGuard < ApplicationRecord
  include ConsumerOtpGuard

  SMS_DAILY_SEND_LIMIT = 10
  MAX_DAILY_SEND_LIMIT = 50

  validates :phone_digest, presence: true

  def self.daily_send_limit(env: ENV)
    return nil unless ConsumerOtpDelivery.mode(env: env) == "sms"

    value = Integer(env["OTP_PHONE_DAILY_SEND_LIMIT"].to_s.strip, 10, exception: false)
    value&.positive? ? [ value, MAX_DAILY_SEND_LIMIT ].min : SMS_DAILY_SEND_LIMIT
  end

  def self.for_phone!(phone_e164)
    digest = ConsumerPhone.digest(phone_e164)
    lock.find_by(phone_digest: digest) || create!(phone_digest: digest)
  end
end
