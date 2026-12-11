require "rails_helper"

# Slice M2: a staff points adjustment against the member's own redemption, two adjustments at
# once, and a double-tapped adjustment. Separate threads and database connections, committed data,
# released together. The first racer to hold the member's lock stays in its transaction until the
# database shows the other blocked behind it (pg_blocking_pids), so the two really overlapped. Each
# example checks the balance never went below zero and nothing landed twice.
RSpec.describe "Rewards member adjustment concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @member_ids = []
    @item_ids = []
    @store_ids = []
    @staff_ids = []
    @brand = reward_brand(slug: "spec-adjust-race-brand-#{SecureRandom.hex(4)}")
  end

  # Same cleanup as consumer_account_closure_races_spec, plus the staff rows (after the ledger,
  # which points at them with ON DELETE RESTRICT). Audit rows are append-only.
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
      StaffUser.where(id: @staff_ids).delete_all
      created_marker.destroy! if created_marker
    end
    Brand.where(id: @brand.id).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
  end

  let(:adjust_locked) { AdminMemberActions::ADJUST_LOCKED_EVENT }
  let(:booking_locked) { RewardRedemptionCreator::LOCKED_EVENT }

  def member!(suffix, points: 100)
    account = create_active_member!(demo_phone(suffix))
    @member_ids << account.id
    grant_points!(account, points, brand: @brand)
    account
  end

  def staff!
    tag = SecureRandom.hex(4)
    staff = StaffUser.create!(email: "adjust-race-#{tag}@example.test", full_name: "Synthetic Adjuster #{tag}")
    @staff_ids << staff.id
    staff
  end

  def item!(points:)
    item = shop_item!(slug: "spec-adjust-race-#{SecureRandom.hex(3)}", points: points, stock: 5)
    @item_ids << item.id
    item
  end

  def store!
    @store ||= begin
      store = shop_store!(slug: "spec-adjust-race-store-#{SecureRandom.hex(3)}")
      @store_ids << store.id
      store
    end
  end

  def book(account, item)
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store!.slug,
                                 pickup_date: next_pickup_date(store!).iso8601, pickup_window: "am").redemption
  end

  def adjust(account, staff, points, key: SecureRandom.uuid)
    AdminMemberActions.adjust_points!(account: account, staff_user: staff, owner: false, points: points,
                                      reason: "correction", note: "Race spec", request_key: key)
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
  def ordered_race(first:, first_event:, second:)
    locked = Queue.new
    signal = ActiveSupport::Notifications.subscribe(first_event) { locked << true }
    then_second = -> { locked.pop(timeout: 10) || raise("first racer never locked"); second.call }
    results = nil
    observed = with_lock_probe([ first_event ]) { results = race(first, then_second) }
    [ *results, observed ]
  ensure
    ActiveSupport::Notifications.unsubscribe(signal) if signal
  end

  it "an adjustment and the member's redemption that can't both fit: in both orders, exactly the later one is refused" do
    staff = staff!
    [ [ :adjustment, 81 ], [ :redemption, 82 ] ].each do |first, suffix|
      account = member!(suffix)
      item = item!(points: 30)
      adjustment = -> { adjust(account, staff, -80) }
      redemption = -> { book(account, item) }
      racers = first == :adjustment ? [ adjustment, adjust_locked, redemption ] : [ redemption, booking_locked, adjustment ]

      first_result, second_result, observed = ordered_race(first: racers[0], first_event: racers[1], second: racers[2])

      expect(observed[:blocked_waiter_seen]).to be(true), "#{first} first: the racers never overlapped"
      if first == :adjustment
        expect(first_result).to be_a(AdminMemberActions::Adjusted)
        expect(second_result).to be_a(RewardRedemptionError).and(have_attributes(code: "insufficient_points"))
        expect(RewardLedgerEntry.balance_for(account.id)).to eq(20)
        expect(item.reload.stock_qty).to eq(5)
      else
        expect(first_result).to be_a(RewardRedemption)
        expect(second_result).to be_a(AdminMemberActions::Refused).and(have_attributes(code: "would_go_negative"))
        expect(RewardLedgerEntry.balance_for(account.id)).to eq(70)
      end
    end
  end

  it "two staff taking points at once can't take the balance below zero" do
    account = member!(83)
    first, second = staff!, staff!

    results = nil
    observed = with_lock_probe([ adjust_locked ]) do
      results = race(-> { adjust(account, first, -60) }, -> { adjust(account, second, -60) })
    end

    expect(observed[:blocked_waiter_seen]).to be(true), "the two adjustments never waited on each other"
    expect(results.count { |r| r.is_a?(AdminMemberActions::Adjusted) }).to eq(1)
    expect(results.count { |r| r.is_a?(AdminMemberActions::Refused) && r.code == "would_go_negative" }).to eq(1)
    expect(RewardLedgerEntry.balance_for(account.id)).to eq(40)
  end

  it "a double tap (one request key, two requests at once) lands one adjustment" do
    account = member!(84)
    staff = staff!
    key = SecureRandom.uuid

    results = nil
    observed = with_lock_probe([ adjust_locked ]) do
      results = race(-> { adjust(account, staff, 25, key: key) }, -> { adjust(account, staff, 25, key: key) })
    end

    expect(observed[:blocked_waiter_seen]).to be(true)
    expect(results).to all(be_a(AdminMemberActions::Adjusted))
    expect(results.map(&:replayed)).to contain_exactly(false, true)
    expect(RewardLedgerEntry.where(consumer_account_id: account.id, entry_kind: "staff_adjustment").count).to eq(1)
    expect(RewardLedgerEntry.balance_for(account.id)).to eq(125)
  end
end
