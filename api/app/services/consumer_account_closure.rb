# Account closure: the member's own (DELETE /api/v1/rewards/me) or, since slice M2, staff closing
# it for them (POST /api/v1/admin/members/:id/close, current.member_accounts). One transaction
# under ConsumerAuthLock: cancel every waiting pickup (points back, item back in stock), revoke
# every session, delete every challenge, opt the phone and email out of marketing (slice N2),
# anonymize the row and write the PII-free audit entry. A second closure that was waiting on the
# lock sees the closed row and does nothing.
#
# The pickups go through RewardRedemptionRefund.cancel! (source "consumer" for the member's own
# closure, "staff" with the staff member when staff close it), the one refund path, so each writes
# its single refund entry and its stock + 1 exactly as any other cancel would. Its locks nest inside
# this one: the same advisory lock and account row (already held by this transaction), then each
# redemption row, then the item row, the order every redemption path uses. A pickup the desk
# handed over first is no longer pending and is left alone. Raffle entries aren't pickups and stay
# as they are.
class ConsumerAccountClosure
  def self.call(account:, staff_user: nil, request_id: nil, now: nil)
    ConsumerAuthLock.for_account(account, now: now) do |locked, at|
      next :already_closed if locked.nil? || locked.closed?
      # Staff close an account they can see: a member who finished signing up.
      next :not_found if staff_user && !(locked.active? || locked.suspended?)
      # The member's own closure only while active: a request that passed sign-in just before
      # staff paused the account must not close it (that would free the number to sign up again).
      raise ConsumerAuthError.new(:invalid_consumer_token) if staff_user.nil? && !locked.active?

      cancelled = cancel_waiting_pickups!(locked, at, request_id, staff_user: staff_user)
      locked.consumer_sessions.where(revoked_at: nil)
            .update_all(revoked_at: at, revoked_reason: "account_closed", updated_at: at)
      locked.consumer_otp_challenges.delete_all
      # Slice N2: the phone and email stay suppressed after the row forgets them.
      ConsentRecorder.record_closure!(account: locked, source: staff_user ? "staff" : "preferences", at: at)
      # Slice N3: nothing waiting to be told about.
      NotifyInterest.active.where(consumer_account_id: locked.id)
                    .update_all(cancelled_at: at, cancel_reason: "account_closed", updated_at: at)
      locked.anonymize!(at: at)
      AuditLog.record!(
        actor: staff_user,
        actor_role: staff_user ? nil : "consumer",
        action: staff_user ? "member.account_closed" : "consumer.account_closed",
        target_type: "ConsumerAccount",
        target_id: locked.id,
        metadata: { cancelled_pickups: cancelled },
        request_id: request_id
      )
      :closed
    end
  end

  # Cancels the member's waiting pickups and returns how many. Call only inside
  # ConsumerAuthLock.for_account for this account (closure, and a staff pause that asks for it).
  #
  # Ordered by item, then id: each refund puts its item back (an UPDATE that holds the item row until
  # this transaction ends), so two closures whose pickups share items must take those item rows in
  # the same order, whatever order the pickups were booked in, or each could hold the row the other
  # waits for. A closed account has few pickups, so they're read in one go (find_each would force
  # ORDER BY id).
  def self.cancel_waiting_pickups!(account, at, request_id, staff_user: nil)
    count = 0
    RewardRedemption.where(consumer_account_id: account.id, kind: "pickup", status: "pending_pickup")
                    .order(:reward_item_id, :id).to_a.each do |redemption|
      RewardRedemptionRefund.cancel!(redemption: redemption, source: staff_user ? "staff" : "consumer",
                                     staff_user: staff_user, request_id: request_id, now: at)
      count += 1
    end
    count
  end
end
