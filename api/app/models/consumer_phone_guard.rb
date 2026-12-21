# Per-number OTP throttle and lockout, keyed by ConsumerPhone.digest (never the number itself).
# The limits and their rules live in ConsumerOtpGuard.
#
# When codes are really texted (OTP_DELIVERY_MODE=sms) a number also has a daily cap, the same as
# an email address: each code costs a text, and a stranger could type someone else's number. In
# sandbox mode (preview, dev, test) codes go to the sandbox inbox and only the window limit applies.
#
# Only use inside ConsumerAuthLock for the same phone.
class ConsumerPhoneGuard < ApplicationRecord
  include ConsumerOtpGuard

  SMS_DAILY_SEND_LIMIT = 10

  validates :phone_digest, presence: true

  def self.daily_send_limit
    ConsumerOtpDelivery.mode == "sms" ? SMS_DAILY_SEND_LIMIT : nil
  end

  def self.for_phone!(phone_e164)
    digest = ConsumerPhone.digest(phone_e164)
    lock.find_by(phone_digest: digest) || create!(phone_digest: digest)
  end
end
