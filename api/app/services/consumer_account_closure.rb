# Account closure (DELETE /api/v1/rewards/me). One transaction under ConsumerAuthLock: cancel every
# waiting pickup (points back, item back in stock), revoke every session, delete every challenge,
# anonymize the row and write the PII-free audit entry. A second closure that was waiting on the
# lock sees the closed row and does nothing.
#
# The pickups go through RewardRedemptionRefund.cancel! (source "consumer", the member's own
# cancel), the one refund path, so each writes its single refund entry and its stock + 1 exactly as
# a cancel from the app would. Its locks nest inside this one: the same advisory lock and account
# row (already held by this transaction), then each redemption row, then the item row, the order
# every redemption path uses. A pickup the desk handed over first is no longer pending and is left
# alone. Raffle entries aren't pickups and stay as they are.
class ConsumerAccountClosure
  def self.call(account:, request_id: nil, now: nil)
    ConsumerAuthLock.for_account(account, now: now) do |locked, at|
      next :already_closed if locked.nil? || locked.closed?

      cancelled = cancel_waiting_pickups!(locked, at, request_id)
      locked.consumer_sessions.where(revoked_at: nil)
            .update_all(revoked_at: at, revoked_reason: "account_closed", updated_at: at)
      locked.consumer_otp_challenges.delete_all
      locked.anonymize!(at: at)
      AuditLog.record!(
        actor: nil,
        actor_role: "consumer",
        action: "consumer.account_closed",
        target_type: "ConsumerAccount",
        target_id: locked.id,
        metadata: { cancelled_pickups: cancelled },
        request_id: request_id
      )
      :closed
    end
  end

  # Returns how many it cancelled.
  #
  # Ordered by item, then id: each refund puts its item back (an UPDATE that holds the item row until
  # this transaction ends), so two closures whose pickups share items must take those item rows in
  # the same order, whatever order the pickups were booked in, or each could hold the row the other
  # waits for. A closed account has few pickups, so they're read in one go (find_each would force
  # ORDER BY id).
  def self.cancel_waiting_pickups!(account, at, request_id)
    count = 0
    RewardRedemption.where(consumer_account_id: account.id, kind: "pickup", status: "pending_pickup")
                    .order(:reward_item_id, :id).to_a.each do |redemption|
      RewardRedemptionRefund.cancel!(redemption: redemption, source: "consumer", request_id: request_id, now: at)
      count += 1
    end
    count
  end
  private_class_method :cancel_waiting_pickups!
end
