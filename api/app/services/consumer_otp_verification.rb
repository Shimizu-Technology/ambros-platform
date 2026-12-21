# Checks a submitted OTP, for a phone or an email (ConsumerOtpContact), and on success activates a
# pending account and issues a session.
#
# Lock order: ConsumerAuthLock (advisory lock on the phone or address, then the account row), then
# the contact's guard, then the account's challenges, then the new session. Wrong codes count on the
# guard whether or not the contact reaches an account, so an unknown contact locks exactly like a
# known one. Expiry is checked against the time read after the locks are held. A code only works
# for the channel and address it was sent to (ConsumerOtpChallenge.for_contact), and an address
# that signs in to no account (ConsumerEmailSignIn, including an ambiguous one) only counts misses.
class ConsumerOtpVerification
  Verified = Data.define(:consumer_account, :tokens)

  def self.call(params:, now: nil)
    contact = ConsumerOtpContact.parse(params)
    code = params[:code].is_a?(String) ? params[:code].strip : params[:code].to_s
    raise ConsumerAuthError.new(:otp_invalid) if contact.nil?

    outcome = contact.lock(now: now) do |account, at|
      guard = contact.guard!
      guard.forget_stale_misses(now: at)
      next :otp_locked if guard.locked?(now: at)

      # Only live (unconsumed, unexpired) codes are locked, so this never contends with retention.
      challenge = account&.consumer_otp_challenges&.for_contact(contact)&.where(consumed_at: nil)
                         &.where("expires_at > ?", at)&.order(id: :desc)&.lock&.first
      usable = challenge&.usable?(now: at)

      # A signup is finished only by the code its own Join submission asked for. Any other code on a
      # pending account counts as wrong: activating with it would keep whatever someone else typed
      # into Join (the email, which could then sign in, the statements, the boxes). /otp no longer
      # issues one; this is the backstop (Neon r3 B-1).
      usable &&= !(account.pending_verification? && challenge.purpose != "signup")

      unless usable && challenge.code_matches?(code)
        challenge.update!(attempts: challenge.attempts + 1) if usable
        next guard.register_failed_attempt!(now: at) ? :otp_locked : :otp_invalid
      end

      choices = JSON.parse(challenge.import_signup) if challenge.import_signup
      challenge.update!(consumed_at: at, verified_at: at, import_signup: nil)
      guard.register_success!(now: at)
      # Pausing deletes the account's codes, so this is a backstop for a code issued just before.
      # Only a correct code may learn the account is paused (no enumeration).
      next :account_suspended if account.suspended?

      if account.pending_verification?
        if choices
          ConsentRecorder.record_imported_signup!(account: account, choices: choices, at: at)
          account.assign_attributes(age_verified_at: at, exclusion_attested_at: at, residency_attested_at: at)
        end
        account.activate!(at: at, channel: contact.channel)
        ConsentRecorder.record_signup!(account: account, at: at) unless choices
        # Slice N3: an email given at a phone signup gets its "Confirm your email" link now.
        EmailConfirmation.queue_automatic(account, at)
      end
      Verified.new(consumer_account: account, tokens: ConsumerTokens.issue!(account, now: at))
    end

    raise ConsumerAuthError.new(outcome) if outcome.is_a?(Symbol)

    outcome
  rescue ActiveRecord::RecordNotUnique
    # The per-address lock serializes email-only signups, so this should not happen; if it does,
    # a clean retryable 409.
    raise ConsumerAuthError.new(:signup_conflict)
  end
end
