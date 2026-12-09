# Sends one OTP after its challenge row has committed. Runs outside every consumer-auth lock.
# Any failure makes the code unusable (ConsumerOtpChallenge.mark_delivery_failed!) so no working
# code is left behind that the member never received; the member just requests a new one.
#
# Never retried: SMS providers have no idempotency key here, so a retry after an ambiguous failure
# could text the same person twice. Every error is caught below, so nothing reaches ActiveJob's
# retry machinery, and discard_on is a backstop for anything raised outside #perform's body.
#
# The production adapter is the in-memory :async adapter, so a restart drops pending jobs. That
# code is then never sent and simply expires after ConsumerOtpChallenge::TTL.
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

    result = ConsumerOtpDelivery.deliver(phone_e164: challenge.phone_e164, code: code, purpose: challenge.purpose)
    failed = result.is_a?(Hash) && result[:delivered] == false && result[:status].to_s != SKIPPED_STATUS
    ConsumerOtpChallenge.mark_delivery_failed!(challenge.id) if failed
  rescue StandardError => e
    # Class name only: messages from providers can echo the number or the code.
    Rails.logger.warn("[ConsumerOtpDeliveryJob] Delivery failed: #{e.class}")
    ConsumerOtpChallenge.mark_delivery_failed!(challenge_id)
  end
end
