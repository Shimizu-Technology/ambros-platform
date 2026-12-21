# Slice R4: moves a waiting Rewards pickup to another day and visit window at the same store.
#
#   by: "member"  the member's own Change time in the app, only before the booked window starts,
#                 under the member rules (StoreVisitSchedule: lead time, range, closed dates);
#   by: "staff"   the pickup desk's Rebook (pickup.fulfill on that store), any time while the
#                 pickup is waiting, including a missed visit whose points are held. Staff may pick
#                 any window that hasn't ended yet.
# Both check the window's capacity, never counting the visit being moved. The store stays the same:
# the item may already be on its way there (RewardPickList).
#
# Lock order, the same as every redemption change (RewardRedemptionRefund.with_lock): the member's
# ConsumerAuthLock, then the redemption row, then the store row FOR KEY SHARE (a removal waits), then
# the (store, day) capacity lock. A cancel, hand-over or no-show at the same moment either runs
# first (and this sees the new status, 409) or waits for this one.
#
# The new window's end sets pickup_window_ends_at, and expires_at = that end + 7 days (CHECK in
# the database). A missed visit that is rebooked is no longer missed.
class RewardVisitReschedule
  Result = Data.define(:redemption, :changed)
  SOURCES = %w[member staff].freeze

  def self.call(redemption:, pickup_date:, pickup_window:, by:, staff_user: nil, request_id: nil, now: nil)
    raise ArgumentError, "by must be member or staff" unless SOURCES.include?(by.to_s)

    staff = by.to_s == "staff"
    date = StoreVisitSchedule.parse_date(pickup_date)
    window = pickup_window.to_s.strip

    RewardRedemptionRefund.with_lock(redemption, now: now) do |locked, at, account|
      raise ConsumerAuthError.new(:invalid_consumer_token) if !staff && !account&.active?
      raise RewardRedemptionError.new(:redemption_not_found) unless locked.pickup?
      raise RewardRedemptionError.new(:not_pending) unless locked.pending_pickup?
      raise RewardRedemptionError.new(:visit_started) if !staff && locked.window_started?(at)

      stores = staff ? PickupStore.all : PickupStore.bookable
      store = stores.lock("FOR KEY SHARE").find_by(id: locked.pickup_store_id)
      raise RewardRedemptionError.new(:invalid_pickup_store) if store.nil?

      schedule = StoreVisitSchedule.new(store, at: at)
      schedule.check!(date, window, staff: staff)
      if locked.pickup_date == date && locked.pickup_window == window && !locked.visit_missed?
        next Result.new(redemption: locked, changed: false)
      end

      schedule.reserve!(date, window, except_id: locked.id)
      move!(locked, date, window, at, by: by.to_s, staff_user: staff_user, request_id: request_id)
    end
  end

  def self.move!(locked, date, window, at, by:, staff_user:, request_id:)
    from_date = locked.pickup_date
    from_window = locked.pickup_window
    was_missed = locked.visit_missed?
    ends = RewardRedemption.window_ends_at(date, window)
    moved = RewardRedemption.where(id: locked.id, status: "pending_pickup").update_all(
      pickup_date: date, pickup_window: window, pickup_window_ends_at: ends,
      expires_at: ends + RewardRedemption::HOLD_AFTER_WINDOW, visit_missed_at: nil, updated_at: at
    )
    raise RewardRedemptionError.new(:not_pending) unless moved == 1

    AuditLog.record!(
      actor: staff_user,
      actor_role: staff_user ? nil : "consumer",
      action: "reward_redemption.rescheduled",
      target_type: "RewardRedemption",
      target_id: locked.id,
      metadata: { source: by, confirmation_code: locked.confirmation_code, reward_item_id: locked.reward_item_id,
                  pickup_store_id: locked.pickup_store_id, from_date: from_date&.iso8601, from_window: from_window,
                  to_date: date.iso8601, to_window: window, was_missed: was_missed },
      request_id: request_id
    )
    Result.new(redemption: locked.reload, changed: true)
  end
  private_class_method :move!
end
