# "Call off and refund" a prize drawing (slice D1, A8 step 2): staff only (current.redemptions:
# manage), audited once per run.
#
# Step 1, under the reward_items row FOR UPDATE: mark the drawing called off (once; who and when)
# and hide it from the shop. Every entry, draw and prize booking checks this, and the creator and
# the draw read it under this same item lock, so once it commits no new entry or draw can start.
# An entry that held the item lock first has committed by then, so step 2 sees it.
#
# Step 2, one member at a time, each under that member's ConsumerAuthLock (the order every points
# write takes, so this never deadlocks with a redemption, cancel or adjustment):
#   * each 'entered' entry moves to 'cancelled' with its points refunded through
#     RewardRedemptionRefund.cancel_drawing_entry! (one redemption_refund ledger entry, keyed per
#     entry, so it can't be written twice);
#   * each current winner becomes 'void', and a waiting prize pickup is cancelled (it cost nothing).
#
# Idempotent: running it again (a retry, or two staff at once) finds the drawing already called off
# and only finishes what is left; an entry already cancelled is skipped. Refused once any prize has
# been picked up: that drawing really happened.
class RewardDrawingCallOff
  Result = Data.define(:item, :refunded_entries, :refunded_points, :voided_winners, :already_called_off)

  # Fired after step 1 commits (the race specs use it).
  CALLED_OFF_EVENT = "called_off.reward_drawing_call_off".freeze

  def self.call!(item:, staff_user:, request_id: nil, now: nil)
    already = false
    locked = RewardItem.transaction do
      row = RewardItem.lock.find_by(id: item.id)
      raise RewardRedemptionError.new(:drawing_not_found) unless row&.raffle?

      if RewardRedemption.where(reward_item_id: row.id, status: "fulfilled").where.not(reward_drawing_winner_id: nil).exists?
        raise RewardRedemptionError.new(:prize_collected, message: "A prize from this drawing was already picked up, so it can't be called off.")
      end

      if row.drawing_called_off?
        already = true
      else
        at = now || Time.current
        RewardItem.where(id: row.id).update_all(drawing_called_off_at: at, drawing_called_off_by_staff_user_id: staff_user&.id,
                                                active: false, updated_at: at)
      end
      row
    end
    ActiveSupport::Notifications.instrument(CALLED_OFF_EVENT, reward_item_id: locked.id)

    refunded_entries = 0
    refunded_points = 0
    entries = RewardRedemption.where(reward_item_id: locked.id, kind: "raffle_entry", status: "entered").order(:id).to_a
    entries.each do |entry|
      result = RewardRedemptionRefund.cancel_drawing_entry!(redemption: entry, staff_user: staff_user, now: now)
      next if result.nil?

      refunded_entries += 1
      refunded_points += result.refund_entry.delta_points
    end

    voided = 0
    RewardDrawingWinner.where(reward_item_id: locked.id, status: "won").order(:id).each do |winner|
      voided += 1 if void_winner!(winner, staff_user: staff_user, request_id: request_id, now: now)
    end

    item_after = RewardItem.find(locked.id)
    if !already || refunded_entries.positive? || voided.positive?
      AuditLog.record!(
        actor: staff_user,
        action: "reward_drawing.called_off",
        target_type: "RewardItem",
        target_id: locked.id,
        metadata: { reward_item_id: locked.id, refunded_entries: refunded_entries, refunded_points: refunded_points,
                    voided_winners: voided, finished_earlier_run: already },
        request_id: request_id
      )
    end
    Result.new(item: item_after, refunded_entries: refunded_entries, refunded_points: refunded_points,
               voided_winners: voided, already_called_off: already)
  end

  # Under the winner's member lock, then their row: the same order as a prize booking and a redraw.
  def self.void_winner!(winner, staff_user:, request_id:, now:)
    account = ConsumerAccount.find_by(id: winner.consumer_account_id)
    return false if account.nil?

    ConsumerAuthLock.for_account(account, now: now) do |_locked_account, at|
      row = RewardDrawingWinner.lock.find_by(id: winner.id)
      next false unless row&.won?

      live = row.live_prize_pickup
      # Handed over at the desk while this ran: that win stands.
      next false if live&.status == "fulfilled"

      RewardRedemptionRefund.cancel!(redemption: live, source: "staff", staff_user: staff_user, request_id: request_id, now: at) if live
      row.update!(status: "void", voided_at: at)
      true
    end
  end
  private_class_method :void_winner!
end
