# Slice N4: sends an approved campaign in batches.
#
# .start! turns the campaign to "sending" and queues EmailCampaignSendJob. The job builds the
# recipient rows once (the segment as it is at send time, one row per member thanks to the unique
# key) and then runs .run_batch! until nothing is left. Each batch:
#   1. in one transaction, locks up to BATCH_SIZE queued rows (FOR UPDATE SKIP LOCKED, so two jobs
#      split the work and never take the same row) and, under a per-member advisory lock taken in
#      member id order, decides each one: skipped (MarketingEligibility refuses, the phone isn't from
#      one of our islands, or the member got another campaign within the frequency cap) or claimed
#      ("sending", claimed_at now). The per-member lock is what makes the cap hold when two campaigns
#      send at once: the second sees the first one's claim;
#   2. after commit, sends each claimed row through StaffAlertEmail.deliver_content with a Resend
#      idempotency key made from the row id, so a retry (or a stale claim picked up again after a
#      crash) can't send the same email twice.
# Once no row is queued or sending, the campaign is "sent" and its counts are audited.
module EmailCampaignSender
  BATCH_SIZE = 50
  # A claim this old was left by a job that died mid-send: claim it again (same idempotency key).
  STALE_CLAIM = 15.minutes
  MAX_ATTEMPTS = 5
  # A row that hit a passing error (the email service busy) waits this long before its next try.
  RETRY_WAIT = 2.minutes
  DEFAULT_CAP_DAYS = 3
  CAP_DAYS_RANGE = 1..30
  # Namespace for pg_advisory_xact_lock(int, int): one lock per member.
  MEMBER_LOCK_KEY = 4_204_001

  class NotReady < StandardError; end

  Batch = Data.define(:seen, :to_send)

  module_function

  # At most one campaign per member per this many days (EMAIL_CAMPAIGN_CAP_DAYS, default 3).
  def cap_days(env: ENV)
    raw = env["EMAIL_CAMPAIGN_CAP_DAYS"].to_s.strip
    days = raw.match?(/\A\d{1,2}\z/) ? raw.to_i : DEFAULT_CAP_DAYS
    CAP_DAYS_RANGE.cover?(days) ? days : DEFAULT_CAP_DAYS
  end

  # Approved or scheduled → sending, then queues the job. Returns the campaign. NotReady when it
  # isn't approved or scheduled (already sending, sent, or changed back to a draft).
  def start!(campaign, staff_user: nil, now: Time.current)
    started = EmailCampaign.transaction do
      locked = EmailCampaign.lock.find(campaign.id)
      raise NotReady unless %w[approved scheduled].include?(locked.status)

      locked.update!(status: "sending", send_started_at: now,
                     started_by_staff_user_id: staff_user&.id || locked.started_by_staff_user_id)
      locked
    end
    EmailCampaignSendJob.perform_later(started.id)
    started
  end

  # Builds the recipient rows once. Idempotent: the unique key ignores members already there.
  def build_recipients!(campaign, now: Time.current)
    return if campaign.recipients_built_at

    EmailCampaign.transaction do
      locked = EmailCampaign.lock.find(campaign.id)
      next if locked.recipients_built_at || locked.status != "sending"

      CampaignSegment.account_ids(locked.segment, now: now).each_slice(1000) do |ids|
        rows = ids.map { |id| { email_campaign_id: locked.id, consumer_account_id: id, created_at: now, updated_at: now } }
        EmailCampaignRecipient.insert_all(rows, unique_by: "index_email_campaign_recipients_one_per_member")
      end
      locked.update!(recipients_built_at: now)
    end
    campaign.reload
  end

  # Runs batches until none is left for this job. Returns :done, :stopped or :retry_later (some
  # rows hit a passing error and wait for the next run).
  def run!(campaign_id, now: -> { Time.current })
    campaign = EmailCampaign.find_by(id: campaign_id)
    return :stopped if campaign.nil? || campaign.status != "sending"

    build_recipients!(campaign, now: now.call)
    loop do
      batch = claim_batch!(campaign, now.call)
      return :stopped if batch.nil?
      break if batch.seen.zero?

      batch.to_send.each { |row| deliver!(row, campaign) }
    end
    finish!(campaign) ? :done : :retry_later
  end

  # The batch's decisions in one transaction: how many rows it locked and the ones to send (the rest
  # were skipped). nil when the campaign stopped; seen 0 when nothing can be claimed now (all done,
  # or another job holds the rest).
  def claim_batch!(campaign, now)
    EmailCampaign.transaction do
      fresh = EmailCampaign.lock("FOR SHARE").find(campaign.id)
      next nil unless fresh.status == "sending"

      rows = claimable(campaign, now).order(:consumer_account_id).limit(BATCH_SIZE).lock("FOR UPDATE SKIP LOCKED").to_a
      ActiveSupport::Notifications.instrument("claim.email_campaign_sender", count: rows.size)
      rows.each { |row| lock_member!(row.consumer_account_id) }
      # Read after the member locks, so the answer is as fresh as it can be before the send.
      accounts = ConsumerAccount.where(id: rows.map(&:consumer_account_id)).index_by(&:id)
      verdicts = CampaignSegment.ineligible_reasons(accounts.values)
      to_send = rows.filter_map do |row|
        if row.status == "sending" && row.attempts >= MAX_ATTEMPTS
          # A claim that kept dying mid-send: give up on it rather than try forever.
          row.update!(status: "failed", error_code: "unexpected")
          next nil
        end
        reason = skip_reason(row, accounts[row.consumer_account_id], verdicts, now)
        if reason
          row.update!(status: "skipped", skip_reason: reason, claimed_at: nil)
          nil
        else
          row.update!(status: "sending", claimed_at: now, attempts: row.attempts + 1)
          row
        end
      end
      Batch.new(seen: rows.size, to_send: to_send)
    end
  end

  def claimable(campaign, now)
    rows = EmailCampaignRecipient.where(email_campaign_id: campaign.id)
    queued = rows.where(status: "queued").where("attempts = 0 OR updated_at <= ?", now - RETRY_WAIT)
    queued.or(rows.where(status: "sending", claimed_at: ..(now - STALE_CLAIM)))
  end

  def lock_member!(account_id)
    EmailCampaignRecipient.connection.execute(
      EmailCampaignRecipient.sanitize_sql_array([ "SELECT 1 FROM pg_advisory_xact_lock(?, ?)", MEMBER_LOCK_KEY, account_id % (2**31) ])
    )
  end

  # nil to send, or a SKIP_WORDS key. Every claimed row is checked, whatever path it took: a fresh
  # one, one waiting to retry, or a stale "sending" claim left by a job that died. A stale claim that
  # may already have gone out and is still allowed is re-sent with the same idempotency key (the
  # email service drops the repeat); one that is no longer allowed is skipped, never sent again.
  def skip_reason(row, account, verdicts, now)
    return "not_active" if account.nil?

    reason = verdicts[account.id]
    return reason if reason
    return "frequency_cap" if capped?(account.id, row.email_campaign_id, now)

    nil
  end

  # Another campaign claimed or sent to this member within the cap.
  def capped?(account_id, campaign_id, now)
    EmailCampaignRecipient.where(consumer_account_id: account_id, status: %w[sending sent])
                          .where.not(email_campaign_id: campaign_id)
                          .where(claimed_at: (now - cap_days.days)..).exists?
  end

  def deliver!(row, campaign)
    result = send_email(row, campaign)
    if result.delivered?
      row.update!(status: "sent", sent_at: Time.current, sandboxed: result.sandboxed,
                  provider_message_id: result.message_id, error_code: nil)
    elsif result.transient && row.attempts < MAX_ATTEMPTS
      requeue!(row, campaign, result.error_code)
    else
      row.update!(status: "failed", error_code: result.error_code)
      Rails.logger.warn("[EmailCampaignSender] campaign=#{campaign.id} recipient=#{row.id} not sent: #{result.error_code}")
    end
  rescue StandardError => e
    # Logged by class only: a message can echo an address.
    Rails.logger.error("[EmailCampaignSender] campaign=#{campaign.id} recipient=#{row.id} #{e.class}")
    if row.attempts < MAX_ATTEMPTS
      requeue!(row, campaign, "unexpected")
    else
      row.update_columns(status: "failed", error_code: "unexpected", updated_at: Time.current)
    end
  end

  # Back in the queue for another try, unless the campaign was stopped meanwhile: then it's
  # skipped ("stopped"), so nothing is left waiting on a campaign that will never send again. Read
  # under the campaign's share lock, so a stop can't commit between the check and the write.
  def requeue!(row, campaign, error_code)
    EmailCampaign.transaction do
      status = EmailCampaign.lock("FOR SHARE").where(id: campaign.id).pick(:status)
      if status == "sending"
        row.update_columns(status: "queued", error_code: error_code, updated_at: Time.current)
      else
        row.update_columns(status: "skipped", skip_reason: "stopped", error_code: error_code, updated_at: Time.current)
      end
    end
  end

  def send_email(row, campaign, env: ENV)
    account = row.consumer_account
    content = email_content(campaign, account, token: row.link_token!, env: env)
    return failure("email_not_set_up") if content.nil?

    StaffAlertEmail.deliver_content(content, [ account.email ], env: env,
                                                                 idempotency_scope: "email-campaign-#{PlatformMode.current}-#{row.id}")
  end

  # nil when the server isn't set up to send (no API_PUBLIC_URL or no company address).
  def email_content(campaign, account, token:, env: ENV)
    base = MemberEmail.api_url(env: env)
    address = MemberEmail.company_address
    return nil if base.nil? || address.nil? || token.nil?

    unsubscribe = MarketingUnsubscribe.url_for(account, "email", base_url: base, token: token)
    EmailCampaignTemplate.render(campaign, unsubscribe_url: unsubscribe, address: address, app_url: MemberEmail.app_url(env: env))
                         .merge(headers: MarketingUnsubscribe.headers(account, base_url: base, token: token))
  end

  # The "Send me a test" button: the same email to the staff member's own address, with an example
  # unsubscribe link that changes nothing.
  def send_test!(campaign, staff_user, env: ENV)
    base = MemberEmail.api_url(env: env)
    address = MemberEmail.company_address
    return failure("email_not_set_up") if base.nil? || address.nil?

    content = EmailCampaignTemplate.render(campaign, unsubscribe_url: "#{base}/api/v1/public/unsubscribe/example",
                                                     address: address, app_url: MemberEmail.app_url(env: env))
    content[:subject] = "[Test] #{content[:subject]}"
    StaffAlertEmail.deliver_content(content, [ staff_user.email ], env: env)
  end

  def failure(code)
    StaffAlertEmail::Result.new(status: "failed", error_code: code, detail: nil, transient: false,
                                recipient_count: 0, sandboxed: false, message_id: nil)
  end

  # Marks the campaign sent once nothing is queued or sending. Returns true when it's finished.
  def finish!(campaign)
    finished = EmailCampaign.transaction do
      locked = EmailCampaign.lock.find(campaign.id)
      next :already unless locked.status == "sending"
      next :waiting if locked.recipients.where(status: %w[queued sending]).exists?

      locked.update!(status: "sent", sent_at: Time.current)
      :now
    end
    audit_sent!(campaign.reload) if finished == :now
    finished != :waiting
  end

  # Stop part way: rows not yet claimed, and stale claims left by a job that died, are skipped
  # ("stopped"). A row a live job is sending right now still goes; if it fails, requeue! settles it
  # as stopped, and EmailCampaignDueJob settles any that job leaves behind (settle_stopped!).
  def stop!(campaign, now: Time.current)
    EmailCampaign.transaction do
      locked = EmailCampaign.lock.find(campaign.id)
      raise NotReady unless locked.status == "sending"

      settle_stopped!(locked, now)
      locked.update!(status: "stopped", stopped_at: now)
      locked
    end
  end

  def settle_stopped!(campaign, now)
    rows = campaign.recipients
    rows.where(status: "queued").or(rows.where(status: "sending", claimed_at: ..(now - STALE_CLAIM)))
        .update_all(status: "skipped", skip_reason: "stopped", updated_at: now)
  end

  def counts(campaign)
    by_status = campaign.recipients.group(:status).count
    skipped = campaign.recipients.where(status: "skipped").group(:skip_reason).count
    { total: by_status.values.sum, by_status: by_status, skipped_by_reason: skipped }
  end

  # The campaign report (slice N4, PR B): how many were sent, then what Resend's webhook reported
  # for them, and who was skipped and why. Counts only, never a member.
  def report(campaign)
    rows = campaign.recipients
    by_status = rows.group(:status).count
    tracked = rows.pick(
      Arel.sql("COUNT(delivered_at)"), Arel.sql("COUNT(opened_at)"), Arel.sql("COUNT(clicked_at)"),
      Arel.sql("COUNT(unsubscribed_at)"), Arel.sql("COUNT(bounced_at)"), Arel.sql("COUNT(complained_at)")
    ) || [ 0, 0, 0, 0, 0, 0 ]
    {
      sent: by_status.fetch("sent", 0),
      delivered: tracked[0], opened: tracked[1], clicked: tracked[2], unsubscribed: tracked[3],
      bounced: tracked[4], complained: tracked[5],
      failed: by_status.fetch("failed", 0),
      waiting: by_status.fetch("queued", 0) + by_status.fetch("sending", 0),
      skipped: by_status.fetch("skipped", 0),
      skipped_by_reason: rows.where(status: "skipped").group(:skip_reason).count.map do |reason, count|
        { reason: reason, words: EmailCampaignRecipient::SKIP_WORDS.fetch(reason, reason), count: count }
      end.sort_by { |row| -row[:count] }
    }
  end

  def audit_sent!(campaign)
    counts = counts(campaign)
    AuditLog.record!(actor: nil, actor_role: "system", action: "email_campaign.sent", target_type: "EmailCampaign",
                     target_id: campaign.id,
                     metadata: { subject: campaign.subject, sent: counts[:by_status].fetch("sent", 0),
                                 skipped: counts[:by_status].fetch("skipped", 0),
                                 failed: counts[:by_status].fetch("failed", 0), skipped_by_reason: counts[:skipped_by_reason] })
  rescue StandardError => e
    Rails.logger.error("[EmailCampaignSender] Audit not written for campaign #{campaign.id}: #{e.class}")
  end
end
