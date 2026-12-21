require "rails_helper"

# p2.06: real races on Rewards shop redemptions, cancels and the 7-day expiry. Separate threads
# and database connections, committed data, all released together. Each example also proves the
# race was real rather than serialized by accident (the same probes as reward_qr_claim_races_spec):
#   1. every racer reaches the service's BEFORE_LOCK event (nothing locked yet) and waits there
#      until all of them have arrived, so they all go for the locks at the same moment; and
#   2. the first racer to hold the locks (LOCKED event) stays inside its transaction until the
#      database shows another racer's backend blocked on a lock.
RSpec.describe "Rewards shop redemption concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @member_ids = []
    @item_ids = []
    @store_ids = []
    # A brand this example owns (never a shared fixture slug), so teardown deletes only its own.
    @brand = reward_brand(slug: "spec-race-brand-#{SecureRandom.hex(4)}")
    # Slice R4: these races are about the refund paths, so missed visits refund here (the "refund"
    # rule). The committed settings row gets its own value back after each example.
    @missed_policy = SiteSetting.current.rewards_missed_visit_policy
    visit_rules!(missed_policy: "refund")
  end

  # Committed rows go by id (never by an encrypted column). The ledger only lets rows go inside the
  # purge window on a development/test marker, so the cleanup opens it for one transaction.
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
    visit_rules!(missed_policy: @missed_policy)
  end

  def member!(suffix, points:)
    account = create_active_member!(demo_phone(suffix))
    @member_ids << account.id
    grant_points!(account, points, brand: @brand) if points.positive?
    account
  end

  def item!(**attrs)
    item = shop_item!(**attrs)
    @item_ids << item.id
    item
  end

  def store!
    store = shop_store!(slug: "spec-race-store")
    @store_ids << store.id
    store
  end

  def redeem(account, item, store, now: nil)
    date = next_pickup_date(store, from: now || Time.current)
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: date.iso8601, pickup_window: "am", now: now)
  end

  # Runs each block in its own thread and connection; returns each block's value or exception.
  # Every racer's backend pid is recorded, so the probes only count a lock wait between racers.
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

  def with_overlap_probes(racers, before_event:, locked_event:)
    observed = { arrived_together: false, blocked_waiter_seen: false, wait_events: [] }
    arrivals = 0
    mutex = Mutex.new
    all_arrived = ConditionVariable.new
    first_locker = nil

    before_lock = ActiveSupport::Notifications.subscribe(before_event) do
      mutex.synchronize do
        arrivals += 1
        if arrivals == racers
          observed[:arrived_together] = true
          all_arrived.broadcast
        else
          deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
          while arrivals < racers
            remaining = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
            break if remaining <= 0

            all_arrived.wait(mutex, remaining)
          end
        end
      end
    end

    locked = ActiveSupport::Notifications.subscribe(locked_event) do
      is_first = mutex.synchronize { first_locker.nil? && (first_locker = Thread.current) }
      next unless is_first

      connection = ActiveRecord::Base.connection
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
      loop do
        waiting = racers_blocked_by_me(connection)
        if waiting.any?
          observed[:blocked_waiter_seen] = true
          observed[:wait_events] = waiting.map(&:last).uniq
          break
        end
        break if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

        sleep 0.01
      end
    end

    yield
    observed
  ensure
    ActiveSupport::Notifications.unsubscribe(before_lock) if before_lock
    ActiveSupport::Notifications.unsubscribe(locked) if locked
  end

  # Other racers whose lock wait is blocked by this backend (pg_blocking_pids). An unrelated
  # session waiting on some other lock never counts.
  def racers_blocked_by_me(connection)
    me = connection.select_value("SELECT pg_backend_pid()").to_i
    others = Array(@racer_pids) - [ me ]
    return [] if others.empty?

    connection.select_rows(<<~SQL)
      SELECT wait_event_type, wait_event FROM pg_stat_activity
      WHERE pid IN (#{others.map { |pid| Integer(pid) }.join(',')}) AND wait_event_type = 'Lock'
        AND #{Integer(me)} = ANY(pg_blocking_pids(pid))
    SQL
  end

  def creator_probes(racers, &block)
    with_overlap_probes(racers, before_event: RewardRedemptionCreator::BEFORE_LOCK_EVENT,
                                locked_event: RewardRedemptionCreator::LOCKED_EVENT, &block)
  end

  def refund_probes(racers, &block)
    with_overlap_probes(racers, before_event: RewardRedemptionRefund::BEFORE_LOCK_EVENT,
                                locked_event: RewardRedemptionRefund::LOCKED_EVENT, &block)
  end

  def unexpected_errors(results)
    results.select { |r| r.is_a?(Exception) && !r.is_a?(RewardRedemptionError) }
  end

  def refund_count(redemption)
    RewardLedgerEntry.where(reward_redemption_id: redemption.id, entry_kind: "redemption_refund").count
  end

  it "one member double-spending at once: one redemption, one 422, and the balance never goes negative" do
    store = store!
    member = member!(51, points: 100)
    hat = item!(slug: "spec-race-hat", points: 80, stock: 10)
    tee = item!(slug: "spec-race-tee", points: 80, stock: 10)

    results = nil
    observed = creator_probes(2) do
      results = race(-> { redeem(member, hat, store) }, -> { redeem(member, tee, store) })
    end

    expect(unexpected_errors(results)).to be_empty
    made = results.grep(RewardRedemptionCreator::Result)
    refused = results.grep(RewardRedemptionError)
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(20)
    expect(made.size).to eq(1)
    expect(refused.map(&:code)).to eq([ "insufficient_points" ])
    expect(RewardRedemption.where(consumer_account_id: member.id).count).to eq(1)
    expect(hat.reload.stock_qty + tee.reload.stock_qty).to eq(19)

    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: the redemptions did not overlap"
    # The same member on two different items: only the member's advisory lock serializes them.
    expect(observed[:wait_events]).to include("advisory")
  end

  it "one member firing five redemptions of five different items at once never spends more than the balance" do
    store = store!
    member = member!(52, points: 100)
    items = (1..5).map { |n| item!(slug: "spec-race-cap-#{n}", points: 30, stock: 10) }

    results = nil
    observed = creator_probes(5) { results = race(*items.map { |item| -> { redeem(member, item, store) } }) }

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer waited on the first: the redemptions ran serially"
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(10)
    expect(results.grep(RewardRedemptionCreator::Result).size).to eq(3)
    expect(results.grep(RewardRedemptionError).map(&:code)).to all(eq("insufficient_points"))
    expect(items.sum { |item| item.reload.stock_qty }).to eq(47)
  end

  # Slice TB-dash: the daily points limit is read under the member's lock, so racing redemptions
  # can't each see room under it. The settings row is seeded: the limit is put back after.
  it "one member with a daily limit firing five redemptions at once never spends past the limit" do
    setting = SiteSetting.current
    previous_cap = setting.rewards_daily_points_cap
    setting.update_columns(rewards_daily_points_cap: 100)
    store = store!
    member = member!(60, points: 500)
    items = (1..5).map { |n| item!(slug: "spec-race-daily-#{n}", points: 30, stock: 10) }

    results = nil
    observed = creator_probes(5) { results = race(*items.map { |item| -> { redeem(member, item, store) } }) }

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer waited on the first: the redemptions ran serially"
    expect(observed[:wait_events]).to include("advisory")
    # 3 x 30 = 90 fits under 100; a fourth would make 120.
    expect(results.grep(RewardRedemptionCreator::Result).size).to eq(3)
    expect(results.grep(RewardRedemptionError).map(&:code)).to all(eq("daily_points_limit"))
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(500 - 90)
    expect(RewardRedemption.where(consumer_account_id: member.id).sum(:points_spent)).to eq(90)
  ensure
    SiteSetting.where(id: setting.id).update_all(rewards_daily_points_cap: previous_cap) if setting
  end

  it "two members racing for the last one: one redemption, one 409 out_of_stock, stock_qty ends at 0" do
    store = store!
    first = member!(53, points: 100)
    second = member!(54, points: 100)
    last = item!(slug: "spec-race-last", points: 50, stock: 1)

    results = nil
    observed = creator_probes(2) do
      results = race(-> { redeem(first, last, store) }, -> { redeem(second, last, store) })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: the redemptions did not overlap"
    # Different members take different advisory locks, so they meet on the item's row lock.
    expect(observed[:wait_events]).to all(match(/transactionid|tuple/))

    made = results.grep(RewardRedemptionCreator::Result)
    refused = results.grep(RewardRedemptionError)
    expect(made.size).to eq(1)
    expect(refused.map { |e| [ e.code, e.status ] }).to eq([ [ "out_of_stock", :conflict ] ])
    expect(last.reload.stock_qty).to eq(0)
    loser = made.first.redemption.consumer_account_id == first.id ? second : first
    expect(RewardLedgerEntry.balance_for(loser.id)).to eq(100)
  end

  it "two members racing for the last place in a visit window: one booking, one 409 visit_window_full" do
    store = store!
    store.update!(visit_window_capacity: 1)
    first = member!(61, points: 100)
    second = member!(62, points: 100)
    hat = item!(slug: "spec-race-window-hat", points: 30, stock: 5)
    tee = item!(slug: "spec-race-window-tee", points: 30, stock: 5)

    results = nil
    observed = with_overlap_probes(2, before_event: RewardRedemptionCreator::BEFORE_LOCK_EVENT,
                                      locked_event: StoreVisitSchedule::CAPACITY_LOCKED_EVENT) do
      results = race(-> { redeem(first, hat, store) }, -> { redeem(second, tee, store) })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: the bookings did not overlap"
    # Different members and items: only the (store, day) capacity lock serializes them.
    expect(observed[:wait_events]).to include("advisory")
    made = results.grep(RewardRedemptionCreator::Result)
    refused = results.grep(RewardRedemptionError)
    expect(made.size).to eq(1)
    expect(refused.map { |e| [ e.code, e.status ] }).to eq([ [ "visit_window_full", :conflict ] ])
    expect(RewardRedemption.where(pickup_store_id: store.id).count).to eq(1)
    expect(hat.reload.stock_qty + tee.reload.stock_qty).to eq(9)
  end

  it "five members racing for three left: exactly three redemptions, stock_qty never below 0" do
    store = store!
    members = (55..59).map { |n| member!(n, points: 100) }
    item = item!(slug: "spec-race-three", points: 50, stock: 3)

    results = nil
    observed = creator_probes(5) { results = race(*members.map { |m| -> { redeem(m, item, store) } }) }

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer waited on the first: the redemptions ran serially"
    expect(results.grep(RewardRedemptionCreator::Result).size).to eq(3)
    expect(results.grep(RewardRedemptionError).map(&:code)).to eq(%w[out_of_stock out_of_stock])
    expect(item.reload.stock_qty).to eq(0)
  end

  it "member cancel and staff cancel at once: one refund entry, stock +1 once, the other 409" do
    store = store!
    member = member!(60, points: 100)
    item = item!(slug: "spec-race-cancel", points: 40, stock: 2)
    redemption = redeem(member, item, store).redemption
    staff = StaffUser.create!(email: "race-staff-#{SecureRandom.hex(3)}@example.test", full_name: "Synthetic Race Staff")

    results = nil
    observed = refund_probes(2) do
      results = race(
        -> { RewardRedemptionRefund.cancel!(redemption: redemption, source: "consumer") },
        -> { RewardRedemptionRefund.cancel!(redemption: redemption, source: "staff", staff_user: staff) }
      )
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: the cancels did not overlap"
    expect(results.grep(RewardRedemptionRefund::Result).size).to eq(1)
    expect(results.grep(RewardRedemptionError).map { |e| [ e.code, e.status ] }).to eq([ [ "not_pending", :conflict ] ])
    expect(refund_count(redemption)).to eq(1)
    expect(item.reload.stock_qty).to eq(2)
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
    expect(redemption.reload.status).to eq("cancelled")
  ensure
    # Audit rows are append-only and carry plain ids (no foreign key), so the staff row can go.
    StaffUser.where(id: staff.id).delete_all if staff
  end

  it "a cancel racing the 7-day expiry: exactly one refund and one stock_qty + 1" do
    store = store!
    member = member!(61, points: 100)
    item = item!(slug: "spec-race-expiry", points: 40, stock: 2)
    redemption = redeem(member, item, store, now: 12.days.ago).redemption
    expect(redemption.expires_at).to be < Time.current

    results = nil
    observed = refund_probes(2) do
      results = race(
        -> { RewardRedemptionRefund.cancel!(redemption: redemption, source: "consumer") },
        -> { RewardRedemptionRefund.expire!(redemption: redemption) }
      )
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: cancel and expiry did not overlap"
    expect(results.grep(RewardRedemptionRefund::Result).size).to eq(1)
    # The loser is either the cancel (409) or the expiry (nothing to do).
    loser = results.find { |r| !r.is_a?(RewardRedemptionRefund::Result) }
    expect(loser.nil? || (loser.is_a?(RewardRedemptionError) && loser.code == "not_pending")).to be(true)
    expect(refund_count(redemption)).to eq(1)
    expect(item.reload.stock_qty).to eq(2)
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
    expect(%w[cancelled expired]).to include(redemption.reload.status)
  end

  # p2.07: the pickup desk takes the same locks (member, then the redemption row), so a hand-over
  # and a cancel, a no-show or the expiry never both win.
  def desk_staff!
    staff = StaffUser.create!(email: "desk-staff-#{SecureRandom.hex(3)}@example.test", full_name: "Synthetic Desk Staff")
    (@desk_staff_ids ||= []) << staff.id
    staff
  end

  def fulfill_at_desk(redemption, staff, key: "desk-#{SecureRandom.hex(6)}")
    RewardPickupDesk.fulfill!(redemption: redemption, staff_user: staff, action_key: key, id_checked: true)
  end

  after { StaffUser.where(id: @desk_staff_ids).delete_all if @desk_staff_ids }

  it "a hand-over racing a staff cancel: exactly one wins (409 for a cancel that lost, 422 for a hand-over that lost)" do
    store = store!
    member = member!(65, points: 100)
    item = item!(slug: "spec-race-desk-cancel", points: 40, stock: 2)
    redemption = redeem(member, item, store).redemption
    clerk = desk_staff!

    results = nil
    observed = refund_probes(2) do
      results = race(
        -> { fulfill_at_desk(redemption, clerk) },
        -> { RewardRedemptionRefund.cancel!(redemption: redemption, source: "staff", staff_user: clerk) }
      )
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: hand-over and cancel did not overlap"
    expect(results.count { |r| r.is_a?(RewardPickupDesk::Result) || r.is_a?(RewardRedemptionRefund::Result) }).to eq(1)
    refusal = results.grep(RewardRedemptionError).sole
    if redemption.reload.status == "fulfilled"
      expect([ refusal.code, refusal.status ]).to eq([ "not_pending", :conflict ])
      expect(refund_count(redemption)).to eq(0)
      expect(item.reload.stock_qty).to eq(1)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(60)
    else
      expect(redemption.status).to eq("cancelled")
      expect([ refusal.code, refusal.status ]).to eq([ "not_collectable", :unprocessable_content ])
      expect(refund_count(redemption)).to eq(1)
      expect(item.reload.stock_qty).to eq(2)
      expect(redemption.id_checked_at).to be_nil
    end
  end

  it "a hand-over racing the 7-day expiry: exactly one wins and a collected pickup is never refunded" do
    store = store!
    member = member!(66, points: 100)
    item = item!(slug: "spec-race-desk-expiry", points: 40, stock: 2)
    redemption = redeem(member, item, store, now: 12.days.ago).redemption
    clerk = desk_staff!

    results = nil
    observed = refund_probes(2) do
      results = race(-> { fulfill_at_desk(redemption, clerk) }, -> { RewardRedemptionRefund.expire!(redemption: redemption) })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: hand-over and expiry did not overlap"
    if redemption.reload.status == "fulfilled"
      expect(results.last).to be_nil
      expect(refund_count(redemption)).to eq(0)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(60)
    else
      expect(redemption.status).to eq("expired")
      expect([ results.first.code, results.first.status ]).to eq([ "not_collectable", :unprocessable_content ])
      expect(refund_count(redemption)).to eq(1)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
    end
  end

  it "two devices handing over the same pickup: one hand-over, the other 409 already collected" do
    store = store!
    member = member!(67, points: 100)
    item = item!(slug: "spec-race-desk-two", points: 40, stock: 2)
    redemption = redeem(member, item, store).redemption
    first = desk_staff!
    second = desk_staff!

    results = nil
    observed = refund_probes(2) do
      results = race(-> { fulfill_at_desk(redemption, first) }, -> { fulfill_at_desk(redemption, second) })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:blocked_waiter_seen]).to be(true), "the second device never waited on the first"
    expect(results.grep(RewardPickupDesk::Result).size).to eq(1)
    refusal = results.grep(RewardRedemptionError).sole
    expect([ refusal.code, refusal.status ]).to eq([ "already_collected", :conflict ])
    expect(refusal.message).to match(/\AAlready collected at \d{1,2}:\d{2} [AP]M by Synthetic Desk Staff\.\z/)
    expect(AuditLog.where(action: "reward_redemption.fulfilled", target_id: redemption.id.to_s).count).to eq(1)
  end

  it "a double tap (the same key twice at once) hands over once and replays the other" do
    store = store!
    member = member!(68, points: 100)
    item = item!(slug: "spec-race-desk-tap", points: 40, stock: 2)
    redemption = redeem(member, item, store).redemption
    clerk = desk_staff!
    key = "tap-#{SecureRandom.hex(6)}"

    results = nil
    observed = refund_probes(2) do
      results = race(-> { fulfill_at_desk(redemption, clerk, key: key) }, -> { fulfill_at_desk(redemption, clerk, key: key) })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:blocked_waiter_seen]).to be(true), "the retry never waited on the first tap"
    expect(results.map(&:replayed)).to contain_exactly(false, true)
    expect(AuditLog.where(action: "reward_redemption.fulfilled", target_id: redemption.id.to_s).count).to eq(1)
    expect(redemption.reload).to have_attributes(status: "fulfilled", staff_action_key: key)
  end

  it "a no-show racing a hand-over: exactly one wins and the points come back at most once" do
    store = store!
    member = member!(69, points: 100)
    item = item!(slug: "spec-race-desk-noshow", points: 40, stock: 2)
    redemption = redeem(member, item, store, now: 3.days.ago).redemption
    clerk = desk_staff!

    results = nil
    observed = refund_probes(2) do
      results = race(
        -> { fulfill_at_desk(redemption, clerk) },
        -> { RewardPickupDesk.no_show!(redemption: redemption, staff_user: clerk, action_key: "ns-#{SecureRandom.hex(6)}") }
      )
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked: hand-over and no-show did not overlap"
    expect(results.grep(RewardPickupDesk::Result).size).to eq(1)
    refusal = results.grep(RewardRedemptionError).sole
    if redemption.reload.status == "fulfilled"
      expect([ refusal.code, refusal.status ]).to eq([ "already_collected", :conflict ])
      expect(refund_count(redemption)).to eq(0)
    else
      expect(redemption.status).to eq("no_show")
      expect([ refusal.code, refusal.status ]).to eq([ "not_collectable", :unprocessable_content ])
      expect(refund_count(redemption)).to eq(1)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
      expect(item.reload.stock_qty).to eq(2)
    end
  end

  # Both workers run the job's real refund path (RewardRedemptionRefund.expire!) on this example's
  # own pickup only, so another due pickup in the database can't change the outcome. Both must
  # reach the pickup before either refunds it.
  it "two expiry workers on the same due pickup refund it once" do
    store = store!
    member = member!(62, points: 100)
    item = item!(slug: "spec-race-two-runs", points: 40, stock: 1)
    redemption = redeem(member, item, store, now: 12.days.ago).redemption

    results = nil
    observed = refund_probes(2) do
      results = race(-> { RewardRedemptionRefund.expire!(redemption: redemption) },
                     -> { RewardRedemptionRefund.expire!(redemption: redemption) })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "the second expiry never waited: the workers ran serially"
    expect(results.grep(RewardRedemptionRefund::Result).size).to eq(1)
    expect(results.count(nil)).to eq(1)
    expect(refund_count(redemption)).to eq(1)
    expect(item.reload.stock_qty).to eq(1)
    expect(redemption.reload).to have_attributes(status: "expired")
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)
  end

  it "checks the new hours after waiting for a store edit, before spending points or taking stock" do
    store = store!
    member = member!(67, points: 100)
    item = item!(slug: "spec-race-hours", points: 40, stock: 2)
    editing = Queue.new
    edit, booking = race(
      lambda do
        store.with_lock do
          store.update!(pickup_slots: [ { start: "14:00", end: "16:00" } ])
          editing << true
          deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
          while racers_blocked_by_me(ActiveRecord::Base.connection).empty?
            raise "booking did not wait for the store edit" if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

            sleep 0.01
          end
          :saved
        end
      end,
      lambda do
        editing.pop(timeout: 10) || raise("store edit never started")
        redeem(member, item, store)
      end
    )
    expect(edit).to eq(:saved)
    expect(booking).to be_a(RewardRedemptionError)
    expect(booking.code).to eq("invalid_pickup_window")
    expect(balance_of(member)).to eq(100)
    expect(item.reload.stock_qty).to eq(2)
    expect(store.reward_redemptions).to be_empty
  end

  # A booking holding its pickup store (FOR KEY SHARE) while staff delete that store: the removal
  # must wait, then see the new pickup and answer :in_use. Never a foreign-key error for either.
  it "a store removal racing a booking at that store waits, then reports the store in use" do
    store = store!
    member = member!(63, points: 100)
    item = item!(slug: "spec-race-store", points: 40, stock: 2)
    start_removal = Queue.new
    observed = { blocked_waiter_seen: false }

    holder = ActiveSupport::Notifications.subscribe(RewardRedemptionCreator::STORE_LOCKED_EVENT) do
      start_removal << true
      connection = ActiveRecord::Base.connection
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 5
      loop do
        waiting = racers_blocked_by_me(connection)
        if waiting.any?
          observed[:blocked_waiter_seen] = true
          break
        end
        break if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

        sleep 0.01
      end
    end

    results = race(
      -> { redeem(member, item, store) },
      lambda do
        start_removal.pop(timeout: 10) || raise("the booking never reached its store")
        PickupStoreRemoval.call(store: store)
      end
    )

    expect(results.select { |r| r.is_a?(Exception) }).to be_empty, results.inspect
    expect(results.first).to be_a(RewardRedemptionCreator::Result)
    expect(results.last).to eq(:in_use)
    expect(observed[:blocked_waiter_seen]).to be(true), "the removal never waited on the booking's store lock"
    expect(PickupStore.exists?(store.id)).to be(true)
    expect(RewardRedemption.where(pickup_store_id: store.id).count).to eq(1)
  ensure
    ActiveSupport::Notifications.unsubscribe(holder) if holder
  end

  # The member app's retry after a lost response, sent while the first request is still in flight:
  # the member lock and the unique (account, request_key) index make it one redemption, one spend.
  it "two requests with the same request_key at once book once; the other replays the original" do
    store = store!
    member = member!(64, points: 100)
    item = item!(slug: "spec-race-same-key", points: 40, stock: 5)
    key = "intent-#{SecureRandom.hex(8)}"
    book = lambda do
      RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                   pickup_date: next_pickup_date(store).iso8601, pickup_window: "am", request_key: key)
    end

    results = nil
    observed = creator_probes(2) { results = race(book, book) }

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:blocked_waiter_seen]).to be(true), "the retry never waited on the first request"
    made = results.grep(RewardRedemptionCreator::Result)
    expect(made.map(&:replayed)).to contain_exactly(false, true)
    expect(made.map { |r| r.redemption.confirmation_code }.uniq.size).to eq(1)
    expect(RewardRedemption.where(consumer_account_id: member.id).count).to eq(1)
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(60)
    expect(item.reload.stock_qty).to eq(4)
  end
end
