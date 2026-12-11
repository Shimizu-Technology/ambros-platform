require "securerandom"

# Draws a prize drawing's winners, and redraws one place (slice D1, A8 step 3). Staff only
# (current.redemptions: manage), audited.
#
# The pick. The pool is every eligible entry, in entry id order: a raffle_entry still 'entered'
# whose member is active (a paused or closed member can't win), leaving out every member already
# drawn in this drawing, whatever happened to that win (one win per member per drawing, ever). Each
# entry counts for its `entries`, so a member's chance is their entries over all eligible entries.
# A random number r in 0...total (SecureRandom) lands on the entry where the running total of
# entries first passes r. For several winners, each pick drops the winner's other entries and draws
# again. Each winner row keeps its pool, total and r, so anyone can repeat the pick
# (RewardDrawingWinner#replay_pick).
#
# Locks.
#   draw!   the reward_items row FOR UPDATE, then reads the entries. Two staff drawing at once queue
#           here; the second finds winners and gets 409 already_drawn (or, with the same request
#           key from the same person, the first answer back). The creator closes entries at draw_at
#           under this same item lock, and RewardDrawingCallOff marks the drawing called off under it.
#   redraw! the old winner's member lock (ConsumerAuthLock) and their row FOR UPDATE, the same
#           order a prize booking takes, then the item FOR UPDATE (member before item, as the
#           creator does), so two redraws in one drawing can't pick the same member.
#
# Each picked member's consumer_accounts row is then taken FOR KEY SHARE NOWAIT and their status
# checked again under it (a member paused at that moment is dropped from the pool and the pick is
# made again). Never waiting for that row matters: an entry, refund or pause holds it FOR UPDATE
# while it waits for the item row we hold, so waiting would deadlock (the winner insert would take
# the same lock for its foreign key). When it is busy, the whole draw is rolled back and tried
# again a moment later (BUSY_TRIES), then refused with drawing_busy. Once the row is ours, a pause
# waits for the draw to commit; pausing a winner after that is what "can't win" redraws are for.
class RewardDrawingDraw
  Result = Data.define(:winners, :replayed)
  BUSY_TRIES = 5

  # Fired once the item row is locked (the race specs use it).
  LOCKED_EVENT = "locked.reward_drawing_draw".freeze

  # random: anything with #random_number(n) (SecureRandom by default; the specs pass a seeded one).
  def self.draw!(item:, count:, staff_user:, request_key:, request_id: nil, now: nil, random: SecureRandom)
    key = checked_key(request_key)
    count = Integer(count.to_s, 10, exception: false)
    raise RewardRedemptionError.new(:invalid_winner_count) unless count&.between?(1, RewardDrawingWinner::MAX_WINNERS)

    retry_when_busy { draw_locked!(item, count, staff_user, key, request_id, now, random) }
  end

  def self.draw_locked!(item, count, staff_user, key, request_id, now, random)
    RewardItem.transaction do
      locked = RewardItem.lock.find_by(id: item.id)
      raise RewardRedemptionError.new(:drawing_not_found) unless locked&.raffle?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_item_id: locked.id)
      at = now || Time.current
      prior = locked.reward_drawing_winners.order(:position, :id).to_a
      raise RewardRedemptionError.new(:already_drawn) if prior.empty? && locked.drawing_drawn_at
      if prior.any?
        raise RewardRedemptionError.new(:already_drawn) unless prior.first.request_key == key &&
                                                               prior.first.drawn_by_staff_user_id == staff_user&.id

        next Result.new(winners: prior, replayed: true)
      end
      raise RewardRedemptionError.new(:drawing_called_off) if locked.drawing_called_off?
      unless locked.draw_due?(at)
        when_words = locked.draw_at&.in_time_zone(RewardRedemption::GUAM_TIMEZONE)&.strftime("%b %-d at %-l:%M %p")
        raise RewardRedemptionError.new(:draw_not_due, message: when_words ? "It isn't the draw date yet. You can draw winners from #{when_words}." : nil)
      end

      pool = eligible_pool(locked.id, excluded_accounts: [])
      raise RewardRedemptionError.new(:not_enough_entries, message: not_enough_words(pool, count)) if members_in(pool) < count

      winners = (1..count).map do |position|
        pick = locked_pick!(pool, random)
        raise RewardRedemptionError.new(:not_enough_entries, message: not_enough_words(pool, count)) if pick.nil?

        pool = pick[:pool].reject { |_entry_id, account_id, _entries| account_id == pick[:account_id] }
        create_winner!(locked, pick, position: position, staff_user: staff_user, key: key, at: at)
      end
      RewardItem.where(id: locked.id).update_all(drawing_drawn_at: at, updated_at: at)
      AuditLog.record!(
        actor: staff_user,
        action: "reward_drawing.drawn",
        target_type: "RewardItem",
        target_id: locked.id,
        metadata: { reward_item_id: locked.id, winner_count: count, entries_total: winners.first.pool_total,
                    winner_ids: winners.map(&:id) },
        request_id: request_id
      )
      Result.new(winners: winners, replayed: false)
    end
  end

  # reason: did_not_claim (only once the claim date has passed and nothing is booked) or
  # not_eligible (any time before the prize is picked up; a waiting prize pickup is cancelled), which
  # needs a short note (1 to 300 characters) saying why.
  def self.redraw!(winner:, reason:, staff_user:, note: nil, request_id: nil, now: nil, random: SecureRandom)
    reason = reason.to_s
    raise RewardRedemptionError.new(:invalid_redraw_reason) unless RewardDrawingWinner::REDRAW_REASONS.key?(reason)

    note = note.to_s.strip.presence
    note = nil if reason == "did_not_claim"
    raise RewardRedemptionError.new(:redraw_note_required) if reason == "not_eligible" && (note.nil? || note.length > 300)

    account = ConsumerAccount.find_by(id: winner.consumer_account_id)
    raise RewardRedemptionError.new(:winner_not_found) if account.nil?

    retry_when_busy { redraw_locked!(winner, account, reason, note, staff_user, request_id, now, random) }
  end

  def self.redraw_locked!(winner, account, reason, note, staff_user, request_id, now, random)
    ConsumerAuthLock.for_account(account, now: now) do |_locked_account, at|
      old = RewardDrawingWinner.lock.find_by(id: winner.id)
      raise RewardRedemptionError.new(:winner_not_found) if old.nil?
      raise RewardRedemptionError.new(:winner_changed) unless old.won?

      live = old.live_prize_pickup
      raise RewardRedemptionError.new(:prize_collected) if live&.status == "fulfilled"
      if reason == "did_not_claim"
        raise RewardRedemptionError.new(:prize_booked) if live
        if at < old.claim_by
          until_words = old.claim_by.in_time_zone(RewardRedemption::GUAM_TIMEZONE).strftime("%b %-d")
          raise RewardRedemptionError.new(:claim_still_open, message: "They have until #{until_words} to claim it. " \
                                                                       "You can redraw for \"didn't claim\" after that.")
        end
      end

      item = RewardItem.lock.find_by(id: old.reward_item_id)
      raise RewardRedemptionError.new(:drawing_called_off) if item.nil? || item.drawing_called_off?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_item_id: item.id)
      drawn_accounts = item.reward_drawing_winners.pluck(:consumer_account_id)
      pool = eligible_pool(item.id, excluded_accounts: drawn_accounts)
      raise RewardRedemptionError.new(:nobody_left) if pool.empty?

      cancelled_pickup = nil
      if live
        # The old winner's waiting prize pickup, under the member lock already held (nested: the
        # same advisory lock and row again), so the desk can't hand it over after this.
        RewardRedemptionRefund.cancel!(redemption: live, source: "staff", staff_user: staff_user, request_id: request_id, now: at)
        cancelled_pickup = live.confirmation_code
      end
      pick = locked_pick!(pool, random)
      raise RewardRedemptionError.new(:nobody_left) if pick.nil?

      old.update!(status: "redrawn", redrawn_at: at, redrawn_by_staff_user_id: staff_user&.id, redraw_reason: reason,
                  redraw_note: note)
      fresh = create_winner!(item, pick, position: old.position, staff_user: staff_user, key: old.request_key,
                                         at: at, replaces: old)
      AuditLog.record!(
        actor: staff_user,
        action: "reward_drawing.redrawn",
        target_type: "RewardItem",
        target_id: item.id,
        metadata: { reward_item_id: item.id, position: old.position, reason: reason, old_winner_id: old.id,
                    new_winner_id: fresh.id, entries_total: fresh.pool_total, cancelled_pickup: cancelled_pickup },
        request_id: request_id
      )
      fresh
    end
  end

  # [[entry id, member id, entries], ...] in entry id order: the drawing's entries still in, from
  # active members not in excluded_accounts.
  def self.eligible_pool(item_id, excluded_accounts:)
    scope = RewardRedemption.joins(:consumer_account)
                            .where(reward_item_id: item_id, kind: "raffle_entry", status: "entered")
                            .where(consumer_accounts: { status: "active" })
    scope = scope.where.not(consumer_account_id: excluded_accounts) if excluded_accounts.any?
    scope.order(:id).pluck(:id, :consumer_account_id, :entries)
  end

  # A pick whose member is ours (FOR KEY SHARE NOWAIT) and still active; a member found paused or
  # closed under the lock leaves the pool and the pick is made again. nil when nobody is left.
  def self.locked_pick!(pool, random)
    loop do
      return nil if pool.empty?

      pick = pick!(pool, random)
      status = ConsumerAccount.where(id: pick[:account_id]).lock("FOR KEY SHARE NOWAIT").pick(:status)
      return pick if status == "active"

      pool = pool.reject { |_entry_id, account_id, _entries| account_id == pick[:account_id] }
    end
  end

  # A member row we couldn't take at once: roll the whole draw back (releasing the item row the
  # other side waits for) and try again, a little later each time.
  def self.retry_when_busy
    tries = 0
    begin
      tries += 1
      yield
    rescue ActiveRecord::LockWaitTimeout
      raise RewardRedemptionError.new(:drawing_busy) if tries >= BUSY_TRIES

      sleep(0.05 * tries)
      retry
    end
  end

  def self.pick!(pool, random)
    total = pool.sum { |_id, _account, entries| entries }
    value = Integer(random.random_number(total))
    raise ArgumentError, "random number out of range" unless value >= 0 && value < total

    running = 0
    entry_id, account_id, = pool.detect do |_id, _account, entries|
      running += entries
      running > value
    end
    { entry_id: entry_id, account_id: account_id, pool: pool, total: total, value: value }
  end

  def self.create_winner!(item, pick, position:, staff_user:, key:, at:, replaces: nil)
    RewardDrawingWinner.create!(
      reward_item: item, reward_redemption_id: pick[:entry_id], consumer_account_id: pick[:account_id],
      position: position, status: "won", drawn_at: at, drawn_by_staff_user: staff_user, request_key: key,
      pool: pick[:pool], pool_total: pick[:total], random_value: pick[:value],
      claim_by: at + RewardDrawingWinner::CLAIM_DAYS.days, replaces_winner: replaces
    )
  end

  def self.members_in(pool)
    pool.map { |_id, account_id, _entries| account_id }.uniq.size
  end

  def self.not_enough_words(pool, count)
    members = members_in(pool)
    return "Nobody who can win has entered this drawing yet, so there's nobody to draw." if members.zero?

    "Only #{members} #{members == 1 ? "member" : "members"} can win this drawing. Draw #{members} or fewer, not #{count}."
  end

  def self.checked_key(raw)
    key = raw.to_s.strip
    raise RewardRedemptionError.new(:invalid_request_key) unless RewardRedemption::ACTION_KEY_FORMAT.match?(key)

    key
  end

  private_class_method :eligible_pool, :pick!, :create_winner!, :members_in, :not_enough_words, :checked_key,
                       :locked_pick!, :retry_when_busy, :redraw_locked!, :draw_locked!
end
