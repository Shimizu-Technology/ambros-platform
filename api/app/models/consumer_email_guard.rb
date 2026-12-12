# Per-address OTP throttle and lockout for email sign-in, keyed by ConsumerEmail.digest (never the
# address itself). The same limits as a phone (ConsumerOtpGuard), plus a daily cap: an email code
# costs a send, and a stranger could type someone else's address.
#
# Only use inside ConsumerAuthLock for the same address.
class ConsumerEmailGuard < ApplicationRecord
  include ConsumerOtpGuard

  DAILY_SEND_LIMIT = 10

  validates :email_digest, presence: true

  def self.for_email!(email)
    digest = ConsumerEmail.digest(email)
    lock.find_by(email_digest: digest) || create!(email_digest: digest)
  end
end
