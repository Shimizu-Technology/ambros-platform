# Two halves of sending a code:
#
# 1. create_challenge! runs INSIDE ConsumerAuthLock (the caller has already counted the request on
#    ConsumerPhoneGuard under the same lock, so the per-number limit cannot be raced). It supersedes
#    any earlier live code and writes the challenge.
# 2. dispatch runs AFTER the transaction commits. It enqueues ConsumerOtpDeliveryJob and returns the
#    same response shape whether or not a challenge was created, so a request never waits on delivery
#    and known and unknown numbers look alike.
class ConsumerOtpIssuer
  Pending = Data.define(:challenge_id, :code, :channel)
  # An email that signs in to no account because several phone accounts verified it
  # (ConsumerEmailSignIn): no code, but the address is told to use the phone.
  AmbiguousEmail = Data.define(:account_id, :email_digest)
  Issued = Data.define(:inline_code)

  class << self
    # contact: a ConsumerOtpContact (phone or email).
    def create_challenge!(account:, contact:, purpose:, remote_ip:, now: Time.current, import_signup: nil)
      code = ConsumerOtpChallenge.generate_code

      # Only one live code per account: earlier unconsumed codes stop working, on either channel.
      account.consumer_otp_challenges.where(consumed_at: nil).where("expires_at > ?", now)
             .update_all(consumed_at: now, updated_at: now)

      challenge = account.consumer_otp_challenges.create!(
        **contact.challenge_attributes,
        purpose: purpose,
        import_signup: import_signup,
        code_hash: ConsumerOtpChallenge.digest_code(code),
        expires_at: now + ConsumerOtpChallenge::TTL,
        requested_ip_hash: Inquiry.hash_ip(remote_ip)
      )
      Pending.new(challenge_id: challenge.id, code: code, channel: contact.channel)
    end

    # If the job can't be enqueued (Solid Queue reports EnqueueError by returning false; anything
    # else raises), the code is made unusable and the caller still gets the normal 202 shape, with
    # no inline code, exactly like an unknown number. The member requests a new code.
    # Called inside the lock for an ambiguous address. `resolution`: ConsumerEmailSignIn::Resolution.
    def ambiguous_email(resolution, email)
      AmbiguousEmail.new(account_id: resolution.ambiguous_account_ids.first, email_digest: ConsumerEmail.digest(email))
    end

    def dispatch(pending)
      return Issued.new(inline_code: nil) if pending.nil?
      return notify_ambiguous(pending) if pending.is_a?(AmbiguousEmail)

      # Error class only in logs: adapter messages could echo job arguments.
      failure_class = nil
      enqueued =
        begin
          ConsumerOtpDeliveryJob.perform_later(pending.challenge_id, ConsumerOtpDeliveryJob.seal(pending.code)) do |job|
            failure_class = job.enqueue_error&.class&.name
          end
        rescue StandardError => e
          failure_class = e.class.name
          false
        end

      unless enqueued
        # perform_later returns false when the adapter reported an EnqueueError.
        Rails.logger.warn("[ConsumerOtpIssuer] Delivery enqueue failed: #{failure_class || 'not enqueued'}")
        ConsumerOtpChallenge.mark_delivery_failed!(pending.challenge_id)
        return Issued.new(inline_code: nil)
      end

      # An email code is only ever in the email.
      inline = pending.channel == "phone" && ConsumerOtpDelivery.inline_code_allowed?
      Issued.new(inline_code: inline ? pending.code : nil)
    end

    # Same answer as a sent code. A notice that can't be queued is only logged: nothing to undo.
    def notify_ambiguous(pending)
      ConsumerEmailNoticeJob.perform_later(pending.account_id, pending.email_digest)
      Issued.new(inline_code: nil)
    rescue StandardError => e
      Rails.logger.warn("[ConsumerOtpIssuer] Email notice enqueue failed: #{e.class}")
      Issued.new(inline_code: nil)
    end
  end
end
