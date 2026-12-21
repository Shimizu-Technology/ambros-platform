# Production-safe retention for consumer-auth bookkeeping. Runs in every PLATFORM_MODE: it only
# removes rows that can no longer authenticate anyone, never accounts or live sessions.
#
# - consumer_sessions revoked, or past refresh_expires_at, more than GRACE ago (their
#   consumer_refresh_tokens cascade)
# - consumer_otp_challenges expired or consumed more than GRACE ago
# - consumer_phone_guards and consumer_email_guards untouched for GRACE with no active lockout
# - consumer_accounts still pending_verification (a signup whose code was never entered) and
#   untouched for PENDING_TTL with no live code or session: nothing was proven, so the typed phone
#   or address, and any boxes ticked with it, are dropped (Neon r2 SF-1). Their codes go with them
#   (ON DELETE CASCADE); a row anything else points at is left alone.
# - sms_deliveries older than SmsDelivery::RETENTION and sms_inbound_messages older than
#   SmsInboundMessage::RETENTION (SMS sign-in bookkeeping: digests and status words only)
#
# Every delete selects its rows with FOR UPDATE SKIP LOCKED, so it never waits on a row a
# ConsumerAuthLock holder has locked and cannot deadlock with the request paths. Skipped rows are
# picked up on the next run.
class ConsumerAuthRetentionJob < ApplicationJob
  queue_as :default

  GRACE = 7.days
  BATCH_SIZE = 1_000
  IDLE_GUARD = "updated_at < :cutoff AND (locked_until IS NULL OR locked_until < :now)".freeze
  PENDING_TTL = 1.day
  STALE_PENDING = <<~SQL.squish.freeze
    status = 'pending_verification' AND updated_at < :pending_cutoff
    AND NOT EXISTS (SELECT 1 FROM consumer_otp_challenges c WHERE c.consumer_account_id = consumer_accounts.id AND c.expires_at > :now)
    AND NOT EXISTS (SELECT 1 FROM consumer_sessions s WHERE s.consumer_account_id = consumer_accounts.id AND s.revoked_at IS NULL AND s.refresh_expires_at > :now)
    AND NOT EXISTS (SELECT 1 FROM reward_import_members r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM reward_ledger_entries r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM reward_redemptions r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM reward_drawing_winners r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM notify_interests r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM member_list_entries r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM email_campaign_recipients r WHERE r.consumer_account_id = consumer_accounts.id)
    AND NOT EXISTS (SELECT 1 FROM consent_events r WHERE r.consumer_account_id = consumer_accounts.id)
  SQL

  def perform(now: Time.current)
    cutoff = now - GRACE

    result = {
      sessions: prune(ConsumerSession, "revoked_at < :cutoff OR refresh_expires_at < :cutoff", cutoff: cutoff),
      otp_challenges: prune(ConsumerOtpChallenge, "expires_at < :cutoff OR consumed_at < :cutoff", cutoff: cutoff),
      phone_guards: prune(ConsumerPhoneGuard, IDLE_GUARD, cutoff: cutoff, now: now),
      email_guards: prune(ConsumerEmailGuard, IDLE_GUARD, cutoff: cutoff, now: now),
      pending_accounts: prune(ConsumerAccount, STALE_PENDING, pending_cutoff: now - PENDING_TTL, now: now),
      sms_deliveries: prune(SmsDelivery, "created_at < :cutoff", cutoff: now - SmsDelivery::RETENTION),
      sms_inbound_messages: prune(SmsInboundMessage, "received_at < :cutoff", cutoff: now - SmsInboundMessage::RETENTION)
    }
    Rails.logger.info("[ConsumerAuthRetentionJob] pruned #{result.map { |table, count| "#{table}=#{count}" }.join(' ')}")
    result
  end

  private

  def prune(model, condition, **binds)
    total = 0
    loop do
      ids = model.where(condition, **binds).order(:id).limit(BATCH_SIZE).lock("FOR UPDATE SKIP LOCKED")
      deleted = model.transaction { model.where(id: ids.select(:id)).delete_all }
      total += deleted
      break if deleted < BATCH_SIZE
    end
    total
  end
end
