# Deletes Rewards QR card files that are done with (RewardQrPrintFile.purge_due!): downloaded and
# past their link, 24 hours old without a download, or in a voided batch. Hourly in every mode
# (config/recurring.yml), and enqueued a few minutes after each download and each void so a file
# rarely outlives its link. Safe to run twice; a second run finds nothing due.
class RewardQrPrintPurgeJob < ApplicationJob
  queue_as :default

  def perform
    deleted = RewardQrPrintFile.purge_due!
    Rails.logger.info("[RewardQrPrintPurgeJob] deleted=#{deleted}")
    { deleted: deleted }
  end
end
