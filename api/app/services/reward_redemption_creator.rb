# Atomic Rewards shop redemption (POST /api/v1/rewards/redemptions): spends points and, for a
# pickup, takes one item from stock.
#
# Lock order, inside one transaction (the same order RewardRedemptionRefund uses, so the two never
# deadlock):
#   1. ConsumerAuthLock for the member: the advisory lock on the phone HMAC, then the
#      consumer_accounts row FOR UPDATE. Every write to a member's points (QR claims, redemptions,
#      refunds) takes it first, so the balance read below can't change until this commits:
#      two redemptions by one member run one after the other, and the second sees the first's
#      spend. A simultaneous double-spend can never drive the balance negative.
#   2. The reward_items row FOR UPDATE. Two members redeeming the last one queue here; whoever gets
#      it second reads stock_qty = 0 and is refused with 409. CHECK (stock_qty >= 0) is the
#      database backstop.
# Everything is checked with the time read after the locks are held.
class RewardRedemptionCreator
  # replayed: a retry with a request_key that already booked (the original redemption, nothing new).
  Result = Data.define(:redemption, :balance, :replayed)

  # ActiveSupport::Notifications events, fired in the redeeming thread. The race specs use them to
  # prove two redemptions really overlapped.
  BEFORE_LOCK_EVENT = "before_lock.reward_redemption".freeze
  LOCKED_EVENT = "locked.reward_redemption".freeze
  # Fired once the pickup store is resolved and share-locked (pickups only).
  STORE_LOCKED_EVENT = "store_locked.reward_redemption".freeze
  CODE_ATTEMPTS = 5

  REQUEST_KEY_FORMAT = /\A[A-Za-z0-9_-]{8,64}\z/

  # expected_kind ("pickup" | "raffle_entry") and expected_points (the total the member confirmed)
  # are optional; when given, a mismatch with the locked item is refused (409) before any spend.
  # request_key (optional) makes a retry return the original redemption instead of charging again.
  def self.call(account:, item_ref:, size: nil, pickup_store_ref: nil, pickup_date: nil, pickup_window: nil,
                entries: nil, expected_kind: nil, expected_points: nil, request_key: nil, now: nil)
    new(account: account, item_ref: item_ref, size: size, pickup_store_ref: pickup_store_ref,
        pickup_date: pickup_date, pickup_window: pickup_window, entries: entries, expected_kind: expected_kind,
        expected_points: expected_points, request_key: request_key, now: now).call
  end

  # Slice D1: a drawing winner books the pickup for their prize, like merch but free: no points,
  # no stock, no member limit. Lock order: the member's ConsumerAuthLock, then the win's row FOR
  # UPDATE (as a redraw and a call-off take them), then the drawing's reward_items row FOR SHARE,
  # held to the end (a call-off marks itself under that row FOR UPDATE, so it either waits for this
  # booking and then cancels it, or commits first and this refuses), then the store (FOR KEY SHARE).
  # Only the member's own current win, before claim_by (checked again after the store lock), and
  # one live (waiting or collected) prize pickup per win; a retry with the same request_key returns
  # that pickup.
  def self.book_prize(account:, winner_id:, pickup_store_ref: nil, pickup_date: nil, pickup_window: nil,
                      request_key: nil, now: nil)
    new(account: account, item_ref: nil, size: nil, pickup_store_ref: pickup_store_ref, pickup_date: pickup_date,
        pickup_window: pickup_window, entries: nil, expected_kind: nil, expected_points: nil,
        request_key: request_key, now: now).book_prize(winner_id)
  end

  def initialize(account:, item_ref:, size:, pickup_store_ref:, pickup_date:, pickup_window:, entries:,
                 expected_kind:, expected_points:, request_key:, now:)
    @account = account
    # A JSON integer is a primary key; a string is a slug (a slug can be all digits).
    @item_ref = item_ref.is_a?(Integer) ? item_ref : item_ref.to_s.strip
    @size = size.to_s.strip.presence
    @pickup_store_ref = pickup_store_ref.is_a?(Integer) ? pickup_store_ref : pickup_store_ref.to_s.strip
    @expected_kind = expected_kind.to_s.strip.presence
    @expected_points = expected_points.nil? || expected_points.to_s.strip.empty? ? nil : Integer(expected_points.to_s, 10, exception: false) || -1
    @request_key = request_key.to_s.strip.presence
    @pickup_date = pickup_date.to_s.strip
    @pickup_window = pickup_window.to_s.strip
    @entries = entries
    @now = now
  end

  def call
    raise RewardRedemptionError.new(:invalid_request_key) if @request_key && !REQUEST_KEY_FORMAT.match?(@request_key)

    item = find_item
    raise RewardRedemptionError.new(:item_not_found) if item.nil?

    ActiveSupport::Notifications.instrument(BEFORE_LOCK_EVENT, reward_item_id: item.id)
    ConsumerAuthLock.for_account(@account, now: @now) do |locked_account, _account_locked_at|
      raise ConsumerAuthError.new(:invalid_consumer_token) if locked_account.nil? || !locked_account.active?

      locked_item = RewardItem.lock.find_by(id: item.id)
      raise RewardRedemptionError.new(:item_not_found) if locked_item.nil?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_item_id: item.id)
      at = @now || Time.current
      # Under the member lock, so two retries of one intent can't both book.
      if @request_key && (prior = RewardRedemption.find_by(consumer_account_id: locked_account.id, request_key: @request_key))
        # A prize pickup shares its drawing's item id; its key never replays here as an entry.
        raise RewardRedemptionError.new(:request_key_reused) if prior.prize? || prior.reward_item_id != locked_item.id

        next Result.new(redemption: prior, balance: RewardLedgerEntry.balance_for(locked_account.id), replayed: true)
      end
      unless locked_item.active? && (!locked_item.is_sample? || PlatformMode.current != "production")
        raise RewardRedemptionError.new(:item_unavailable)
      end

      kind = locked_item.raffle? ? "raffle_entry" : "pickup"
      raise RewardRedemptionError.new(:item_changed) if @expected_kind && @expected_kind != kind

      locked_item.raffle? ? enter_raffle(locked_account, locked_item, at) : book_pickup(locked_account, locked_item, at)
    end
  end

  def book_prize(winner_id)
    raise RewardRedemptionError.new(:invalid_request_key) if @request_key && !REQUEST_KEY_FORMAT.match?(@request_key)

    ConsumerAuthLock.for_account(@account, now: @now) do |locked_account, _account_locked_at|
      raise ConsumerAuthError.new(:invalid_consumer_token) if locked_account.nil? || !locked_account.active?

      # Only this member's own win: anyone else's id reads exactly like one that doesn't exist.
      winner = RewardDrawingWinner.lock.find_by(id: winner_id, consumer_account_id: locked_account.id)
      raise RewardRedemptionError.new(:winner_not_found) if winner.nil?

      at = @now || Time.current
      if @request_key && (prior = RewardRedemption.find_by(consumer_account_id: locked_account.id, request_key: @request_key))
        raise RewardRedemptionError.new(:request_key_reused) unless prior.reward_drawing_winner_id == winner.id

        next Result.new(redemption: prior, balance: RewardLedgerEntry.balance_for(locked_account.id), replayed: true)
      end
      raise RewardRedemptionError.new(:winner_changed) unless winner.won?
      raise RewardRedemptionError.new(:prize_already_booked) if winner.live_prize_pickup

      drawing = RewardItem.lock("FOR SHARE").find_by(id: winner.reward_item_id)
      raise RewardRedemptionError.new(:raffle_called_off) if drawing.nil? || drawing.drawing_called_off?
      raise RewardRedemptionError.new(:claim_closed) unless winner.claim_open?(at)

      store = lock_store
      # The locks can wait: the claim date and the pickup day are both checked at the time after.
      at = @now || Time.current
      raise RewardRedemptionError.new(:claim_closed) unless winner.claim_open?(at)

      date, window = resolve_day_and_window(store, at)
      window_ends_at = RewardRedemption.window_ends_at(date, window)
      redemption = create_redemption!(
        request_key: @request_key,
        consumer_account: locked_account,
        reward_item_id: winner.reward_item_id,
        reward_drawing_winner: winner,
        kind: "pickup",
        status: "pending_pickup",
        entries: 1,
        points_spent: 0,
        pickup_store: store,
        pickup_date: date,
        pickup_window: window,
        pickup_window_ends_at: window_ends_at,
        expires_at: window_ends_at + RewardRedemption::HOLD_AFTER_WINDOW,
        created_at: at,
        updated_at: at
      )
      Result.new(redemption: redemption, balance: RewardLedgerEntry.balance_for(locked_account.id), replayed: false)
    end
  end

  private

  def find_item
    return RewardItem.find_by(id: @item_ref) if @item_ref.is_a?(Integer)
    return nil if @item_ref.empty?

    RewardItem.find_by(slug: @item_ref.downcase)
  end

  # The member confirmed a total; a price change since then is refused, never charged.
  def confirm_price!(cost)
    raise RewardRedemptionError.new(:price_changed) if @expected_points && @expected_points != cost
  end

  def book_pickup(account, item, _item_locked_at)
    raise RewardRedemptionError.new(:out_of_stock) if item.stock_qty <= 0

    size = resolve_size(item)
    store = lock_store
    # The store lock can wait (a staff edit or removal), so the clock is read after it: a request
    # that waited past Guam midnight is checked against the new day.
    at = @now || Time.current
    date, window = resolve_day_and_window(store, at)
    enforce_member_limit!(account, item, 1)
    cost = item.points_cost
    confirm_price!(cost)
    enforce_daily_points_cap!(account, cost, at)
    balance = spendable_balance!(account, cost)

    window_ends_at = RewardRedemption.window_ends_at(date, window)
    redemption = create_redemption!(
      request_key: @request_key,
      consumer_account: account,
      reward_item: item,
      kind: "pickup",
      status: "pending_pickup",
      entries: 1,
      points_spent: cost,
      selected_size: size,
      pickup_store: store,
      pickup_date: date,
      pickup_window: window,
      pickup_window_ends_at: window_ends_at,
      expires_at: window_ends_at + RewardRedemption::HOLD_AFTER_WINDOW,
      created_at: at,
      updated_at: at
    )
    spend!(account, redemption, cost, at, "Pickup #{redemption.confirmation_code}: #{item.title}")
    item.update!(stock_qty: item.stock_qty - 1)
    Result.new(redemption: redemption, balance: balance - cost, replayed: false)
  end

  # Checked under the member and item locks, so an admin clearing the rules or the AMOE
  # instructions can't race an entry through in production.
  def enter_raffle(account, item, at)
    # Entries close at the draw: an entry after it could never win. A called-off drawing (slice D1)
    # is closed for good; RewardDrawingCallOff sets it under this same item lock.
    raise RewardRedemptionError.new(:raffle_called_off) if item.drawing_called_off?
    raise RewardRedemptionError.new(:raffle_closed) if item.draw_at && at >= item.draw_at
    # Drawn already (and the draw date since moved later): an entry now could never win.
    raise RewardRedemptionError.new(:raffle_closed) if item.drawn?
    raise RewardRedemptionError.new(:raffle_rules_required) unless item.raffle_entries_open?(at: at)

    entries = Integer(@entries.to_s.presence || "1", 10, exception: false)
    raise RewardRedemptionError.new(:invalid_entries) unless entries && (1..RewardRedemption::MAX_RAFFLE_ENTRIES).cover?(entries)

    enforce_member_limit!(account, item, entries)
    cost = item.points_cost * entries
    confirm_price!(cost)
    enforce_daily_points_cap!(account, cost, at)
    balance = spendable_balance!(account, cost)
    redemption = create_redemption!(
      consumer_account: account,
      reward_item: item,
      request_key: @request_key,
      kind: "raffle_entry",
      status: "entered",
      entries: entries,
      points_spent: cost,
      created_at: at,
      updated_at: at
    )
    spend!(account, redemption, cost, at, "Raffle entries #{redemption.confirmation_code}: #{item.title}")
    Result.new(redemption: redemption, balance: balance - cost, replayed: false)
  end

  def resolve_size(item)
    return nil if item.sizes.empty?
    raise RewardRedemptionError.new(:size_required) if @size.nil? || !item.sizes.include?(@size)

    @size
  end

  # FOR KEY SHARE on the store row: a concurrent store removal (FOR UPDATE, PickupStoreRemoval)
  # either waits for this booking and then sees it, or finishes first and this finds no store.
  # A JSON integer is the store's id; a string is its slug.
  def lock_store
    stores = PickupStore.bookable.lock("FOR KEY SHARE")
    store =
      if @pickup_store_ref.is_a?(Integer)
        stores.find_by(id: @pickup_store_ref)
      elsif @pickup_store_ref.present?
        stores.find_by(slug: @pickup_store_ref.downcase)
      end
    raise RewardRedemptionError.new(:invalid_pickup_store) if store.nil?

    ActiveSupport::Notifications.instrument(STORE_LOCKED_EVENT, pickup_store_id: store.id)
    store
  end

  def resolve_day_and_window(store, at)
    raise RewardRedemptionError.new(:invalid_pickup_window) unless store.pickup_windows.any? { |slot| slot[:id] == @pickup_window }

    date = begin
      Date.iso8601(@pickup_date)
    rescue Date::Error
      nil
    end
    guam_today = at.in_time_zone(RewardRedemption::GUAM_TIMEZONE).to_date
    bookable = date && date > guam_today && date <= guam_today + RewardRedemption::BOOKING_HORIZON_DAYS
    raise RewardRedemptionError.new(:invalid_pickup_day) unless bookable && store.pickup_on?(date)

    [ date, @pickup_window ]
  end

  # per_member_limit counts the member's live pickups (pending or fulfilled) or raffle entries.
  # Cancelled and expired pickups gave their item back, so they don't count.
  def enforce_member_limit!(account, item, adding)
    return if item.per_member_limit.nil?

    scope = RewardRedemption.where(consumer_account_id: account.id, reward_item_id: item.id)
    used = item.raffle? ? scope.where(status: "entered").sum(:entries) : scope.holding_stock_or_fulfilled.count
    raise RewardRedemptionError.new(:per_member_limit) if used + adding > item.per_member_limit
  end

  # The optional daily limit (SiteSetting#rewards_daily_points_cap, blank = none): the points this
  # member spent on redemptions booked this Guam day, plus this one, may not pass it. Pickups and
  # entries whose points went back (cancelled, no-show, expired) don't count. Read under the
  # member's lock, so two redemptions at once can't both fit under the limit; a prize pickup costs
  # nothing and never gets here.
  def enforce_daily_points_cap!(account, cost, at)
    cap = SiteSetting.rewards_daily_points_cap
    return if cap.nil?

    day_starts = at.in_time_zone(RewardRedemption::GUAM_TIMEZONE).beginning_of_day
    used = RewardRedemption.where(consumer_account_id: account.id, created_at: day_starts...(day_starts + 1.day))
                           .where.not(status: RewardRedemption::REFUNDED_STATUSES).sum(:points_spent)
    return if used + cost <= cap

    left = [ cap - used, 0 ].max
    words = "You can use up to #{cap.to_fs(:delimited)} points a day."
    words += left.positive? ? " You have #{left.to_fs(:delimited)} left today." : " You've used them all today. Try again tomorrow."
    raise RewardRedemptionError.new(:daily_points_limit, message: "#{words} Your points weren't used.")
  end

  # Read under the member's lock, so no other spend or refund for this member can land in between.
  def spendable_balance!(account, cost)
    balance = RewardLedgerEntry.balance_for(account.id)
    raise RewardRedemptionError.new(:insufficient_points) if balance < cost

    balance
  end

  def spend!(account, redemption, cost, at, reason)
    RewardLedgerEntry.create!(
      consumer_account: account,
      entry_kind: "redemption",
      delta_points: -cost,
      idempotency_key: RewardLedgerEntry.redemption_key(redemption.id),
      reward_redemption: redemption,
      reason: reason,
      created_at: at
    )
  end

  # A fresh confirmation code; the unique index decides a (very unlikely) collision.
  def create_redemption!(attributes)
    attempts = 0
    begin
      attempts += 1
      RewardRedemption.transaction(requires_new: true) do
        RewardRedemption.create!(attributes.merge(confirmation_code: RewardRedemption.generate_confirmation_code))
      end
    rescue ActiveRecord::RecordNotUnique => e
      retry if attempts < CODE_ATTEMPTS && e.message.include?("confirmation_code")
      raise
    rescue ActiveRecord::RecordInvalid => e
      retry if attempts < CODE_ATTEMPTS && e.record.errors.of_kind?(:confirmation_code, :taken)
      raise
    end
  end
end
