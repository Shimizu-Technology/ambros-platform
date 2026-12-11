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

    if delivery.alert_kind == "inquiry_assigned"
      record, skip = current_assignment(delivery)
      return if skip == :not_queued
      return delivery.mark_skipped!(skip) if skip
    end
    # A win redrawn or called off before this ran, or an account that has no email any more.
    if delivery.alert_kind == "drawing_winner"
      return delivery.mark_skipped!("superseded") unless record.won?
      return delivery.mark_skipped!("member_inactive") unless record.consumer_account&.active?
      return delivery.mark_skipped!("no_member_email") if record.consumer_account&.email.blank?
    end
    # Slice N3: a confirm link that no longer applies, or a Notify me email the member may no
    # longer get (emails off, address unconfirmed or suppressed, paused or closed since).
    if delivery.alert_kind == "email_confirmation" && (reason = EmailConfirmation.skip_reason(record))
      return delivery.mark_skipped!(reason)
    end
    if delivery.alert_kind == "notify_me" && (reason = NotifyMeSender.skip_reason(record))
      return delivery.mark_skipped!(reason)
    end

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

  RECORD_RETRIES = 2
  # Slice N3: member emails with a confirm or unsubscribe link minted once per delivery.
  LINK_KINDS = %w[email_confirmation notify_me].freeze

  # An "inquiry given to you" alert only goes out while it still applies: the inquiry is still
  # Assigned to the person it was queued for. Otherwise it is skipped (not failed), so a quick A→B
  # or a hand-back doesn't email the wrong person or warn the Owner. Checked again on every retry.
  #
  # The check reads the inquiry under a FOR SHARE row lock, so it waits for any save in progress
  # (the controller updates the inquiry, and marks older waiting emails skipped, under FOR UPDATE)
  # and sees the committed result. The email then goes to the assignee on that fresh copy. The lock
  # is not held across the call to the email service (seconds, with retries): a hand-over that
  # commits in that last moment, after this check and before the email leaves, can still let this
  # one email go out. That window is accepted; the newer hand-over queues its own email, and this
  # one only ever goes to the person who had the inquiry a moment before.
  #
  # Returns [fresh inquiry, nil] to send, [_, reason] to skip, or [_, :not_queued] when another
  # run already settled this delivery.
  def current_assignment(delivery)
    Inquiry.transaction do
      inquiry = Inquiry.lock("FOR SHARE").find_by(id: delivery.subject_id)
      [ inquiry, assignment_skip_reason(delivery, inquiry) ]
    end
  end

  def assignment_skip_reason(delivery, inquiry)
    if inquiry.nil? then "superseded"
    elsif delivery.reload.status != "queued" then :not_queued
    elsif delivery.target_staff_user_id.nil? || inquiry.status != "assigned" ||
          inquiry.assigned_to_staff_user_id != delivery.target_staff_user_id
      "superseded"
    elsif !inquiry.assigned_to_staff_user&.active? then "assignee_gone"
    end
  end

  # The email is already out, so this must never raise (a retry of this job would send it again).
  # Saving "delivered" is tried RECORD_RETRIES more times here; after that a database-only
  # RecordStaffAlertDeliveryJob keeps trying, so a sent alert doesn't show up as "didn't go out".
  def record_delivered(delivery, result)
    details = { recipient_count: result.recipient_count, sandboxed: result.sandboxed, message_id: result.message_id }
    tries = 0
    begin
      tries += 1
      delivery.reload if tries > 1
      delivery.mark_delivered!(**details)
    rescue ActiveRecord::ActiveRecordError
      retry if tries <= RECORD_RETRIES
      hand_off_record(delivery, details)
    end
  rescue StandardError => e
    log_unrecorded(delivery, result.message_id, e)
  end

  def hand_off_record(delivery, details)
    RecordStaffAlertDeliveryJob.perform_later(delivery.id, **details)
  rescue StandardError => e
    log_unrecorded(delivery, details[:message_id], e)
  end

  def log_unrecorded(delivery, message_id, error)
    Rails.logger.error(
      "[StaffAlertJob] Sent but not recorded: delivery=#{delivery.id} reference=#{delivery.reference} " \
      "message_id=#{message_id} #{error.class}"
    )
  end

  # A bug or an outage we didn't foresee: record the class name (never the message, which can echo
  # an address) and try again like any other passing failure.
  def send_alert(delivery, record)
    link_token = delivery.link_token!(record) if LINK_KINDS.include?(delivery.alert_kind)
    StaffAlertEmail.deliver(delivery.alert_kind, record, link_token: link_token,
                                                         idempotency_scope: "staff-alert-#{PlatformMode.current}-#{delivery.id}")
  rescue StandardError => e
    StaffAlertEmail::Result.new(status: "failed", error_code: "unexpected", detail: e.class.name, transient: true,
                                recipient_count: 0, sandboxed: false, message_id: nil)
  end
end
