# The send throttle and wrong-code lockout shared by ConsumerPhoneGuard (per number) and
# ConsumerEmailGuard (per address). A row exists for any contact that requested or tried a code,
# whether or not it has an account, so known and unknown contacts get the same 202/422/429 sequence.
#
# Both limits are true sliding windows: accepted requests and counted misses are kept as timestamps,
# and only entries older than the window drop out, so no fixed-window boundary lets a burst through.
# A model may also set DAILY_SEND_LIMIT: no more than that many accepted requests in any 24 hours.
#
# Only use inside ConsumerAuthLock for the same contact.
module ConsumerOtpGuard
  extend ActiveSupport::Concern

  SEND_WINDOW = 15.minutes
  MAX_SENDS_PER_WINDOW = 3
  MAX_FAILED_ATTEMPTS = 5
  LOCKOUT = 15.minutes
  # Misses older than this stop counting even without a lockout or a success.
  MISS_WINDOW = 15.minutes

  def locked?(now: Time.current)
    locked_until.present? && locked_until > now
  end

  def failed_attempts
    failed_attempt_times.size
  end

  # Raises 429 when locked, when MAX_SENDS_PER_WINDOW requests were accepted in the last
  # SEND_WINDOW, or when the daily limit is reached; otherwise records this request.
  def register_otp_request!(now: Time.current)
    forget_stale_misses(now: now)
    raise ConsumerAuthError.new(:otp_locked) if locked?(now: now)

    daily_limit = self.class.daily_send_limit
    kept = otp_request_times.select { |at| at > now - (daily_limit ? 1.day : SEND_WINDOW) }
    raise ConsumerAuthError.new(:otp_rate_limited) if kept.count { |at| at > now - SEND_WINDOW } >= MAX_SENDS_PER_WINDOW
    raise ConsumerAuthError.new(:otp_rate_limited) if daily_limit && kept.size >= daily_limit

    self.otp_request_times = (kept + [ now ]).last(daily_limit || MAX_SENDS_PER_WINDOW)
    save!
  end

  # Counts a wrong code. Returns true when this miss locks the contact.
  def register_failed_attempt!(now: Time.current)
    forget_stale_misses(now: now)
    self.failed_attempt_times = (failed_attempt_times + [ now ]).last(MAX_FAILED_ATTEMPTS)
    self.locked_until = now + LOCKOUT if failed_attempt_times.size >= MAX_FAILED_ATTEMPTS
    save!
    locked?(now: now)
  end

  def register_success!(now: Time.current)
    update!(failed_attempt_times: [], locked_until: nil, last_verified_at: now)
  end

  # Only misses after the last expired lockout, after the last success (register_success! clears
  # them), and inside MISS_WINDOW count; older misses drop out one by one. An ACTIVE lockout is
  # never cleared here: it ends only when locked_until passes.
  def forget_stale_misses(now: Time.current)
    return if locked?(now: now)

    if locked_until.present?
      self.failed_attempt_times = []
      self.locked_until = nil
    else
      self.failed_attempt_times = failed_attempt_times.select { |at| at > now - MISS_WINDOW }
    end
  end

  class_methods do
    def daily_send_limit
      const_defined?(:DAILY_SEND_LIMIT, false) ? const_get(:DAILY_SEND_LIMIT) : nil
    end
  end
end
