class CareersRetentionPurgeJob < ApplicationJob
  queue_as :default

  # Optional extra hook invoked per purged application before row destruction.
  class_attribute :attachment_cleanup_hook, default: nil

  def perform(as_of: Time.current, attachment_cleaner: nil)
    cutoff = as_of.is_a?(String) ? Time.zone.parse(as_of) : as_of
    cleaner = attachment_cleaner || self.class.attachment_cleanup_hook

    purged_count = 0
    purged_documents_count = 0
    skipped_legal_hold_count = 0
    storage_keys_to_delete = []

    ActiveRecord::Base.transaction do
      expired = JobApplication
                  .expired_for_purge(at: cutoff)
                  .includes(:job_application_documents)
                  .order(:id)
                  .lock("FOR UPDATE SKIP LOCKED")
                  .to_a

      skipped_legal_hold_count = JobApplication.expired_on_legal_hold(at: cutoff).count

      expired.each do |application|
        next if application.legal_hold_at.present? || application.retain_until > cutoff

        doc_keys = application.job_application_documents.map(&:storage_key)
        storage_keys_to_delete.concat(doc_keys)
        purged_documents_count += doc_keys.size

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
          purged_documents_count: purged_documents_count,
          skipped_legal_hold_count: skipped_legal_hold_count,
          as_of: cutoff.utc.iso8601
        }
      )
    end

    # Delete private S3 objects only after the DB purge + audit transaction commits.
    storage_keys_to_delete.each do |key|
      PrivateDocumentStorage.delete_object(key: key)
    end

    {
      purged_count: purged_count,
      purged_documents_count: purged_documents_count,
      skipped_legal_hold_count: skipped_legal_hold_count
    }
  end
end
