# Deletes Rewards QR card files that are done with (RewardQrPrintFile.purge_due!): downloaded and
# past their link, 24 hours old without a download, or in a voided batch. Also marks failed any
# batch whose card file job died (RewardQrPrintFile.reap_stale!). Hourly in every mode
# (config/recurring.yml), and enqueued shortly after each download and each void so a file rarely
# outlives its link. Safe to run twice; a second run finds nothing due.
class RewardQrPrintPurgeJob < ApplicationJob
  queue_as :default

  # Enqueues a run after `wait`. Called after a download or void has committed, so it never raises:
  # if the queue can't be reached, the hourly run deletes the file instead.
  def self.enqueue_soon(wait: 0)
    set(wait: wait).perform_later
  rescue StandardError => e
    Rails.logger.warn("[RewardQrPrintPurgeJob] could not enqueue a purge (#{e.class}); the hourly run will")
    nil
  end

  def perform
    deleted = RewardQrPrintFile.purge_due!
    failed = RewardQrPrintFile.reap_stale!
    Rails.logger.info("[RewardQrPrintPurgeJob] deleted=#{deleted} stale_marked_failed=#{failed}")
    { deleted: deleted, stale_marked_failed: failed }
  end
end
