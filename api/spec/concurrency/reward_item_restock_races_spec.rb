require "rails_helper"

# Slice R1a: a staff restock (+N / −N) racing members' bookings on the same item. Separate threads
# and database connections, committed data, released together. Whoever takes the item's row lock
# first holds it until the database shows the other racer blocked behind it, so each example
# proves the two really overlapped. The restock applies to the stock it finds once it holds the
# lock, so it never writes back a count a booking already changed.
RSpec.describe "Rewards item restock concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @member_ids = []
    @item_ids = []
    @store_ids = []
    @brand = reward_brand(slug: "spec-restock-brand-#{SecureRandom.hex(4)}")
  end

  # Same cleanup as reward_redemption_races_spec: committed rows go by id, and the ledger only lets
  # rows go inside the purge window on a development/test marker.
  after do
    ActiveRecord::Base.transaction do
      created_marker = PlatformRuntimeMarker.first.nil? &&
                       PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
      redemptions = RewardRedemption.where(consumer_account_id: @member_ids)
      redemptions.update_all(refunded_ledger_entry_id: nil)
      RewardLedgerEntry.allow_purge_in_current_transaction!
      code_ids = RewardQrCode.where(claimed_by_consumer_id: @member_ids).pluck(:id)
      batch_ids = RewardQrCode.where(id: code_ids).distinct.pluck(:reward_qr_batch_id)
      RewardLedgerEntry.where(consumer_account_id: @member_ids).delete_all
      redemptions.delete_all
      RewardQrCode.where(reward_qr_batch_id: batch_ids).delete_all
      RewardQrBatch.where(id: batch_ids).delete_all
      RewardItem.where(id: @item_ids).delete_all
      PickupStore.where(id: @store_ids).delete_all
      ConsumerAccount.where(id: @member_ids).delete_all
      created_marker.destroy! if created_marker
    end
    Brand.where(id: @brand.id).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
  end

  def member!(suffix)
    account = create_active_member!(demo_phone(suffix))
    @member_ids << account.id
    grant_points!(account, 100, brand: @brand)
    account
  end

  def item!(stock:)
    item = shop_item!(slug: "spec-restock-hat-#{SecureRandom.hex(3)}", points: 30, stock: stock)
    @item_ids << item.id
    item
  end

  def store!
    store = shop_store!(slug: "spec-restock-store-#{SecureRandom.hex(3)}")
    @store_ids << store.id
    store
  end

  def book(account, item, store)
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store).iso8601, pickup_window: "am")
  end

  # Each block in its own thread and connection, released together; each block's value or error.
  def race(*blocks)
    ready = Queue.new
    gate = Queue.new
    @racer_pids = Concurrent::Array.new
    threads = blocks.map do |block|
      Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do |connection|
          @racer_pids << connection.select_value("SELECT pg_backend_pid()").to_i
          ready << true
          next :aborted if gate.pop == :abort

          block.call
        rescue StandardError => e
          e
        end
      end
    end
    opened = false
    begin
      blocks.size.times { ready.pop(timeout: 30) || raise("racer never became ready") }
      blocks.size.times { gate << :go }
      opened = true
      threads.map do |thread|
        raise "racer did not finish within 30s (possible deadlock)" if thread.join(30).nil?

        thread.value
      end
    ensure
      blocks.size.times { gate << :abort } unless opened
      threads.each { |thread| thread.join(5) || (thread.kill && thread.join(5)) }
    end
  end

  # The first racer to hold the item lock (a booking or a restock) stays in its transaction until
  # another racer is blocked on it, then records that it saw one.
  def with_lock_probe
    observed = { blocked_waiter_seen: false, first: nil }
    mutex = Mutex.new
    probe = lambda do |name, *|
      first = mutex.synchronize { observed[:first].nil? && (observed[:first] = name) }
      next unless first

      connection = ActiveRecord::Base.connection
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
      until Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline
        if racers_blocked_by_me(connection).any?
          observed[:blocked_waiter_seen] = true
          break
        end
        sleep 0.01
      end
    end
    events = [ RewardRedemptionCreator::LOCKED_EVENT, RewardItem::RESTOCK_LOCKED_EVENT, RewardItem::STAFF_SAVE_LOCKED_EVENT ]
    subscriptions = events.map do |event|
      ActiveSupport::Notifications.subscribe(event, &probe)
    end
    yield
    observed
  ensure
    subscriptions&.each { |s| ActiveSupport::Notifications.unsubscribe(s) }
  end

  def racers_blocked_by_me(connection)
    me = connection.select_value("SELECT pg_backend_pid()").to_i
    others = Array(@racer_pids) - [ me ]
    return [] if others.empty?

    connection.select_rows(<<~SQL)
      SELECT pid FROM pg_stat_activity
      WHERE pid IN (#{others.map { |pid| Integer(pid) }.join(',')}) AND wait_event_type = 'Lock'
        AND #{Integer(me)} = ANY(pg_blocking_pids(pid))
    SQL
  end

  # Runs a booking and a restock with a chosen one taking the item lock first: the other racer
  # starts only once the first holds the lock (its LOCKED event), and the probe keeps the first in
  # its transaction until the second is seen blocked behind it. Returns [booking, restock, observed].
  # `staff_event`: the lock event of the staff racer (a restock, or an editor save).
  def ordered_race(first:, booking:, restock:, staff_event: RewardItem::RESTOCK_LOCKED_EVENT)
    first_event = first == :booking ? RewardRedemptionCreator::LOCKED_EVENT : staff_event
    locked = Queue.new
    # Subscribed before the probe, so the second racer is released before the first waits on it.
    signal = ActiveSupport::Notifications.subscribe(first_event) { locked << true }
    wait_then = ->(block) { -> { locked.pop(timeout: 10) || raise("first racer never locked"); block.call } }
    results = nil
    observed = with_lock_probe do
      results = first == :booking ? race(booking, wait_then.call(restock)) : race(wait_then.call(booking), restock)
    end
    [ *results, observed ]
  ensure
    ActiveSupport::Notifications.unsubscribe(signal) if signal
  end

  it "a +5 restock and a booking of the last one, in both orders: both land, nothing is overwritten" do
    store = store!
    { booking: [ 0, 5 ], restock: [ 1, 6 ] }.each_with_index do |(first, (before, after)), n|
      member = member!(61 + n)
      item = item!(stock: 1)
      booking, restock, observed = ordered_race(first: first, booking: -> { book(member, item, store) },
                                                restock: -> { RewardItem.change_stock!(item.id, 5) })

      expect(observed[:first]).to eq(first == :booking ? RewardRedemptionCreator::LOCKED_EVENT : RewardItem::RESTOCK_LOCKED_EVENT)
      expect(observed[:blocked_waiter_seen]).to be(true), "#{first} first: the other racer never waited"
      expect(booking).to be_a(RewardRedemptionCreator::Result)
      expect(restock).to be_a(RewardItem::StockChange)
      # Booking first: the restock waits and adds to the 0 left. Restock first: 1 → 6, then the booking.
      expect([ restock.before, restock.after ]).to eq([ before, after ]), "#{first} first"
      expect(item.reload.stock_qty).to eq(5)
      expect(RewardRedemption.where(reward_item_id: item.id, status: "pending_pickup").count).to eq(1)
    end
  end

  it "taking all 3 away and a booking, in both orders: one wins, stock never goes below zero" do
    store = store!

    # Booking first: 2 left, so taking 3 away is refused with what's left.
    member = member!(63)
    item = item!(stock: 3)
    booking, restock, observed = ordered_race(first: :booking, booking: -> { book(member, item, store) },
                                              restock: -> { RewardItem.change_stock!(item.id, -3) })
    expect(observed[:blocked_waiter_seen]).to be(true)
    expect(booking).to be_a(RewardRedemptionCreator::Result)
    expect(restock).to be_a(RewardItem::StockChangeRefused)
    expect([ restock.reason, restock.stock_qty ]).to eq([ :below_zero, 2 ])
    expect(item.reload.stock_qty).to eq(2)

    # Restock first: 0 left, so the booking is refused as out of stock.
    member = member!(64)
    item = item!(stock: 3)
    booking, restock, observed = ordered_race(first: :restock, booking: -> { book(member, item, store) },
                                              restock: -> { RewardItem.change_stock!(item.id, -3) })
    expect(observed[:blocked_waiter_seen]).to be(true)
    expect(restock).to be_a(RewardItem::StockChange)
    expect([ restock.before, restock.after ]).to eq([ 3, 0 ])
    expect(booking).to be_a(RewardRedemptionError)
    expect(booking.code).to eq("out_of_stock")
    expect(item.reload.stock_qty).to eq(0)
  end

  # Slice R6: the editor's absolute stock save, opened before a booking lands. Whichever takes the
  # item lock first, the booking is never written over: a save that waited behind the booking finds
  # a newer version than the one it opened and is refused (stale), and a save that went first sets
  # the stock the booking then takes one from.
  it "an editor stock save opened before a booking, in both orders: the booking is never overwritten" do
    store = store!
    { booking: [ :stale, 4 ], save: [ nil, 9 ] }.each_with_index do |(first, (refusal, stock_after)), n|
      member = member!(67 + n)
      item = item!(stock: 5)
      opened = item.reload.updated_at.utc.iso8601(6)
      save = -> { RewardItem.staff_save!(item.id, { stock_qty: 10 }, expected_updated_at: opened) }
      booking, saved, observed = ordered_race(first: first == :save ? :restock : :booking,
                                              booking: -> { book(member, item, store) }, restock: save,
                                              staff_event: RewardItem::STAFF_SAVE_LOCKED_EVENT)

      expect(observed[:blocked_waiter_seen]).to be(true), "#{first} first: the other racer never waited"
      expect(booking).to be_a(RewardRedemptionCreator::Result)
      expect(saved).to be_a(RewardItem::StaffSave)
      expect(saved.refusal).to eq(refusal), "#{first} first"
      # Booking first: 5 → 4 and the save of 10 is refused. Save first: 5 → 10, then the booking → 9.
      expect(item.reload.stock_qty).to eq(stock_after), "#{first} first"
      expect(RewardRedemption.where(reward_item_id: item.id, status: "pending_pickup").count).to eq(1)
    end
  end

  # audit_logs is append-only, so its rows stay; the assertions are scoped to this item.
  it "the same request key twice at once applies once" do
    item = item!(stock: 4)
    key = "spec-key-#{SecureRandom.hex(4)}"
    restock = lambda do
      RewardItem.change_stock!(item.id, 5, request_key: key) do |locked, was, now|
        AuditLog.record!(actor: nil, action: RewardItem::RESTOCK_AUDIT_ACTION, target_type: "RewardItem",
                         target_id: locked.id, metadata: { change: 5, stock_before: was, stock_after: now, request_key: key })
      end
    end
    results = nil
    observed = with_lock_probe { results = race(restock, restock) }
    expect(observed[:blocked_waiter_seen]).to be(true)
    expect(results).to all(be_a(RewardItem::StockChange))
    expect(results.map(&:replayed)).to contain_exactly(false, true)
    expect(results.map { |r| [ r.before, r.after ] }).to all(eq([ 4, 9 ]))
    expect(item.reload.stock_qty).to eq(9)
    expect(AuditLog.where(action: RewardItem::RESTOCK_AUDIT_ACTION, target_id: item.id.to_s).count).to eq(1)
  end

  it "four bookings and three +2 restocks at once: every change counts exactly once" do
    store = store!
    members = (63..66).map { |n| member!(n) }
    item = item!(stock: 2)

    results = nil
    observed = with_lock_probe do
      results = race(*members.map { |m| -> { book(m, item, store) } },
                     *3.times.map { -> { RewardItem.change_stock!(item.id, 2) } })
    end

    expect(observed[:blocked_waiter_seen]).to be(true)
    bookings = results.first(4)
    restocks = results.last(3)
    expect(restocks).to all(be_a(RewardItem::StockChange))
    unexpected = bookings.reject { |r| r.is_a?(RewardRedemptionCreator::Result) || (r.is_a?(RewardRedemptionError) && r.code == "out_of_stock") }
    expect(unexpected).to be_empty
    booked = bookings.count { |r| r.is_a?(RewardRedemptionCreator::Result) }
    expect(item.reload.stock_qty).to eq(2 + 6 - booked)
    expect(RewardRedemption.where(reward_item_id: item.id).count).to eq(booked)
    expect(item.stock_qty).to be >= 0
  end
end
