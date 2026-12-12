# Per-number OTP throttle and lockout, keyed by ConsumerPhone.digest (never the number itself).
# The limits and their rules live in ConsumerOtpGuard.
#
# Only use inside ConsumerAuthLock for the same phone.
class ConsumerPhoneGuard < ApplicationRecord
  include ConsumerOtpGuard

  validates :phone_digest, presence: true

  def self.for_phone!(phone_e164)
    digest = ConsumerPhone.digest(phone_e164)
    lock.find_by(phone_digest: digest) || create!(phone_digest: digest)
  end
end
