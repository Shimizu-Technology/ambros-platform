# Slice N3: telling members who tapped "Notify me" (legal-compliance LC-27).
#
# NotifyInterestSweepJob runs .sweep! every few minutes (and right after a restock). A target is
# ready when the promotion has started (publicly visible, starts_at reached, not ended) or the shop
# item is back in stock (publicly visible merch with stock_qty > 0). Each member waiting on a
# ready target gets one message:
#   - an in-app notice: /rewards/me carries the newest one (notify_notice), and the app shows it
#     once (memberNotices);
#   - plus an email, only when MarketingEligibility.allowed?(account, "email") (opted in, confirmed,
#     not suppressed, active and 21+ verified) and the company address is set for the footer. It
#     goes through the N1a delivery rows and StaffAlertJob, with List-Unsubscribe headers.
#     Quiet hours are for texts only, so email goes whenever the target is ready;
#   - texts wait for N5 (see .sms_allowed?).
#
# Once per interest: each batch locks its rows (FOR UPDATE SKIP LOCKED), marks them notified and
# commits before any email is queued, so two sweeps at once split the rows and never tell anyone
# twice. A member who is paused or closed when the send runs is skipped (the interest is cancelled,
# never told), as are interests on a target that was deleted. Each target's run is audited with
# its counts (no members named).
module NotifyMeSender
  BATCH_SIZE = 100

  Outcome = Data.define(:notified, :emailed, :skipped)

  module_function

  # Sends for every ready target. Returns { [type, id] => Outcome }.
  def sweep!(now: Time.current)
    cancel_orphans!(now)
    ready_targets(now).to_h { |type, id| [ [ type, id ], send_for!(type, id, now: now) ] }
  end

  # [[type, id], ...] with members waiting.
  def ready_targets(now)
    waiting = ->(type) { NotifyInterest.active.where(target_type: type).select(:target_id) }
    promotions = Promotion.publicly_visible.where(id: waiting.call("promotion"))
                          .where("starts_at <= ? AND ends_at > ?", now, now).order(:id).pluck(:id)
    items = RewardItem.publicly_visible.where(id: waiting.call("reward_item"), kind: "merch")
                      .where("stock_qty > 0").order(:id).pluck(:id)
    promotions.map { |id| [ "promotion", id ] } + items.map { |id| [ "reward_item", id ] }
  end

  # Whether a member may still ask to be told about this target: the promotion hasn't started, or
  # the item is sold out. nil when they may, otherwise the refusal code.
  def refusal_for(type, record, now: Time.current)
    return :not_found if record.nil?

    case type
    when "promotion"
      return :not_found unless Promotion.publicly_visible.exists?(id: record.id)
      return :already_started if record.starts_at <= now

      nil
    when "reward_item"
      return :not_found unless RewardItem.publicly_visible.exists?(id: record.id) && record.merch?

      record.stock_qty.to_i.positive? ? :in_stock : nil
    end
  end

  def send_for!(type, id, now: Time.current)
    totals = { notified: 0, emailed: 0, skipped: 0 }
    loop do
      batch = claim_batch!(type, id, now)
      break if batch.nil?

      batch[:emails].each { |interest| totals[:emailed] += 1 if NotificationDelivery.queue_for!("notify_me", interest) }
      totals[:notified] += batch[:notified]
      totals[:skipped] += batch[:skipped]
    end
    audit!(type, id, totals) if totals[:notified].positive? || totals[:skipped].positive?
    Outcome.new(**totals)
  end

  # One batch, in its own transaction: the rows are told (or cancelled) and committed before their
  # emails are queued. nil when nothing is left to claim (another sweep may hold the rest).
  def claim_batch!(type, id, now)
    NotifyInterest.transaction do
      rows = NotifyInterest.active.for_target(type, id).order(:id).limit(BATCH_SIZE)
                           .lock("FOR UPDATE SKIP LOCKED").to_a
      next nil if rows.empty?

      # The race spec holds one sweep here, with its rows locked, while another runs.
      ActiveSupport::Notifications.instrument("claim.notify_me_sender", count: rows.size)

      accounts = ConsumerAccount.where(id: rows.map(&:consumer_account_id)).index_by(&:id)
      emails = []
      skipped = 0
      email_ready = MemberEmail.company_address.present?
      rows.each do |interest|
        account = accounts[interest.consumer_account_id]
        unless account&.active? && account.age_verified?
          interest.update!(cancelled_at: now, cancel_reason: account&.closed? ? "account_closed" : "member_inactive")
          skipped += 1
          next
        end

        channels = [ "in_app" ]
        if email_ready && MarketingEligibility.allowed?(account, "email")
          channels << "email"
          emails << interest
        end
        # N5: when sms_allowed? is real, also queue the text after commit, like the emails.
        channels << "sms" if sms_allowed?(account, now)
        interest.update!(notified_at: now, channels: channels)
      end
      { emails: emails, notified: rows.size - skipped, skipped: skipped }
    end
  end

  # Texts ship with N5 (provider, STOP handling, quiet hours 8am to 9pm Guam time, monthly cap).
  def sms_allowed?(_account, _now)
    false
  end

  # Interests on a promotion or item that was deleted can never be sent.
  def cancel_orphans!(now)
    NotifyInterest::TARGETS.each do |type, klass|
      NotifyInterest.active.where(target_type: type)
                    .where.not(target_id: klass.constantize.select(:id))
                    .update_all(cancelled_at: now, cancel_reason: "target_gone", updated_at: now)
    end
  end

  def audit!(type, id, totals)
    record = NotifyInterest.target_class(type).find_by(id: id)
    AuditLog.record!(actor: nil, actor_role: "system", action: "notify_me.sent",
                     target_type: NotifyInterest::TARGETS.fetch(type), target_id: id,
                     # "mailed", not "emailed": AuditLog drops any key that mentions email.
                     metadata: { title: record&.title, slug: record&.slug, notified: totals[:notified],
                                 mailed: totals[:emailed], skipped: totals[:skipped] })
  rescue StandardError => e
    Rails.logger.error("[NotifyMeSender] Audit not written for #{type} #{id}: #{e.class}")
  end

  # The words for one interest's target: what happened, where to look, and the email subject.
  def message_for(type, record)
    title = record&.title.to_s
    if type == "promotion"
      { what: "“#{title}” has started.", where: "Open Drop to see it.", subject: "#{title} has started" }
    else
      { what: "“#{title}” is back in stock.", where: "Open Shop to get yours.", subject: "#{title} is back in stock" }
    end
  end

  # The /rewards/me heads-up: the member's newest notice from the last NOTICE_WINDOW, or nil.
  def notice_for(account, now: Time.current)
    interest = NotifyInterest.notified.where(consumer_account_id: account.id)
                             .where(notified_at: (now - NotifyInterest::NOTICE_WINDOW)..)
                             .order(notified_at: :desc, id: :desc).first
    return nil if interest.nil?

    message = message_for(interest.target_type, interest.target)
    { at: interest.notified_at.iso8601(6), text: "#{message[:what]} #{message[:where]}" }
  end

  # For StaffAlertJob, at send time: nil to send, or why it's skipped (the member stopped emails,
  # or was paused or closed, after the batch was claimed).
  def skip_reason(interest)
    account = interest.consumer_account
    return "member_inactive" unless account&.active?
    return "not_allowed" unless MarketingEligibility.allowed?(account, "email")

    nil
  end

  # The email, with the unsubscribe link and the company address. The idempotency text leaves the
  # unsubscribe link out (it is encrypted afresh each time), so a retry keeps the same key.
  def email_content(interest, env: ENV)
    base = MemberEmail.api_url(env: env)
    app = MemberEmail.app_url(env: env)
    raise InquiryNotificationService::ConfigurationError, "API_PUBLIC_URL unset" if base.nil? || app.nil?

    account = interest.consumer_account
    message = message_for(interest.target_type, interest.target)
    unsubscribe = MarketingUnsubscribe.url_for(account, "email", base_url: base)
    footer = MemberEmail.marketing_footer(unsubscribe)
    raise InquiryNotificationService::ConfigurationError, "company address unset" if footer.nil?

    body = [ message[:what], "", "#{message[:where]} #{app}", "",
             "You asked us to tell you once, so this is the only email about it." ]
    {
      subject: message[:subject],
      lines: body + footer,
      idempotency_text: (body + footer.reject { |line| line == "Stop these emails: #{unsubscribe}" }).join("\n"),
      headers: MarketingUnsubscribe.headers(account, base_url: base)
    }
  end
end
