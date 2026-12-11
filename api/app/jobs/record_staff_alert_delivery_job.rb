# Records that a staff alert email went out, when StaffAlertJob sent it but couldn't save that
# (slice N1a). Database only: it never calls the email service, so it can't send anything twice,
# and it never marks the delivery failed. If it runs out of tries the row stays "queued" (the
# Overview then shows it as waiting, which an engineer can check against the logged message id).
class RecordStaffAlertDeliveryJob < ApplicationJob
  MAX_ATTEMPTS = 10

  queue_as :default

  retry_on ActiveRecord::ActiveRecordError, wait: :polynomially_longer, attempts: MAX_ATTEMPTS do |job, error|
    delivery_id, details = job.arguments
    Rails.logger.error(
      "[RecordStaffAlertDeliveryJob] Gave up recording delivery=#{delivery_id} " \
      "message_id=#{details&.dig(:message_id)} #{error.class}"
    )
  end

  def perform(delivery_id, recipient_count:, sandboxed:, message_id:)
    delivery = NotificationDelivery.find_by(id: delivery_id)
    return if delivery.nil? || delivery.delivered?

    delivery.mark_delivered!(recipient_count: recipient_count, sandboxed: sandboxed, message_id: message_id)
  end
end
