# Sends one OTP after its challenge row has committed. Runs outside every consumer-auth lock.
# Any failure makes the code unusable (ConsumerOtpChallenge.mark_delivery_failed!) so no working
# code is left behind that the member never received; the member just requests a new one.
#
# Never retried on error: ClickSend takes no idempotency key, so a retry after an ambiguous
# failure could text (or email) the same person twice. Every error is caught below, so nothing reaches
# ActiveJob's retry machinery, and discard_on is a backstop for anything raised outside #perform.
#
# The adapter is Solid Queue (same Postgres database), so jobs persist in solid_queue_jobs:
# - A restart does not drop a pending code. The job runs when a worker is back; if that is after
#   ConsumerOtpChallenge::TTL the seal has expired and the code is marked failed instead of sent.
# - A worker stopped mid-job releases it back to the queue (SolidQueueSettings shutdown timeout), so
#   a send interrupted at exactly that moment can run a second time. That is the only repeat path,
#   and for a text SmsSender's unique "otp:<challenge id>" row stops the second run from sending.
# - The arguments (challenge id + sealed code, encrypted and expiring with the challenge, never the
#   plaintext code, the number or the address) stay in solid_queue_jobs until the hourly
#   clear_solid_queue_finished_jobs task removes finished jobs older than a day.
class ConsumerOtpDeliveryJob < ApplicationJob
  queue_as :default
  # Arguments hold a sealed code; keep them out of the job log regardless.
  self.log_arguments = false
  discard_on StandardError

  SEAL_PURPOSE = "consumer-otp-delivery".freeze
  # A sandbox email skipped because Resend isn't configured is not a failure: the inline preview
  # code is the delivery channel then.
  SKIPPED_STATUS = "skipped_unconfigured".freeze

  # The code travels to the queue encrypted and expiring with the challenge, never in plaintext.
  def self.seal(code)
    encryptor.encrypt_and_sign(code, expires_in: ConsumerOtpChallenge::TTL, purpose: SEAL_PURPOSE)
  end

  def self.encryptor
    ActiveSupport::MessageEncryptor.new(
      Rails.application.key_generator.generate_key("ambros-platform/consumer-otp-delivery/v1", 32)
    )
  end

  def perform(challenge_id, sealed_code)
    code = self.class.encryptor.decrypt_and_verify(sealed_code, purpose: SEAL_PURPOSE)
    # Expired or tampered seal: the code can never be sent, so it must not stay usable.
    return ConsumerOtpChallenge.mark_delivery_failed!(challenge_id) if code.nil?

    challenge = ConsumerOtpChallenge.find_by(id: challenge_id)
    return if challenge.nil? || !challenge.usable?

    if challenge.channel == "email"
      # The address is read from the account now; one that changed since the code was asked for
      # gets nothing (the code was for the old address).
      email = challenge.consumer_account&.email
      return ConsumerOtpChallenge.mark_delivery_failed!(challenge.id) unless email && ConsumerEmail.digest(email) == challenge.email_digest

      result = ConsumerOtpDelivery.deliver_email(email: email, code: code, purpose: challenge.purpose)
      # No inline fallback for email: a skipped send is a failed one.
      failed = !(result.is_a?(Hash) && result[:delivered] == true)
    else
      result = ConsumerOtpDelivery.deliver(phone_e164: challenge.phone_e164, code: code, purpose: challenge.purpose,
                                           challenge_id: challenge.id)
      failed = result.is_a?(Hash) && result[:delivered] == false && result[:status].to_s != SKIPPED_STATUS
    end
    ConsumerOtpChallenge.mark_delivery_failed!(challenge.id) if failed
  rescue StandardError => e
    # Class name only: messages from providers can echo the number or the code.
    Rails.logger.warn("[ConsumerOtpDeliveryJob] Delivery failed: #{e.class}")
    ConsumerOtpChallenge.mark_delivery_failed!(challenge_id)
  end
end
