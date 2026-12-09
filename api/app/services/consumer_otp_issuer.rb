# Two halves of sending a code:
#
# 1. create_challenge! runs INSIDE ConsumerAuthLock (the caller has already counted the request on
#    ConsumerPhoneGuard under the same lock, so the per-number limit cannot be raced). It supersedes
#    any earlier live code and writes the challenge.
# 2. dispatch runs AFTER the transaction commits. It enqueues ConsumerOtpDeliveryJob and returns the
#    same response shape whether or not a challenge was created, so a request never waits on delivery
#    and known and unknown numbers look alike.
class ConsumerOtpIssuer
  Pending = Data.define(:challenge_id, :code)
  Issued = Data.define(:inline_code)

  class << self
    def create_challenge!(account:, phone_e164:, purpose:, remote_ip:, now: Time.current)
      code = ConsumerOtpChallenge.generate_code

      # Only one live code per number: earlier unconsumed codes stop working.
      account.consumer_otp_challenges.where(consumed_at: nil).where("expires_at > ?", now)
             .update_all(consumed_at: now, updated_at: now)

      challenge = account.consumer_otp_challenges.create!(
        phone_e164: phone_e164,
        purpose: purpose,
        delivery_mode: ConsumerOtpDelivery.mode,
        code_hash: ConsumerOtpChallenge.digest_code(code),
        expires_at: now + ConsumerOtpChallenge::TTL,
        requested_ip_hash: Inquiry.hash_ip(remote_ip)
      )
      Pending.new(challenge_id: challenge.id, code: code)
    end

    # If the job can't be enqueued (Solid Queue reports EnqueueError by returning false; anything
    # else raises), the code is made unusable and the caller still gets the normal 202 shape, with
    # no inline code, exactly like an unknown number. The member requests a new code.
    def dispatch(pending)
      return Issued.new(inline_code: nil) if pending.nil?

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

      Issued.new(inline_code: ConsumerOtpDelivery.inline_code_allowed? ? pending.code : nil)
    end
  end
end
