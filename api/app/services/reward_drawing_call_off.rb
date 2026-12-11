# "Call off and refund" a prize drawing (slice D1, A8 step 2): staff only (current.redemptions:
# manage).
#
# Step 1, under the reward_items row FOR UPDATE: refuse if a prize was already handed over;
# otherwise mark the drawing called off (once; who and when), hide it from the shop, and write the
# activity log entry with what is to be refunded, all in one transaction. Every entry, draw, prize
# booking and prize hand-over checks the flag under this same item row (the creator and the draw
# FOR UPDATE, a prize booking and the desk FOR SHARE), so once it commits none of them can start,
# and one that held the row first has committed by then and step 2 or 3 sees it.
#
# Step 2, each current winner under their ConsumerAuthLock: the win becomes 'void' and a waiting
# prize pickup is cancelled (it cost nothing). Done before the refunds, so a winner never keeps a
# prize while the entries are refunded.
#
# Step 3, each 'entered' entry under its member's ConsumerAuthLock (the order every points write
# takes): 'cancelled' with its points back through RewardRedemptionRefund.cancel_drawing_entry!
# (one redemption_refund ledger entry, keyed per entry, so never twice).
#
# Resumable and idempotent: a later run (a retry, a second staff member, or RewardDrawingCallOffJob
# finishing a big drawing in batches) finds the drawing called off and only does what is left.
# `limit` caps how many entries one run refunds; `remaining_entries` says how many are left.
class RewardDrawingCallOff
  Result = Data.define(:item, :refunded_entries, :refunded_points, :voided_winners, :already_called_off,
                       :remaining_entries)

  # Fired with the item row held in step 1, and after step 1 commits (the race specs use them).
  LOCKED_EVENT = "locked.reward_drawing_call_off".freeze
  CALLED_OFF_EVENT = "called_off.reward_drawing_call_off".freeze
  # Entries one web request refunds before handing the rest to RewardDrawingCallOffJob.
  REQUEST_BATCH = 300

  def self.call!(item:, staff_user:, request_id: nil, now: nil, limit: nil)
    already = false
    locked = RewardItem.transaction do
      row = RewardItem.lock.find_by(id: item.id)
      raise RewardRedemptionError.new(:drawing_not_found) unless row&.raffle?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_item_id: row.id)
      if row.drawing_called_off?
        already = true
      else
        if RewardRedemption.where(reward_item_id: row.id, status: "fulfilled").where.not(reward_drawing_winner_id: nil).exists?
          raise RewardRedemptionError.new(:prize_collected, message: "A prize from this drawing was already picked up, so it can't be called off.")
        end

        at = now || Time.current
        RewardItem.where(id: row.id).update_all(drawing_called_off_at: at, drawing_called_off_by_staff_user_id: staff_user&.id,
                                                active: false, updated_at: at)
        open_entries = entered_scope(row.id)
        AuditLog.record!(
          actor: staff_user,
          action: "reward_drawing.called_off",
          target_type: "RewardItem",
          target_id: row.id,
          metadata: { reward_item_id: row.id, refunded_entries: open_entries.sum(:entries),
                      refunded_points: open_entries.sum(:points_spent),
                      current_winners: RewardDrawingWinner.where(reward_item_id: row.id, status: "won").count },
          request_id: request_id
        )
      end
      row
    end
    ActiveSupport::Notifications.instrument(CALLED_OFF_EVENT, reward_item_id: locked.id)

    voided = 0
    RewardDrawingWinner.where(reward_item_id: locked.id, status: "won").order(:id).each do |winner|
      voided += 1 if void_winner!(winner, staff_user: staff_user, request_id: request_id, now: now)
    end

    refunded_entries = 0
    refunded_points = 0
    scope = entered_scope(locked.id).order(:id)
    scope = scope.limit(limit) if limit
    scope.to_a.each do |entry|
      result = RewardRedemptionRefund.cancel_drawing_entry!(redemption: entry, staff_user: staff_user, now: now)
      next if result.nil?

      refunded_entries += result.redemption.entries
      refunded_points += result.refund_entry.delta_points
    end

    Result.new(item: RewardItem.find(locked.id), refunded_entries: refunded_entries, refunded_points: refunded_points,
               voided_winners: voided, already_called_off: already,
               remaining_entries: entered_scope(locked.id).sum(:entries))
  end

  def self.entered_scope(item_id)
    RewardRedemption.where(reward_item_id: item_id, kind: "raffle_entry", status: "entered")
  end

  # Under the winner's member lock, then their row: the same order as a prize booking and a redraw.
  def self.void_winner!(winner, staff_user:, request_id:, now:)
    account = ConsumerAccount.find_by(id: winner.consumer_account_id)
    return false if account.nil?

    ConsumerAuthLock.for_account(account, now: now) do |_locked_account, at|
      row = RewardDrawingWinner.lock.find_by(id: winner.id)
      next false unless row&.won?

      live = row.live_prize_pickup
      # The desk refuses a hand-over once the drawing is called off, so this is only an older
      # hand-over (step 1 refuses those): that win stands.
      next false if live&.status == "fulfilled"

      RewardRedemptionRefund.cancel!(redemption: live, source: "staff", staff_user: staff_user, request_id: request_id, now: at) if live
      row.update!(status: "void", voided_at: at)
      true
    end
  end
  private_class_method :void_winner!, :entered_scope
end
