require "rails_helper"

# Slice R6: account closure cancels the account's waiting pickups (points back, item back in stock)
# while other people book, cancel, close or get marked no-show at the same moment. Separate threads
# and database connections, committed data, released together. Each example proves the racers
# really overlapped: the first one to hold the contended lock stays in its transaction until the
# database shows another racer's backend blocked behind it (pg_blocking_pids), and every example
# checks the points came back once and the stock came back once.
RSpec.describe "Rewards account closure concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @member_ids = []
    @item_ids = []
    @store_ids = []
    @brand = reward_brand(slug: "spec-closure-race-brand-#{SecureRandom.hex(4)}")
    # Slice R4: a no-show refunds here (the "refund" rule); the committed row gets its value back.
    @missed_policy = SiteSetting.current.rewards_missed_visit_policy
    visit_rules!(missed_policy: "refund")
  end

  # Same cleanup as reward_redemption_races_spec: committed rows go by id, and the ledger only lets
  # rows go inside the purge window on a development/test marker. Audit rows are append-only.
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
      ConsumerSession.where(consumer_account_id: @member_ids).delete_all
      ConsumerAccount.where(id: @member_ids).delete_all
      ConsentEvent.allow_purge_in_current_transaction!
      ConsentEvent.where(consumer_account_id: @member_ids).delete_all
      created_marker.destroy! if created_marker
    end
    Brand.where(id: @brand.id).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
    visit_rules!(missed_policy: @missed_policy)
  end

  let(:stock_returned) { RewardRedemptionRefund::STOCK_RETURNED_EVENT }
  let(:refund_locked) { RewardRedemptionRefund::LOCKED_EVENT }
  let(:booking_locked) { RewardRedemptionCreator::LOCKED_EVENT }

  def member!(suffix)
    account = create_active_member!(demo_phone(suffix))
    @member_ids << account.id
    grant_points!(account, 100, brand: @brand)
    account
  end

  def item!(stock: 5)
    item = shop_item!(slug: "spec-closure-race-#{SecureRandom.hex(3)}", points: 20, stock: stock)
    @item_ids << item.id
    item
  end

  def store!
    @store ||= begin
      store = shop_store!(slug: "spec-closure-race-store-#{SecureRandom.hex(3)}")
      @store_ids << store.id
      store
    end
  end

  def book(account, item)
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store!.slug,
                                 pickup_date: next_pickup_date(store!).iso8601, pickup_window: "am").redemption
  end

  def close(account) = ConsumerAccountClosure.call(account: account)

  def refunds(account) = RewardLedgerEntry.where(consumer_account_id: account.id, entry_kind: "redemption_refund")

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

  # The first racer to fire one of `events` stays in its transaction until another racer's backend
  # is blocked on it, then records that it saw one.
  def with_lock_probe(events)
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
    subscriptions = events.map { |event| ActiveSupport::Notifications.subscribe(event, &probe) }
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

  # `first` goes for its lock; `second` starts only once `first` holds it (`first_event`), and the
  # probe keeps `first` in its transaction until `second` is seen blocked behind it.
  # Returns [first's result, second's result, observed].
  def ordered_race(first:, first_event:, second:)
    locked = Queue.new
    # Subscribed before the probe, so the second racer is released before the first waits on it.
    signal = ActiveSupport::Notifications.subscribe(first_event) { locked << true }
    then_second = -> { locked.pop(timeout: 10) || raise("first racer never locked"); second.call }
    results = nil
    observed = with_lock_probe([ first_event ]) { results = race(first, then_second) }
    [ *results, observed ]
  ensure
    ActiveSupport::Notifications.unsubscribe(signal) if signal
  end

  it "two closures whose pickups share items, booked in opposite order: both close, nothing deadlocks" do
    hat = item!
    tee = item!
    alice = member!(71)
    bob = member!(72)
    # Opposite redemption-id order: Alice's tee pickup is older than her hat one; Bob's the reverse.
    book(alice, tee)
    book(bob, hat)
    book(alice, hat)
    book(bob, tee)
    expect([ hat.reload.stock_qty, tee.reload.stock_qty ]).to eq([ 3, 3 ])

    results = nil
    observed = with_lock_probe([ stock_returned ]) { results = race(-> { close(alice) }, -> { close(bob) }) }

    expect(results).to eq(%i[closed closed])
    expect(observed[:blocked_waiter_seen]).to be(true), "the two closures never waited on each other"
    [ alice, bob ].each do |member|
      expect(refunds(member).count).to eq(2)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
      expect(RewardRedemption.where(consumer_account_id: member.id).pluck(:status)).to all(eq("cancelled"))
    end
    expect([ hat.reload.stock_qty, tee.reload.stock_qty ]).to eq([ 5, 5 ])
  end

  it "a closure and someone else's booking of the same item, in both orders: both land once" do
    [ [ :closure, 73, 74 ], [ :booking, 75, 76 ] ].each do |first, a, b|
      item = item!(stock: 2)
      closing = member!(a)
      booker = member!(b)
      book(closing, item)
      expect(item.reload.stock_qty).to eq(1)

      closure = -> { close(closing) }
      booking = -> { book(booker, item) }
      one, two, observed =
        if first == :closure
          ordered_race(first: closure, first_event: stock_returned, second: booking)
        else
          ordered_race(first: booking, first_event: booking_locked, second: closure).then { |x, y, o| [ y, x, o ] }
        end

      expect(observed[:blocked_waiter_seen]).to be(true), "#{first} first: the other racer never waited"
      expect(one).to eq(:closed)
      expect(two).to be_a(RewardRedemption)
      expect(refunds(closing).count).to eq(1)
      expect(RewardLedgerEntry.balance_for(closing.id)).to eq(100)
      # 2, −1 (the closing member's pickup), +1 (its refund), −1 (the new booking).
      expect(item.reload.stock_qty).to eq(1), "#{first} first"
    end
  end

  # A closure and a staff no-show (or the member's own cancel from another device) on the same
  # pickup: whichever holds the member's lock first wins, the other finds it no longer waiting.
  {
    "a staff no-show" => lambda { |redemption|
      RewardPickupDesk.no_show!(redemption: redemption, staff_user: nil, action_key: "noshow-#{SecureRandom.hex(4)}",
                                override_window: true)
    },
    "the member's own cancel" => ->(redemption) { RewardRedemptionRefund.cancel!(redemption: redemption, source: "consumer") }
  }.each_with_index do |(name, other_action), index|
    it "a closure and #{name} on the same pickup, in both orders: refunded once, stock back once" do
      [ :closure, :other ].each_with_index do |first, n|
        item = item!(stock: 3)
        member = member!(80 + (index * 2) + n)
        redemption = book(member, item)
        expect(item.reload.stock_qty).to eq(2)

        closure = -> { close(member) }
        other = -> { other_action.call(redemption) }
        closure_result, other_result, observed =
          if first == :closure
            ordered_race(first: closure, first_event: refund_locked, second: other)
          else
            ordered_race(first: other, first_event: refund_locked, second: closure).then { |x, y, o| [ y, x, o ] }
          end

        expect(observed[:blocked_waiter_seen]).to be(true), "#{first} first: the other racer never waited"
        expect(closure_result).to eq(:closed)
        if first == :closure
          # The member's own cancel now meets a closed account under the lock (slice M2) and is
          # refused as signed out; staff paths still see the pickup is no longer pending.
          expected_error = name == "the member's own cancel" ? ConsumerAuthError : RewardRedemptionError
          expected_code = name == "the member's own cancel" ? "invalid_consumer_token" : "not_pending"
          expect(other_result).to be_a(expected_error)
          expect(other_result.code).to eq(expected_code)
          expect(redemption.reload.status).to eq("cancelled")
        else
          expect(other_result).not_to be_a(StandardError)
          expect(redemption.reload.status).to eq(name == "a staff no-show" ? "no_show" : "cancelled")
        end
        expect(refunds(member).count).to eq(1)
        expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
        expect(item.reload.stock_qty).to eq(3), "#{first} first"
        expect(ConsumerAccount.find(member.id)).to be_closed
      end
    end
  end
end
