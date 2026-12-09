class PreviewPiiPurgeJob < ApplicationJob
  class PreviewOnlyOperationError < StandardError; end

  queue_as :default

  DEFAULT_RETENTION_WINDOW = 14.days

  def perform(cutoff: DEFAULT_RETENTION_WINDOW.ago, purge_all: false, env: ENV)
    verify_preview_only!(env: env)

    effective_cutoff = cutoff.is_a?(String) ? Time.zone.parse(cutoff) : cutoff
    purge_all_flag = ActiveModel::Type::Boolean.new.cast(purge_all) == true

    purged_applications_count = 0
    purged_pending_uploads_count = 0
    purged_inquiries_count = 0
    purged_consumer_accounts_count = 0
    purged_consumer_otp_challenges_count = 0
    storage_keys_to_delete = []

    ActiveRecord::Base.transaction do
      app_scope = JobApplication.includes(:job_application_documents).order(:id)
      app_scope = app_scope.where("created_at < ?", effective_cutoff) unless purge_all_flag
      applications = app_scope.lock("FOR UPDATE SKIP LOCKED").to_a

      applications.each do |application|
        storage_keys_to_delete.concat(application.job_application_documents.map(&:storage_key))
        application.destroy!
        purged_applications_count += 1
      end

      purged_pending_uploads_count =
        if purge_all_flag
          PendingUpload.delete_all
        else
          PendingUpload
            .where.not(status: "consumed")
            .where(
              "created_at < :cutoff OR expires_at < :cutoff OR (status IN ('expired', 'rejected') AND updated_at < :cutoff)",
              cutoff: effective_cutoff
            )
            .delete_all
        end

      purged_inquiries_count =
        if purge_all_flag
          Inquiry.delete_all
        else
          Inquiry.where("created_at < ?", effective_cutoff).delete_all
        end

      # Rewards consumers, in ConsumerAuthLock order: accounts (their sessions, refresh tokens and
      # challenges cascade), then per-number guards, then any remaining old challenges.
      old_accounts = purge_all_flag ? ConsumerAccount.all : ConsumerAccount.where("created_at < ?", effective_cutoff)
      cascaded_challenges = ConsumerOtpChallenge.where(consumer_account_id: old_accounts.select(:id)).count
      purged_consumer_accounts_count = old_accounts.delete_all

      if purge_all_flag
        ConsumerPhoneGuard.delete_all
      else
        ConsumerPhoneGuard.where("updated_at < ?", effective_cutoff).delete_all
      end

      remaining_challenges = purge_all_flag ? ConsumerOtpChallenge.all : ConsumerOtpChallenge.where("created_at < ?", effective_cutoff)
      purged_consumer_otp_challenges_count = cascaded_challenges + remaining_challenges.delete_all
    end

    document_purge = CareersDocumentPurger.purge(storage_keys_to_delete)
    purged_documents_count = document_purge[:deleted_count]
    failed_document_keys = document_purge[:failed_keys]

    audit_metadata = {
      purged_applications_count: purged_applications_count,
      purged_documents_count: purged_documents_count,
      purged_pending_uploads_count: purged_pending_uploads_count,
      purged_inquiries_count: purged_inquiries_count,
      purged_consumer_accounts_count: purged_consumer_accounts_count,
      purged_consumer_otp_challenges_count: purged_consumer_otp_challenges_count,
      purge_all: purge_all_flag,
      cutoff: effective_cutoff.utc.iso8601
    }
    audit_metadata[:failed_document_keys] = failed_document_keys if failed_document_keys.any?

    AuditLog.record!(
      actor: nil,
      actor_role: "system",
      action: "preview.pii_purged",
      target_type: "PreviewPiiPurge",
      target_id: purge_all_flag ? "full_wipe" : "retention_14d",
      metadata: audit_metadata
    )

    result = {
      purged_applications_count: purged_applications_count,
      purged_documents_count: purged_documents_count,
      purged_pending_uploads_count: purged_pending_uploads_count,
      purged_inquiries_count: purged_inquiries_count,
      purged_consumer_accounts_count: purged_consumer_accounts_count,
      purged_consumer_otp_challenges_count: purged_consumer_otp_challenges_count,
      purge_all: purge_all_flag
    }
    result[:failed_document_keys] = failed_document_keys if failed_document_keys.any?
    result
  end

  private

  def verify_preview_only!(env:)
    platform_mode = PlatformMode.current(env: env)
    db_marker = PlatformRuntimeMarker.first&.platform_environment

    return if platform_mode == "preview" && db_marker == "preview"

    raise PreviewOnlyOperationError,
          "Refusing preview PII purge: requires BOTH PLATFORM_MODE='preview' (got #{platform_mode.inspect}) " \
          "AND platform_runtime_markers.platform_environment='preview' (got #{db_marker.inspect})."
  end
end
