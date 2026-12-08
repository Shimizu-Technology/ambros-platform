class CareersRetentionPurgeJob < ApplicationJob
  queue_as :default

  # Extension point for p1.10 private S3 attachment deletion before row purge.
  class_attribute :attachment_cleanup_hook, default: nil

  def perform(as_of: Time.current, attachment_cleaner: nil)
    cutoff = as_of.is_a?(String) ? Time.zone.parse(as_of) : as_of
    cleaner = attachment_cleaner || self.class.attachment_cleanup_hook

    purged_count = 0
    skipped_legal_hold_count = 0

    ActiveRecord::Base.transaction do
      expired = JobApplication
                  .expired_for_purge(at: cutoff)
                  .order(:id)
                  .lock("FOR UPDATE SKIP LOCKED")
                  .to_a

      skipped_legal_hold_count = JobApplication.expired_on_legal_hold(at: cutoff).count

      expired.each do |application|
        next if application.legal_hold_at.present? || application.retain_until > cutoff

        cleaner&.call(application)
        application.destroy!
        purged_count += 1
      end

      AuditLog.record!(
        actor: nil,
        actor_role: "system",
        action: "careers.retention_purge",
        target_type: "JobApplication",
        target_id: "batch",
        metadata: {
          purged_count: purged_count,
          skipped_legal_hold_count: skipped_legal_hold_count,
          as_of: cutoff.utc.iso8601
        }
      )
    end

    {
      purged_count: purged_count,
      skipped_legal_hold_count: skipped_legal_hold_count
    }
  end
end
