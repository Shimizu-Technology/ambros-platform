# Cancels or expires a pending pickup, refunding its points and putting the item back in stock.
# Three ways in, one path:
#   * the member cancels (POST /api/v1/rewards/redemptions/:code/cancel);
#   * staff with current.redemptions: manage cancel (POST /api/v1/admin/reward_redemptions/:id/cancel);
#   * RewardRedemptionExpiryJob expires a pickup 7 days after its window ended.
#
# Lock order, inside one transaction (the same order as RewardRedemptionCreator, so they never
# deadlock): ConsumerAuthLock for the member (advisory lock, then the consumer_accounts row), then
# the reward_redemptions row FOR UPDATE, then the reward_items row (the stock UPDATE).
#
# Only a redemption still in status 'pending_pickup' moves, and the status change itself is an
# UPDATE ... WHERE status = 'pending_pickup'. So whichever of two cancels (or a cancel and the
# expiry job) gets the row first writes the one refund ledger entry and the one stock_qty + 1; the
# other sees the new status and is refused with 409 (the job just skips it). The refund's unique
# idempotency_key and the partial unique index on (reward_redemption_id, entry_kind) back this up.
class RewardRedemptionRefund
  Result = Data.define(:redemption, :refund_entry, :balance)

  BEFORE_LOCK_EVENT = "before_lock.reward_redemption_refund".freeze
  LOCKED_EVENT = "locked.reward_redemption_refund".freeze

  def self.cancel!(redemption:, source:, staff_user: nil, request_id: nil, now: nil)
    raise ArgumentError, "source must be consumer or staff" unless %w[consumer staff].include?(source.to_s)

    run(redemption, now: now) do |locked, at|
      raise RewardRedemptionError.new(:not_cancellable) unless locked.pickup?
      raise RewardRedemptionError.new(:not_pending) unless locked.pending_pickup?

      result = refund!(locked, at, "cancelled",
                       cancelled_at: at, cancel_source: source.to_s,
                       cancelled_by_staff_user_id: staff_user&.id)
      AuditLog.record!(
        actor: staff_user,
        actor_role: staff_user ? nil : "consumer",
        action: "reward_redemption.cancelled",
        target_type: "RewardRedemption",
        target_id: locked.id,
        metadata: { source: source.to_s, refunded_points: locked.points_spent, reward_item_id: locked.reward_item_id },
        request_id: request_id
      )
      result
    end
  end

  # nil when there was nothing to do: the pickup moved on already or isn't due yet.
  def self.expire!(redemption:, now: nil)
    run(redemption, now: now) do |locked, at|
      next nil unless locked.pickup? && locked.pending_pickup? && locked.expires_at <= at

      result = refund!(locked, at, "expired", expired_at: at)
      AuditLog.record!(
        actor: nil,
        actor_role: "system",
        action: "reward_redemption.expired",
        target_type: "RewardRedemption",
        target_id: locked.id,
        metadata: { refunded_points: locked.points_spent, reward_item_id: locked.reward_item_id }
      )
      result
    end
  end

  def self.run(redemption, now:)
    account = ConsumerAccount.find_by(id: redemption.consumer_account_id)
    raise RewardRedemptionError.new(:redemption_not_found) if account.nil?

    ActiveSupport::Notifications.instrument(BEFORE_LOCK_EVENT, reward_redemption_id: redemption.id)
    ConsumerAuthLock.for_account(account, now: now) do |_locked_account, _account_locked_at|
      locked = RewardRedemption.lock.find_by(id: redemption.id)
      raise RewardRedemptionError.new(:redemption_not_found) if locked.nil?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_redemption_id: redemption.id)
      yield locked, now || Time.current
    end
  end
  private_class_method :run

  def self.refund!(locked, at, status, **changes)
    entry = RewardLedgerEntry.create!(
      consumer_account_id: locked.consumer_account_id,
      entry_kind: "redemption_refund",
      delta_points: locked.points_spent,
      idempotency_key: RewardLedgerEntry.redemption_refund_key(locked.id),
      reward_redemption: locked,
      reason: "#{status == 'expired' ? 'Expired' : 'Cancelled'} pickup #{locked.confirmation_code}",
      created_at: at
    )
    moved = RewardRedemption.where(id: locked.id, status: "pending_pickup")
                            .update_all(changes.merge(status: status, refunded_ledger_entry_id: entry.id, updated_at: at))
    # Unreachable while the row lock is held; refuse rather than refund twice if it ever happens.
    raise RewardRedemptionError.new(:not_pending) unless moved == 1

    RewardItem.where(id: locked.reward_item_id).update_all([ "stock_qty = stock_qty + 1, updated_at = ?", at ])
    Result.new(
      redemption: locked.reload,
      refund_entry: entry,
      balance: RewardLedgerEntry.balance_for(locked.consumer_account_id)
    )
  end
  private_class_method :refund!
end
