# Per-number OTP throttle and lockout, keyed by ConsumerPhone.digest (never the number itself).
# A row exists for any number that requested or tried a code, whether or not it has an account, so
# known and unknown numbers get the same 202/422/429 sequence.
#
# Only use inside ConsumerAuthLock for the same phone.
class ConsumerPhoneGuard < ApplicationRecord
  SEND_WINDOW = 15.minutes
  MAX_SENDS_PER_WINDOW = 3
  MAX_FAILED_ATTEMPTS = 5
  LOCKOUT = 15.minutes
  # Misses older than this stop counting even without a lockout or a success.
  MISS_WINDOW = 15.minutes

  validates :phone_digest, presence: true

  def self.for_phone!(phone_e164)
    digest = ConsumerPhone.digest(phone_e164)
    lock.find_by(phone_digest: digest) || create!(phone_digest: digest)
  end

  def locked?(now: Time.current)
    locked_until.present? && locked_until > now
  end

  # Raises 429 when locked or over the send limit; otherwise counts this request.
  def register_otp_request!(now: Time.current)
    forget_stale_misses(now: now)
    raise ConsumerAuthError.new(:otp_locked) if locked?(now: now)

    if otp_window_started_at.nil? || otp_window_started_at <= now - SEND_WINDOW
      self.otp_window_started_at = now
      self.otp_requests_in_window = 0
    end
    raise ConsumerAuthError.new(:otp_rate_limited) if otp_requests_in_window >= MAX_SENDS_PER_WINDOW

    self.otp_requests_in_window += 1
    save!
  end

  # Counts a wrong code. Returns true when this miss locks the number.
  def register_failed_attempt!(now: Time.current)
    forget_stale_misses(now: now)
    self.failed_attempts_started_at ||= now
    self.failed_attempts += 1
    self.locked_until = now + LOCKOUT if failed_attempts >= MAX_FAILED_ATTEMPTS
    save!
    locked?(now: now)
  end

  def register_success!(now: Time.current)
    update!(failed_attempts: 0, failed_attempts_started_at: nil, locked_until: nil, last_verified_at: now)
  end

  # Only misses after the last expired lockout, after the last success, and inside MISS_WINDOW count.
  # (A success already zeroes the counter in register_success!.) An ACTIVE lockout is never cleared
  # here, even when the miss window has run out: it ends only when locked_until passes.
  def forget_stale_misses(now: Time.current)
    return if locked?(now: now)

    expired_lockout = locked_until.present?
    stale = failed_attempts_started_at.present? && failed_attempts_started_at <= now - MISS_WINDOW
    return unless expired_lockout || stale

    self.failed_attempts = 0
    self.failed_attempts_started_at = nil
    self.locked_until = nil
  end
end
