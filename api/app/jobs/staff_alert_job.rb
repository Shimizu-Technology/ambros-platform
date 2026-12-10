# Sends one staff alert email (new inquiry, new application) for a notification_deliveries row,
# outside the customer's request (slice N1a).
#
# The email service being busy or unreachable is retried with growing waits, MAX_ATTEMPTS tries in
# all; after the last one the row is marked failed and the Owner's Overview counts it. Anything
# that won't fix itself (nobody set up to get it, a refused address) fails at once. A staff alert
# sent twice after an ambiguous network error is acceptable; a missed one is not.
#
# The job's only argument is the delivery id: no addresses or customer details in the queue.
class StaffAlertJob < ApplicationJob
  class RetryableFailure < StandardError; end

  MAX_ATTEMPTS = 5

  queue_as :default

  retry_on RetryableFailure, wait: :polynomially_longer, attempts: MAX_ATTEMPTS do |job, _error|
    delivery = NotificationDelivery.find_by(id: job.arguments.first)
    delivery&.mark_failed!(delivery.error_code.presence || "provider_unavailable", delivery.last_error)
  end

  def perform(delivery_id)
    delivery = NotificationDelivery.find_by(id: delivery_id)
    return if delivery.nil? || delivery.status != "queued"

    record = delivery.subject_record
    return delivery.mark_failed!("record_gone") if record.nil?

    delivery.mark_attempt!
    result = send_alert(delivery, record)

    if result.delivered?
      record_delivered(delivery, result)
    elsif result.transient
      delivery.note_retry!(result.error_code, result.detail)
      raise RetryableFailure, result.error_code
    else
      delivery.mark_failed!(result.error_code, result.detail)
      Rails.logger.warn("[StaffAlertJob] #{delivery.alert_kind} #{delivery.reference} not sent: #{result.error_code}")
    end
  end

  private

  # The email is already out. If saving that fails, log it and stop: raising here would send it
  # again on a retry (Resend's idempotency key covers a day, but there is no reason to lean on it).
  def record_delivered(delivery, result)
    delivery.mark_delivered!(recipient_count: result.recipient_count, sandboxed: result.sandboxed,
                             message_id: result.message_id)
  rescue StandardError => e
    Rails.logger.error("[StaffAlertJob] #{delivery.reference} sent but not recorded: #{e.class}")
  end

  # A bug or an outage we didn't foresee: record the class name (never the message, which can echo
  # an address) and try again like any other passing failure.
  def send_alert(delivery, record)
    StaffAlertEmail.deliver(delivery.alert_kind, record, idempotency_key: "staff-alert-#{delivery.id}")
  rescue StandardError => e
    StaffAlertEmail::Result.new(status: "failed", error_code: "unexpected", detail: e.class.name, transient: true,
                                recipient_count: 0, sandboxed: false, message_id: nil)
  end
end
