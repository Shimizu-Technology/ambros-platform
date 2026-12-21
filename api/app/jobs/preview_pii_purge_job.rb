class PreviewPiiPurgeJob < ApplicationJob
  class PreviewOnlyOperationError < StandardError; end

  queue_as :default

  DEFAULT_RETENTION_WINDOW = 14.days
  # Fired inside the purge transaction after the ledger delete and before the card reset (the code
  # rows are already locked). The concurrency spec uses it to race a claim against a full wipe.
  LEDGER_PURGED_EVENT = "ledger_purged.preview_pii_purge".freeze
  # Fired right after the code rows are locked, before the ledger delete.
  CODES_LOCKED_EVENT = "codes_locked.preview_pii_purge".freeze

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
    purged_reward_redemptions_count = 0
    purged_consent_events_count = 0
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
      # waits instead of double-counting. Then per-number and per-address guards, then challenges (counted as they
      # are deleted), then the claimed accounts (sessions and refresh tokens cascade).
      old_accounts = purge_all_flag ? ConsumerAccount.all : ConsumerAccount.where("created_at < ?", effective_cutoff)
      claimed_account_ids = old_accounts.order(:id).lock("FOR UPDATE").pluck(:id)

      [ ConsumerPhoneGuard, ConsumerEmailGuard ].each do |guard|
        purge_all_flag ? guard.delete_all : guard.where("updated_at < ?", effective_cutoff).delete_all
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
      #
      # Code rows are locked (FOR UPDATE, id order) BEFORE the ledger delete, the same row lock a
      # claim takes. On a full wipe that is every code, so a claim by a member who joined after
      # the account snapshot either finished first (and its ledger row and card are swept below)
      # or waits and then claims a freshly reset card: a claim can never commit between the ledger
      # delete and the reset and leave a ledger row for a card that reads unclaimed.
      #
      # The ledger delete is scoped to what this run owns: the purged accounts' entries, entries
      # for the locked (and about to be reset) codes, and, on a full wipe, entries that reference
      # no code. A card from a batch created after the code snapshot, claimed by a member who
      # joined after the account snapshot, keeps both its claim and its ledger row.
      RewardLedgerEntry.allow_purge_in_current_transaction!(env: env)
      code_scope = purge_all_flag ? RewardQrCode.all : RewardQrCode.where(claimed_by_consumer_id: claimed_account_ids)
      locked_code_ids = code_scope.order(:id).lock("FOR UPDATE").pluck(:id)
      ActiveSupport::Notifications.instrument(CODES_LOCKED_EVENT, locked_reward_qr_code_count: locked_code_ids.size)

      # Rewards shop redemptions of the purged accounts (p2.06). Locked after the accounts (the
      # order a redemption or cancel takes), a still-pending pickup gives its item back to stock,
      # and the refund link is cleared so the ledger rows can go before the redemptions do (the two
      # tables reference each other).
      redemption_scope = RewardRedemption.where(consumer_account_id: claimed_account_ids)
      redemption_scope.order(:id).lock("FOR UPDATE").pluck(:id)
      # Slice D1: their drawing wins. A prize pickup (free: no ledger rows, no stock) and the win
      # point at each other, so the prize pickups go first. Then every link into these wins (from a
      # kept member's redraw, or from one of these wins to another, however long the chain) is
      # cleared, then the wins go. The drawing stays drawn (reward_items.drawing_drawn_at).
      winner_ids = RewardDrawingWinner.where(consumer_account_id: claimed_account_ids).pluck(:id)
      purged_reward_redemptions_count += RewardRedemption.where(reward_drawing_winner_id: winner_ids).delete_all
      # p2.08: their "You won" emails (ids only, but no use without the win).
      NotificationDelivery.where(alert_kind: "drawing_winner", subject_id: winner_ids).delete_all
      RewardDrawingWinner.where(replaces_winner_id: winner_ids).update_all(replaces_winner_id: nil)
      RewardDrawingWinner.where(id: winner_ids).delete_all
      redemption_scope.pending_pickup.group(:reward_item_id).count.sort.each do |item_id, pending|
        RewardItem.where(id: item_id).update_all([ "stock_qty = stock_qty + ?", pending ])
      end
      redemption_scope.where.not(refunded_ledger_entry_id: nil).update_all(refunded_ledger_entry_id: nil)

      ledger_scope = RewardLedgerEntry.where(consumer_account_id: claimed_account_ids)
                                      .or(RewardLedgerEntry.where(reward_qr_code_id: locked_code_ids))
      # Delete both encrypted legacy identifiers with the claimed account. Keep the
      # opening balance and identity together for accounts added after the snapshot.
      RewardImportMember.where(consumer_account_id: claimed_account_ids).delete_all
      # Redemption entries stay with their redemption: only the purged accounts' go (above).
      ledger_scope = ledger_scope.or(RewardLedgerEntry.where(reward_qr_code_id: nil, reward_redemption_id: nil, import_batch_id: nil)) if purge_all_flag
      purged_reward_ledger_entries_count = ledger_scope.delete_all
      ActiveSupport::Notifications.instrument(LEDGER_PURGED_EVENT, locked_reward_qr_code_count: locked_code_ids.size)

      reset_reward_qr_codes_count =
        RewardQrCode.where(id: locked_code_ids).where.not(claimed_at: nil)
                    .update_all(claimed_by_consumer_id: nil, claimed_at: nil, updated_at: Time.current)

      purged_reward_redemptions_count += redemption_scope.delete_all
      # Slice N2: the purged accounts' consent rows (a full wipe takes every row, orphans included).
      # Append-only like the ledger, so inside its own purge window, which the trigger honours only
      # on a preview, development or test database.
      ConsentEvent.allow_purge_in_current_transaction!(env: env)
      consent_scope = purge_all_flag ? ConsentEvent.all : ConsentEvent.where(consumer_account_id: claimed_account_ids)
      purged_consent_events_count = consent_scope.delete_all
      # Slice N3: the accounts' Notify me rows (their foreign key would block the delete) and the
      # member emails filed under them or the accounts (ids only, but no use without the account).
      interest_ids = NotifyInterest.where(consumer_account_id: claimed_account_ids).pluck(:id)
      NotificationDelivery.where(alert_kind: "notify_me", subject_id: interest_ids)
                          .or(NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: claimed_account_ids))
                          .delete_all
      NotifyInterest.where(id: interest_ids).delete_all
      # Slice N4: campaign copies and list entries name the member by id only, but must go first.
      EmailCampaignRecipient.where(consumer_account_id: claimed_account_ids).delete_all
      MemberListEntry.where(consumer_account_id: claimed_account_ids).delete_all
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
      purged_reward_redemptions_count: purged_reward_redemptions_count,
      purged_consent_events_count: purged_consent_events_count,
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
      purged_reward_redemptions_count: purged_reward_redemptions_count,
      purged_consent_events_count: purged_consent_events_count,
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
