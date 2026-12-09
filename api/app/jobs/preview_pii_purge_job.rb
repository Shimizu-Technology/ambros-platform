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
    purged_reward_ledger_entries_count = 0
    reset_reward_qr_codes_count = 0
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

      # Rewards consumers, in ConsumerAuthLock order. First claim the account rows (FOR UPDATE, id
      # order): a request already holding one finishes first, and none can add a challenge to a
      # claimed account afterwards, so the counts below are exact and an overlapping purge run
      # waits instead of double-counting. Then per-number guards, then challenges (counted as they
      # are deleted), then the claimed accounts (sessions and refresh tokens cascade).
      old_accounts = purge_all_flag ? ConsumerAccount.all : ConsumerAccount.where("created_at < ?", effective_cutoff)
      claimed_account_ids = old_accounts.order(:id).lock("FOR UPDATE").pluck(:id)

      if purge_all_flag
        ConsumerPhoneGuard.delete_all
      else
        ConsumerPhoneGuard.where("updated_at < ?", effective_cutoff).delete_all
      end

      old_challenges = purge_all_flag ? ConsumerOtpChallenge.all : ConsumerOtpChallenge.where("created_at < ?", effective_cutoff)
      purged_consumer_otp_challenges_count =
        ConsumerOtpChallenge.where(consumer_account_id: claimed_account_ids).delete_all + old_challenges.delete_all

      # Rewards points. The ledger and code claims are append-only in the database; this
      # transaction opens their purge window (the triggers also require the preview marker). The
      # purged accounts' ledger entries go, and their printed demo cards are reset (both
      # claimed_by_consumer_id and claimed_at cleared) so the same cards can be scanned again at
      # the next demo. A full wipe resets every claimed card. Batches and codes themselves are
      # never deleted here: the printed sheets keep working.
      RewardLedgerEntry.allow_purge_in_current_transaction!
      purged_reward_ledger_entries_count =
        if purge_all_flag
          RewardLedgerEntry.delete_all
        else
          RewardLedgerEntry.where(consumer_account_id: claimed_account_ids).delete_all
        end

      claimed_codes = RewardQrCode.where.not(claimed_at: nil)
      claimed_codes = claimed_codes.where(claimed_by_consumer_id: claimed_account_ids) unless purge_all_flag
      reset_reward_qr_codes_count =
        claimed_codes.update_all(claimed_by_consumer_id: nil, claimed_at: nil, updated_at: Time.current)

      purged_consumer_accounts_count = ConsumerAccount.where(id: claimed_account_ids).delete_all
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
      purged_reward_ledger_entries_count: purged_reward_ledger_entries_count,
      reset_reward_qr_codes_count: reset_reward_qr_codes_count,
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
      purged_reward_ledger_entries_count: purged_reward_ledger_entries_count,
      reset_reward_qr_codes_count: reset_reward_qr_codes_count,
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
