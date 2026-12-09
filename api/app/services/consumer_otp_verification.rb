# Checks a submitted OTP and, on success, activates a pending account and issues a session.
#
# Lock order: ConsumerAuthLock (advisory lock on the phone, then the account row), then the phone
# guard, then the account's challenges, then the new session. Wrong codes count on
# ConsumerPhoneGuard whether or not the number has an account, so an unknown number locks exactly
# like a known one.
class ConsumerOtpVerification
  Verified = Data.define(:consumer_account, :tokens)

  def self.call(params:, now: Time.current)
    phone = ConsumerPhone.normalize(params[:phone])
    code = params[:code].is_a?(String) ? params[:code].strip : params[:code].to_s
    raise ConsumerAuthError.new(:otp_invalid) if phone.nil?

    outcome = ConsumerAuthLock.for_phone(phone) do |account|
      guard = ConsumerPhoneGuard.for_phone!(phone)
      guard.forget_stale_misses(now: now)
      next :otp_locked if guard.locked?(now: now)

      # Only live (unconsumed, unexpired) codes are locked, so this never contends with retention.
      challenge = account&.consumer_otp_challenges&.where(consumed_at: nil)
                         &.where("expires_at > ?", now)&.order(id: :desc)&.lock&.first
      usable = challenge&.usable?(now: now)

      unless usable && challenge.code_matches?(code)
        challenge.update!(attempts: challenge.attempts + 1) if usable
        next guard.register_failed_attempt!(now: now) ? :otp_locked : :otp_invalid
      end

      challenge.update!(consumed_at: now, verified_at: now)
      guard.register_success!(now: now)
      account.activate!(at: now) if account.pending_verification?
      Verified.new(consumer_account: account, tokens: ConsumerTokens.issue!(account, now: now))
    end

    raise ConsumerAuthError.new(outcome) if outcome.is_a?(Symbol)

    outcome
  end
end
