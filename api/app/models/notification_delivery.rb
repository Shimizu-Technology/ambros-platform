# One staff alert email and what happened to it (slice N1a). Written when the alert is queued and
# updated by StaffAlertJob. Holds no message body and no addresses: the alert kind, the record it
# is about, the public reference, the island, a status, the attempt count and an error code.
#
#   queued     waiting for StaffAlertJob (or between retries)
#   delivered  the email service accepted it (sandboxed = it went to the test inbox)
#   failed     it will not be sent; error_code says why, and the Owner's Overview counts it
#   skipped    not sent on purpose (an inquiry_assigned alert that no longer applies: handed to
#              someone else, handed back or closed first); never counted as a problem
class NotificationDelivery < ApplicationRecord
  STATUSES = %w[queued delivered failed skipped].freeze
  # inquiry_assigned (slice I1): the person an inquiry was just given to.
  # drawing_winner (slice D1): the optional "You won" email to a prize drawing winner, at the
  # email on their Rewards account. It isn't a staff alert, so it stays off the Owner's problem
  # list; the Drawings tab shows whether it went out.
  # email_confirmation and notify_me (slice N3): the "Confirm your email" link and the Notify me
  # email, both to the member's own address.
  SUBJECT_TYPES = {
    "new_inquiry" => "Inquiry", "new_application" => "JobApplication", "inquiry_assigned" => "Inquiry",
    "drawing_winner" => "RewardDrawingWinner", "email_confirmation" => "ConsumerAccount",
    "notify_me" => "NotifyInterest"
  }.freeze
  MEMBER_KINDS = %w[drawing_winner email_confirmation notify_me].freeze
  # How far back the Overview and the "Who gets emails" screen look for problems.
  PROBLEM_WINDOW = 7.days
  # A queued alert this old was never picked up (the job runner is down): count it as a problem.
  STUCK_AFTER = 30.minutes
  PROBLEM_LIST_LIMIT = 20

  # What each error code means, in words an Owner can act on.
  PROBLEM_WORDS = {
    "no_recipient" => "Nobody is set up to get this email. Add someone below.",
    "personal_address_only" =>
      "The only address found was a personal one (like Gmail), which can't get these emails. Add a work address below.",
    "email_not_set_up" => "Email sending isn't set up on the server. Ask Shimizu Technology to check it.",
    "provider_rejected" => "The email service refused this email. Ask Shimizu Technology to check it.",
    "provider_unavailable" => "The email service couldn't be reached, even after several tries.",
    "record_gone" => "The inquiry or application was deleted before the email went out.",
    "unexpected" => "Something went wrong while sending. Ask Shimizu Technology to check it.",
    "idempotency_conflict" =>
      "The email service refused this email because an earlier try didn't match it. Ask Shimizu Technology to check it.",
    "queue_failed" => "This email couldn't be lined up to send. Ask Shimizu Technology to check it.",
    "stuck" => "This email has been waiting to send for a while. Ask Shimizu Technology to check it.",
    "assignee_gone" =>
      "The person given this inquiry no longer has access, so nobody was emailed. Give it to someone else.",
    "assignee_bad_address" =>
      "The person given this inquiry has a sign-in address that doesn't look like an email address. " \
      "Fix it on the Staff screen and let them know by hand.",
    "assignee_personal_address" =>
      "The person given this inquiry signs in with a personal address (like Gmail), which can't get these " \
      "emails. Let them know by hand."
  }.freeze

  # Slice N3: the confirm or unsubscribe token a member email carries (see #link_token!).
  encrypts :link_token

  belongs_to :branch, optional: true

  validates :alert_kind, inclusion: { in: SUBJECT_TYPES.keys }
  validates :status, inclusion: { in: STATUSES }

  scope :needing_attention, lambda { |now = Time.current|
    recent = where(created_at: (now - PROBLEM_WINDOW)..).where.not(alert_kind: MEMBER_KINDS)
    recent.where(status: "failed").or(recent.where(status: "queued", created_at: ..(now - STUCK_AFTER)))
  }

  # Records the alert and queues the job. Never raises: the inquiry or application is already
  # saved, and a queue hiccup must not turn the customer's submission into an error. A row that
  # was saved but couldn't be queued is marked failed ("queue_failed") for the Owner's Overview;
  # if even that write fails (the database is down), the error is only logged.
  #
  # Each step runs in its own savepoint (transaction requires_new) and a failure rolls back only
  # that savepoint, so a database error here never leaves a caller's transaction aborted (the
  # inquiry update queues this under the inquiry's row lock and must still commit). Returns the
  # delivery, or nil when the row couldn't be written.
  #
  # target_staff_user_id: for inquiry_assigned, the person the inquiry was given to.
  def self.queue_for!(alert_kind, record, target_staff_user_id: nil)
    delivery = nil
    transaction(requires_new: true) do
      delivery = create!(
        alert_kind: alert_kind,
        subject_type: SUBJECT_TYPES.fetch(alert_kind),
        subject_id: record.id,
        reference: record.public_reference,
        branch_id: record.try(:branch_id),
        target_staff_user_id: target_staff_user_id
      )
    rescue StandardError => e
      log_queue_error(alert_kind, record, e)
      delivery = nil
      raise ActiveRecord::Rollback
    end
    return nil if delivery.nil?

    queue_error = nil
    transaction(requires_new: true) do
      StaffAlertJob.perform_later(delivery.id)
    rescue StandardError => e
      queue_error = e
      log_queue_error(alert_kind, record, e)
      raise ActiveRecord::Rollback
    end
    return delivery if queue_error.nil?

    transaction(requires_new: true) do
      delivery.mark_failed!("queue_failed", queue_error.class.name)
    rescue StandardError => e
      log_queue_error(alert_kind, record, e)
      raise ActiveRecord::Rollback
    end
    delivery
  end

  def self.log_queue_error(alert_kind, record, error)
    Rails.logger.error("[NotificationDelivery] Could not queue #{alert_kind} for #{record.class.name}##{record.id}: #{error.class}")
  end

  def subject_record
    SUBJECT_TYPES.fetch(alert_kind).constantize.find_by(id: subject_id)
  end

  def delivered? = status == "delivered"

  # Slice N3: the token for this member email's link (confirm, or unsubscribe), minted on the first
  # attempt and kept, so a retry after a timeout sends the same bytes and Resend's idempotency key
  # holds. Minted again only when the member's address changed since (the old token names the old
  # address, and the email now goes to the new one). nil for other kinds.
  def link_token!(record)
    account = record.is_a?(ConsumerAccount) ? record : record.consumer_account
    current = ConsentEvent.contact_hmac("email", account&.email)
    return nil if current.nil?
    return link_token if link_token.present? && link_token_hmac == current

    token =
      case alert_kind
      when "email_confirmation" then EmailConfirmation.token_for(account, issued_at: created_at)
      when "notify_me" then MarketingUnsubscribe.token_for(account, "email")
      end
    update!(link_token: token) if token
    token
  end

  def link_token_hmac
    case alert_kind
    when "email_confirmation" then EmailConfirmation.read(link_token)&.dig("h")
    when "notify_me" then MarketingUnsubscribe.resolve(link_token)&.contact_hmac
    end
  end

  def mark_attempt!
    update!(attempts: attempts + 1, last_attempted_at: Time.current)
  end

  def mark_delivered!(recipient_count:, sandboxed:, message_id:)
    update!(status: "delivered", delivered_at: Time.current, recipient_count: recipient_count,
            sandboxed: sandboxed, provider_message_id: message_id, error_code: nil, last_error: nil)
  end

  # A row already recorded as delivered never goes back to failed (a duplicate job run can't undo it).
  def mark_failed!(error_code, detail = nil)
    return if status == "delivered" || status == "skipped"

    update!(status: "failed", error_code: error_code, last_error: detail.to_s.first(200).presence)
  end

  # Not sent on purpose (see "skipped" above). A delivered row stays delivered.
  def mark_skipped!(reason)
    return if status == "delivered"

    update!(status: "skipped", error_code: reason, last_error: nil)
  end

  # Between retries: still queued, but the screen can show the last error.
  def note_retry!(error_code, detail = nil)
    return if status == "delivered" || status == "skipped"

    update!(error_code: error_code, last_error: detail.to_s.first(200).presence)
  end

  def problem_code(now = Time.current)
    status == "queued" && created_at <= now - STUCK_AFTER ? "stuck" : error_code.presence || "unexpected"
  end

  def problem_payload(now = Time.current)
    code = problem_code(now)
    {
      id: id,
      alert_kind: alert_kind,
      subject_id: subject_id,
      reference: reference,
      branch_name: branch&.name,
      problem_code: code,
      problem: PROBLEM_WORDS.fetch(code, PROBLEM_WORDS["unexpected"]),
      attempts: attempts,
      created_at: created_at.iso8601
    }
  end
end
