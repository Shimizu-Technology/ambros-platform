namespace :preview do
  desc "Purge preview PII older than 14 days (or all preview PII with PURGE_ALL=true). Hard-refuses production."
  task purge_pii: :environment do
    # The job refuses too; this stops the task before it reads anything (p2.08).
    PlatformMode.refuse_production!("preview:purge_pii")
    purge_all = ActiveModel::Type::Boolean.new.cast(ENV["PURGE_ALL"]) == true
    days = ENV["DAYS"].to_s.strip.presence
    cutoff = days ? Integer(days).days.ago : PreviewPiiPurgeJob::DEFAULT_RETENTION_WINDOW.ago

    result = PreviewPiiPurgeJob.perform_now(cutoff: cutoff, purge_all: purge_all)
    puts "Preview PII purge complete: applications=#{result[:purged_applications_count]} " \
         "documents=#{result[:purged_documents_count]} " \
         "pending_uploads=#{result[:purged_pending_uploads_count]} " \
         "inquiries=#{result[:purged_inquiries_count]} " \
         "consumer_accounts=#{result[:purged_consumer_accounts_count]} " \
         "consumer_otp_challenges=#{result[:purged_consumer_otp_challenges_count]} " \
         "reward_ledger_entries=#{result[:purged_reward_ledger_entries_count]} " \
         "reward_redemptions=#{result[:purged_reward_redemptions_count]} " \
         "consent_events=#{result[:purged_consent_events_count]} " \
         "reward_qr_codes_reset=#{result[:reset_reward_qr_codes_count]} " \
         "purge_all=#{result[:purge_all]}"
  end

  desc "Put the preview data in demo shape (idempotent; SKIP_<STEP>=1 skips a step, see PreviewDemoRefresh). Hard-refuses production."
  task demo_refresh: :environment do
    # The service refuses too; this stops the task before it reads anything.
    PlatformMode.refuse_production!("preview:demo_refresh")
    PreviewDemoRefresh.call
  end
end
