# Sends the optional pickup receipt after the redemption has committed, outside every lock.
#
# The address travels to the queue sealed (encrypted, expiring in a day), never in plaintext, and
# the job's arguments are kept out of the job log. Finished jobs (and their arguments) are cleared
# by the hourly clear_solid_queue_finished_jobs task after a day. Never retried: a retry after an
# ambiguous failure could email the member twice, and the confirmation code is on screen anyway.
class RewardReceiptDeliveryJob < ApplicationJob
  queue_as :default
  self.log_arguments = false
  discard_on StandardError

  SEAL_PURPOSE = "reward-receipt-delivery".freeze
  SEAL_TTL = 1.day

  def self.seal(email)
    encryptor.encrypt_and_sign(email, expires_in: SEAL_TTL, purpose: SEAL_PURPOSE)
  end

  def self.encryptor
    ActiveSupport::MessageEncryptor.new(
      Rails.application.key_generator.generate_key("ambros-platform/reward-receipt-delivery/v1", 32)
    )
  end

  def perform(redemption_id, sealed_email)
    email = self.class.encryptor.decrypt_and_verify(sealed_email, purpose: SEAL_PURPOSE)
    return if email.blank?

    redemption = RewardRedemption.includes(:reward_item, :pickup_store).find_by(id: redemption_id)
    # A pickup cancelled (or expired) before this ran gets no "your pickup is booked" email.
    return if redemption.nil? || !redemption.pickup? || !redemption.pending_pickup?

    RewardReceiptService.deliver(redemption, to: email)
  rescue StandardError => e
    # Class name only: provider messages can echo the address.
    Rails.logger.warn("[RewardReceiptDeliveryJob] Receipt failed: #{e.class}")
  end
end
