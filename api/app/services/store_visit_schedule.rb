# Slice R4: when a member can visit one store to collect a Rewards pickup, in Guam time.
#
# A store's pickup hours (pickup_stores.pickup_slots, e.g. 10:00–12:00 and 13:00–18:00) are cut
# into visit windows of StoreVisitRules#window_minutes: two-hour windows turn 13:00–18:00 into
# 1–3 PM, 3–5 PM and 5–6 PM, so every open hour can be booked. A tail shorter than half a window
# joins the window before it (14:00–16:30 stays one 2–4:30 PM window). With the
# default two hours, the original 10–12, 1–3 and 4–6 hours give exactly the windows members had
# before, with the same ids (am, mid, pm).
#
# A window is open to a member when:
#   * its day is one of the store's pickup days, not one of its closed dates, and between the first
#     bookable day (tomorrow, or today when same_day is on) and today + days_ahead (Guam);
#   * it starts at least lead_minutes from now;
#   * the store's per-window capacity (visit_window_capacity, NULL = no limit) isn't used up by
#     waiting or collected visits whose time overlaps it.
# Staff rebooking a visit (the pickup desk) may use today and skip the lead time: any window that
# hasn't ended.
#
# Capacity is enforced under a transaction-scoped advisory lock on (store, day), taken after the
# member's lock and the store row's FOR KEY SHARE (the booking and reschedule paths' last lock), so
# two members booking the last place in a window run one after the other and the second is refused.
class StoreVisitSchedule
  GUAM = RewardRedemption::GUAM_TIMEZONE
  LIVE_STATUSES = %w[pending_pickup fulfilled].freeze
  # Fired once the (store, day) capacity lock is held (the race specs use it).
  CAPACITY_LOCKED_EVENT = "capacity_locked.store_visit".freeze

  Window = Data.define(:id, :label, :starts, :ends) do
    # Minutes after midnight.
    def overlaps?(from, to)
      starts < to && from < ends
    end
  end

  attr_reader :store, :rules, :at

  def initialize(store, rules: StoreVisitRules.current, at: Time.current)
    @store = store
    @rules = rules
    @at = at
  end

  # The store's visit windows for a window length, in order.
  def self.windows_for(store, window_minutes)
    Array(store.pickup_slots).flat_map do |slot|
      from = minutes(slot["start"])
      to = minutes(slot["end"])
      next [] unless from && to && from < to

      bounds = (from...to).step(window_minutes).to_a
      # A tail shorter than half a window joins the one before it (2–4:30 PM stays one window).
      bounds.pop if bounds.size > 1 && to - bounds.last < window_minutes / 2.0
      bounds.zip(bounds.drop(1) + [ to ]).map { |starts, ends| window(starts, ends) }
    end
  end

  def self.window(starts, ends)
    id = RewardRedemption.window_id(clock(starts), clock(ends))
    Window.new(id: id, label: RewardRedemption.window_label(id), starts: starts, ends: ends)
  end

  def self.minutes(clock)
    hour, minute = clock.to_s.split(":").map { |part| Integer(part, 10, exception: false) }
    hour && minute ? (hour * 60) + minute : nil
  end

  def self.clock(minutes)
    format("%02d:%02d", minutes / 60, minutes % 60)
  end

  # A booked window's [start, end] in minutes, from its id (never from today's store hours).
  def self.booked_minutes(window_id)
    times = RewardRedemption.window_times(window_id)
    times&.map { |clock| minutes(clock) }
  end

  def self.parse_date(raw)
    Date.iso8601(raw.to_s.strip)
  rescue Date::Error
    nil
  end

  def windows
    @windows ||= self.class.windows_for(store, rules.window_minutes)
  end

  def today
    at.in_time_zone(GUAM).to_date
  end

  # Tomorrow, unless members may book the same day. The desk may always use today.
  def first_day(staff: false)
    staff || rules.same_day ? today : today + 1
  end

  def last_day
    today + rules.days_ahead
  end

  # A pickup day at this store, inside the booking range, and not a closed date.
  def day_open?(date, staff: false)
    date.is_a?(Date) && date.between?(first_day(staff: staff), last_day) && store.pickup_on?(date) &&
      !store.closed_on?(date)
  end

  # The window for an id, or nil when the store has no such window now.
  def window(id)
    windows.find { |slot| slot.id == id }
  end

  def starts_at(date, slot)
    guam_time(date, slot.starts)
  end

  def ends_at(date, slot)
    guam_time(date, slot.ends)
  end

  # Raises RewardRedemptionError unless a member (or, with staff: true, the desk) may book this
  # window on this day. Capacity is checked separately, under the lock (reserve!).
  def check!(date, window_id, staff: false)
    slot = window(window_id)
    raise RewardRedemptionError.new(:invalid_pickup_window) if slot.nil?
    raise RewardRedemptionError.new(:invalid_pickup_day) unless day_open?(date, staff: staff)
    raise RewardRedemptionError.new(:visit_too_soon, message: too_soon_words(staff)) unless timely?(date, slot, staff: staff)

    slot
  end

  # Under the booking's transaction: serialize every booking into this store day, then refuse a
  # full window. except_id leaves out the visit being moved (it never counts against itself).
  def reserve!(date, window_id, except_id: nil)
    capacity = store.visit_window_capacity
    return if capacity.nil?

    slot = window(window_id)
    key = "store_visit:#{store.id}:#{date.iso8601}"
    RewardRedemption.connection.select_value(
      RewardRedemption.sanitize_sql_array([ "SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(?, 0))", key ])
    )
    ActiveSupport::Notifications.instrument(CAPACITY_LOCKED_EVENT, pickup_store_id: store.id, date: date)
    booked = booked_windows([ date ], except_id: except_id).fetch(date, []).count { |from, to| slot.overlaps?(from, to) }
    raise RewardRedemptionError.new(:visit_window_full) if booked >= capacity
  end

  # The days and windows to show, from today through the last bookable day: only the store's
  # pickup days that aren't closed. Each window says whether it can be booked now and, if not,
  # why ("too_soon", "ended" or "full"). Staff also see how many are booked and the capacity.
  def days(staff: false)
    dates = (today..last_day).select { |date| day_open?(date, staff: staff) }
    booked = booked_windows(dates)
    dates.map { |date| day_row(date, booked.fetch(date, []), staff: staff) }
  end

  # One day's windows for the desk's Visits by day, also on a closed or past day (its windows
  # then show as closed or ended, with what was booked).
  def day(date)
    day_row(date, booked_windows([ date ]).fetch(date, []), staff: true, open_day: day_open?(date, staff: true))
  end

  private

  def day_row(date, taken, staff:, open_day: true)
    capacity = store.visit_window_capacity
    {
      date: date.iso8601,
      windows: windows.map do |slot|
        count = taken.count { |from, to| slot.overlaps?(from, to) }
        reason =
          if !timely?(date, slot, staff: staff) then ends_at(date, slot) <= at ? "ended" : "too_soon"
          elsif !open_day then "closed"
          elsif capacity && count >= capacity then "full"
          end
        row = { id: slot.id, label: slot.label, open: reason.nil?, reason: reason }
        row.merge!(booked: count, capacity: capacity) if staff
        row
      end
    }
  end

  def timely?(date, slot, staff:)
    return ends_at(date, slot) > at if staff

    starts_at(date, slot) >= at + rules.lead_minutes.minutes
  end

  def too_soon_words(staff)
    return "That pickup time has already ended. Pick a later one." if staff
    return "That pickup time has already started. Pick a later one." if rules.lead_minutes.zero?

    "Pickup times need to start at least #{lead_words} from now. Pick a later one."
  end

  def lead_words
    minutes = rules.lead_minutes
    return "#{minutes} minutes" unless (minutes % 60).zero?

    hours = minutes / 60
    hours == 1 ? "1 hour" : "#{hours} hours"
  end

  def guam_time(date, minutes)
    ActiveSupport::TimeZone[GUAM].local(date.year, date.month, date.day, minutes / 60, minutes % 60)
  end

  # { date => [[from, to], ...] } in minutes: the waiting and collected visits on those days.
  def booked_windows(dates, except_id: nil)
    return {} if dates.empty?

    scope = RewardRedemption.where(kind: "pickup", pickup_store_id: store.id, pickup_date: dates, status: LIVE_STATUSES)
    scope = scope.where.not(id: except_id) if except_id
    scope.pluck(:pickup_date, :pickup_window).each_with_object(Hash.new { |hash, key| hash[key] = [] }) do |(date, id), out|
      span = self.class.booked_minutes(id)
      out[date] << span if span
    end
  end
end
