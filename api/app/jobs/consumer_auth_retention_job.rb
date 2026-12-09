# Production-safe retention for consumer-auth bookkeeping. Runs in every PLATFORM_MODE: it only
# removes rows that can no longer authenticate anyone, never accounts or live sessions.
#
# - consumer_sessions revoked, or past refresh_expires_at, more than GRACE ago (their
#   consumer_refresh_tokens cascade)
# - consumer_otp_challenges expired or consumed more than GRACE ago
# - consumer_phone_guards untouched for GRACE with no active lockout
#
# Every delete selects its rows with FOR UPDATE SKIP LOCKED, so it never waits on a row a
# ConsumerAuthLock holder has locked and cannot deadlock with the request paths. Skipped rows are
# picked up on the next run.
class ConsumerAuthRetentionJob < ApplicationJob
  queue_as :default

  GRACE = 7.days
  BATCH_SIZE = 1_000

  def perform(now: Time.current)
    cutoff = now - GRACE

    result = {
      sessions: prune(ConsumerSession, "revoked_at < :cutoff OR refresh_expires_at < :cutoff", cutoff: cutoff),
      otp_challenges: prune(ConsumerOtpChallenge, "expires_at < :cutoff OR consumed_at < :cutoff", cutoff: cutoff),
      phone_guards: prune(
        ConsumerPhoneGuard,
        "updated_at < :cutoff AND (locked_until IS NULL OR locked_until < :now)",
        cutoff: cutoff, now: now
      )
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
