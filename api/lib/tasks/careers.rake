namespace :careers do
  desc "Purge expired job applications past retain_until (excluding legal holds) and write an audit summary"
  task purge_expired: :environment do
    result = CareersRetentionPurgeJob.perform_now
    puts "Careers retention purge complete: purged=#{result[:purged_count]} purged_documents=#{result[:purged_documents_count]} purged_pending_uploads=#{result[:purged_pending_uploads_count]} skipped_legal_hold=#{result[:skipped_legal_hold_count]}"
  end
end
