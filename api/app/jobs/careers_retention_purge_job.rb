class CareersRetentionPurgeJob < ApplicationJob
  queue_as :default

  # Optional extra hook invoked per purged application before row destruction.
  class_attribute :attachment_cleanup_hook, default: nil

  STALE_PENDING_UPLOAD_WINDOW = 24.hours

  def perform(as_of: Time.current, attachment_cleaner: nil)
    cutoff = as_of.is_a?(String) ? Time.zone.parse(as_of) : as_of
    stale_pending_cutoff = cutoff - STALE_PENDING_UPLOAD_WINDOW
    cleaner = attachment_cleaner || self.class.attachment_cleanup_hook

    purged_count = 0
    purged_pending_uploads_count = 0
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

        cleaner&.call(application)
        application.destroy!
        purged_count += 1
      end

      purged_pending_uploads_count = PendingUpload
                                       .where.not(status: "consumed")
                                       .where(
                                         "expires_at < ? OR (status IN ('expired', 'rejected') AND updated_at < ?)",
                                         stale_pending_cutoff,
                                         stale_pending_cutoff
                                       )
                                       .delete_all
    end

    # Delete private S3 objects only after the DB purge transaction commits,
    # rescuing per-key errors so one S3 failure never aborts remaining deletions.
    document_purge = CareersDocumentPurger.purge(storage_keys_to_delete)
    purged_documents_count = document_purge[:deleted_count]
    failed_document_keys = document_purge[:failed_keys]

    audit_metadata = {
      purged_count: purged_count,
      purged_documents_count: purged_documents_count,
      purged_pending_uploads_count: purged_pending_uploads_count,
      skipped_legal_hold_count: skipped_legal_hold_count,
      as_of: cutoff.utc.iso8601
    }
    audit_metadata[:failed_document_keys] = failed_document_keys if failed_document_keys.any?

    AuditLog.record!(
      actor: nil,
      actor_role: "system",
      action: "careers.retention_purge",
      target_type: "JobApplication",
      target_id: "batch",
      metadata: audit_metadata
    )

    result = {
      purged_count: purged_count,
      purged_documents_count: purged_documents_count,
      purged_pending_uploads_count: purged_pending_uploads_count,
      skipped_legal_hold_count: skipped_legal_hold_count
    }
    result[:failed_document_keys] = failed_document_keys if failed_document_keys.any?
    result
  end
end
