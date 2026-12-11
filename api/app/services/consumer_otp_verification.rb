# Checks a submitted OTP and, on success, activates a pending account and issues a session.
#
# Lock order: ConsumerAuthLock (advisory lock on the phone, then the account row), then the phone
# guard, then the account's challenges, then the new session. Wrong codes count on
# ConsumerPhoneGuard whether or not the number has an account, so an unknown number locks exactly
# like a known one. Expiry is checked against the time read after the locks are held.
class ConsumerOtpVerification
  Verified = Data.define(:consumer_account, :tokens)

  def self.call(params:, now: nil)
    phone = ConsumerPhone.normalize(params[:phone])
    code = params[:code].is_a?(String) ? params[:code].strip : params[:code].to_s
    raise ConsumerAuthError.new(:otp_invalid) if phone.nil?

    outcome = ConsumerAuthLock.for_phone(phone, now: now) do |account, at|
      guard = ConsumerPhoneGuard.for_phone!(phone)
      guard.forget_stale_misses(now: at)
      next :otp_locked if guard.locked?(now: at)
      # Pausing deletes the account's codes; this is the backstop (slice M2).
      next :account_suspended if account&.suspended?

      # Only live (unconsumed, unexpired) codes are locked, so this never contends with retention.
      challenge = account&.consumer_otp_challenges&.where(consumed_at: nil)
                         &.where("expires_at > ?", at)&.order(id: :desc)&.lock&.first
      usable = challenge&.usable?(now: at)

      unless usable && challenge.code_matches?(code)
        challenge.update!(attempts: challenge.attempts + 1) if usable
        next guard.register_failed_attempt!(now: at) ? :otp_locked : :otp_invalid
      end

      challenge.update!(consumed_at: at, verified_at: at)
      guard.register_success!(now: at)
      if account.pending_verification?
        account.activate!(at: at)
        # Slice N2: the Join form's marketing boxes count once the number is proven the member's.
        ConsentRecorder.record_signup!(account: account, at: at)
        # Slice N3: an email given at signup gets its "Confirm your email" link now.
        EmailConfirmation.queue_automatic(account, at)
      end
      Verified.new(consumer_account: account, tokens: ConsumerTokens.issue!(account, now: at))
    end

    raise ConsumerAuthError.new(outcome) if outcome.is_a?(Symbol)

    outcome
  end
end
