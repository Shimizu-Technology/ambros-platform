# Voids a Rewards QR batch: every unclaimed card then answers 410; points already claimed stay.
# The batch row is locked first and the voided check runs under that lock, so two staff voiding
# at once produce one void and one audit row. Returns true when this call voided the batch.
# Its card file, downloaded or not, is deleted right after (RewardQrPrintPurgeJob; the hourly run
# is the backstop if that enqueue fails).
class RewardQrBatchVoider
  # Fired before and after the row lock; the race spec uses them to prove two voids overlapped.
  BEFORE_LOCK_EVENT = "before_lock.reward_qr_batch_void".freeze
  LOCKED_EVENT = "locked.reward_qr_batch_void".freeze

  def self.call(batch:, staff_user:, request_id: nil)
    ActiveSupport::Notifications.instrument(BEFORE_LOCK_EVENT, reward_qr_batch_id: batch.id)
    voided = ActiveRecord::Base.transaction do
      batch.lock!
      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_qr_batch_id: batch.id)
      next false if batch.voided?

      batch.update!(voided_at: Time.current, voided_by_staff_user: staff_user)
      AuditLog.record!(
        actor: staff_user,
        action: "reward_qr_batch.voided",
        target_type: "RewardQrBatch",
        target_id: batch.id,
        metadata: { public_reference: batch.public_reference, brand_id: batch.brand_id },
        request_id: request_id
      )
      true
    end
    RewardQrPrintPurgeJob.enqueue_soon if voided
    voided
  end
end
