# Cancels, no-shows or expires a pending pickup, refunding its points and putting the item back in
# stock. Four ways in, one path:
#   * the member cancels (POST /api/v1/rewards/redemptions/:code/cancel);
#   * staff with current.redemptions: manage cancel (POST /api/v1/admin/reward_redemptions/:id/cancel);
#   * pickup desk staff mark a no-show (RewardPickupDesk.no_show!, p2.07);
#   * RewardRedemptionExpiryJob expires a pickup 7 days after its window ended.
#
# RewardPickupDesk.fulfill! takes the same locks (.with_lock), so a hand-over and any of these never
# both win.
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
#
# Slice D1 adds two cases on the same path:
#   * cancel_drawing_entry! refunds one entry of a called-off drawing (RewardDrawingCallOff): only
#     while status = 'entered', the same single refund ledger entry, and no stock (entries take none);
#   * a winner's prize pickup cost nothing, so a cancel, no-show or expiry of one just closes it: no
#     ledger entry and no stock back. The winner can then book again until the claim date.
class RewardRedemptionRefund
  Result = Data.define(:redemption, :refund_entry, :balance)

  REFUND_REASON = { "cancelled" => "Cancelled", "expired" => "Expired", "no_show" => "No-show" }.freeze
  DRAWING_REFUND_REASON = "Drawing called off".freeze

  BEFORE_LOCK_EVENT = "before_lock.reward_redemption_refund".freeze
  LOCKED_EVENT = "locked.reward_redemption_refund".freeze
  # Fired once the item's stock is back, while its row lock is still held (the race specs use it).
  STOCK_RETURNED_EVENT = "stock_returned.reward_redemption_refund".freeze

  # before_window_start: the member's own Cancel in the app (slice R4), allowed only until the visit
  # window starts, read under the lock. Account closure and staff cancels pass false.
  def self.cancel!(redemption:, source:, staff_user: nil, request_id: nil, now: nil, before_window_start: false)
    raise ArgumentError, "source must be consumer or staff" unless %w[consumer staff].include?(source.to_s)

    run(redemption, now: now) do |locked, at, locked_account|
      # The member's own cancel only while the account is active, read under the lock: a request
      # that passed sign-in just before staff paused or closed the account is refused (slice M2).
      if source.to_s == "consumer" && !locked_account&.active?
        raise ConsumerAuthError.new(:invalid_consumer_token)
      end
      raise RewardRedemptionError.new(:not_cancellable) unless locked.pickup?
      raise RewardRedemptionError.new(:not_pending) unless locked.pending_pickup?
      raise RewardRedemptionError.new(:visit_started) if before_window_start && locked.window_started?(at)

      result = refund!(locked, at, "cancelled",
                       cancelled_at: at, cancel_source: source.to_s,
                       cancelled_by_staff_user_id: staff_user&.id)
      AuditLog.record!(
        actor: staff_user,
        actor_role: staff_user ? nil : "consumer",
        action: "reward_redemption.cancelled",
        target_type: "RewardRedemption",
        target_id: locked.id,
        metadata: { source: source.to_s, refunded_points: refunded_points(locked), reward_item_id: locked.reward_item_id },
        request_id: request_id
      )
      result
    end
  end

  # nil when there was nothing to do: the pickup moved on already or isn't due yet, or missed visits
  # keep their points (StoreVisitRules "hold", slice R4: staff rebook them or give the points back;
  # read under the lock).
  def self.expire!(redemption:, now: nil)
    run(redemption, now: now) do |locked, at|
      # Slice R4: read under the lock, so a switch to "hold" saved meanwhile is honored.
      next nil if StoreVisitRules.current.hold_missed?
      next nil unless locked.pickup? && locked.pending_pickup? && locked.expires_at <= at

      result = refund!(locked, at, "expired", expired_at: at)
      AuditLog.record!(
        actor: nil,
        actor_role: "system",
        action: "reward_redemption.expired",
        target_type: "RewardRedemption",
        target_id: locked.id,
        metadata: { refunded_points: refunded_points(locked), reward_item_id: locked.reward_item_id }
      )
      result
    end
  end

  # One entry of a called-off drawing: 'entered' to 'cancelled' with its points back, under the
  # member's lock. nil when it was already cancelled (a retry of the call-off), so running it twice
  # never refunds twice. Audited once per drawing by RewardDrawingCallOff, not per entry.
  def self.cancel_drawing_entry!(redemption:, staff_user:, now: nil)
    run(redemption, now: now) do |locked, at|
      raise RewardRedemptionError.new(:not_cancellable) unless locked.kind == "raffle_entry"
      next nil unless locked.status == "entered"

      refund!(locked, at, "cancelled", from: "entered", cancelled_at: at, cancel_source: "staff",
                                       cancelled_by_staff_user_id: staff_user&.id)
    end
  end

  # What the audit entry and the desk say came back: nothing for a prize pickup.
  def self.refunded_points(redemption)
    redemption.prize? ? nil : redemption.points_spent
  end

  # Called by RewardPickupDesk.no_show! inside .with_lock, after its checks (status, window,
  # idempotency key). Refunds exactly like a cancel.
  def self.no_show_refund!(locked, at, staff_user:, action_key:)
    refund!(locked, at, "no_show", no_show_at: at, no_show_by_staff_user_id: staff_user&.id, staff_action_key: action_key)
  end

  # The one lock order for every state change on a redemption: the member's ConsumerAuthLock, then
  # the redemption row FOR UPDATE. Yields the locked row and the time read after the locks.
  def self.with_lock(redemption, now: nil, &block)
    run(redemption, now: now, &block)
  end

  def self.run(redemption, now:)
    account = ConsumerAccount.find_by(id: redemption.consumer_account_id)
    raise RewardRedemptionError.new(:redemption_not_found) if account.nil?

    ActiveSupport::Notifications.instrument(BEFORE_LOCK_EVENT, reward_redemption_id: redemption.id)
    ConsumerAuthLock.for_account(account, now: now) do |locked_account, _account_locked_at|
      locked = RewardRedemption.lock.find_by(id: redemption.id)
      raise RewardRedemptionError.new(:redemption_not_found) if locked.nil?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_redemption_id: redemption.id)
      yield locked, now || Time.current, locked_account
    end
  end
  private_class_method :run

  # from: the status the row must still have. A prize pickup (no points) writes no ledger entry
  # and returns no stock; a drawing entry returns no stock either.
  def self.refund!(locked, at, status, from: "pending_pickup", **changes)
    entry = nil
    unless locked.prize?
      reason = from == "entered" ? DRAWING_REFUND_REASON : "#{REFUND_REASON.fetch(status)} pickup"
      entry = RewardLedgerEntry.create!(
        consumer_account_id: locked.consumer_account_id,
        entry_kind: "redemption_refund",
        delta_points: locked.points_spent,
        idempotency_key: RewardLedgerEntry.redemption_refund_key(locked.id),
        reward_redemption: locked,
        reason: "#{reason} #{locked.confirmation_code}",
        created_at: at
      )
    end
    moved = RewardRedemption.where(id: locked.id, status: from)
                            .update_all(changes.merge(status: status, refunded_ledger_entry_id: entry&.id, updated_at: at))
    # Unreachable while the row lock is held; refuse rather than refund twice if it ever happens.
    raise RewardRedemptionError.new(:not_pending) unless moved == 1

    if locked.pickup? && !locked.prize?
      RewardItem.where(id: locked.reward_item_id).update_all([ "stock_qty = stock_qty + 1, updated_at = ?", at ])
      ActiveSupport::Notifications.instrument(STOCK_RETURNED_EVENT, reward_item_id: locked.reward_item_id,
                                                                    reward_redemption_id: locked.id)
    end
    Result.new(
      redemption: locked.reload,
      refund_entry: entry,
      balance: RewardLedgerEntry.balance_for(locked.consumer_account_id)
    )
  end
  private_class_method :refund!
end
