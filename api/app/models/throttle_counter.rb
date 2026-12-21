# Rack::Attack includes the time bucket in each key. One Postgres statement counts
# simultaneous first hits too, when there is no existing row to lock.
class ThrottleCounter < ApplicationRecord
  FALLBACK = ActiveSupport::Cache::MemoryStore.new

  def self.increment(key, amount, expires_in:)
    digest = Digest::SHA256.hexdigest(key)
    result = upsert(
      { id: digest, hits: amount, expires_at: expires_in.seconds.from_now },
      on_duplicate: Arel.sql("hits = throttle_counters.hits + EXCLUDED.hits"),
      returning: %w[hits]
    )
    result.rows.first.first
  rescue ActiveRecord::ActiveRecordError, PG::Error => error
    # Retry Postgres on the next call. While it is unavailable, keep the same
    # window and key locally so even the deep health check can still run.
    report_fallback(error)
    FALLBACK.increment(digest, amount, expires_in: expires_in)
  end

  def self.prune_expired
    where(expires_at: ..Time.current).in_batches.delete_all
  end

  # One notice per process per minute across all rules. Database error messages
  # can contain connection details, so include only the exception class.
  def self.report_fallback(error)
    return unless FALLBACK.write("outage_reported", true, expires_in: 1.minute, unless_exist: true)

    message = "[ThrottleCounter] Using process-local counters (#{error.class})"
    Rails.logger.error(message)
    Sentry.capture_message(message, level: :error) if Sentry.initialized?
  rescue StandardError
    # A reporting failure must not prevent the fallback from counting.
    nil
  end
  private_class_method :report_fallback
end
