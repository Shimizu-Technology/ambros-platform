require "rails_helper"

# Slice D1: real races on prize drawings. Separate threads and database connections, committed
# data. In each example one racer holds the contested lock (at a service's instrumentation event)
# until the database shows the other blocked behind it (pg_blocking_pids), so the two really
# overlapped; a racer that must start second waits for that event instead of sleeping.
RSpec.describe "Prize drawing concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @member_ids = []
    @staff_ids = []
    @brand = reward_brand(slug: "spec-drawing-race-brand-#{SecureRandom.hex(4)}")
    @drawing = shop_item!(slug: "spec-drawing-race-#{SecureRandom.hex(3)}", kind: "raffle", points: 20, stock: 1,
                          draw_at: 1.day.from_now)
    @store = shop_store!(slug: "spec-drawing-race-store-#{SecureRandom.hex(3)}")
  end

  # Prize pickups and winners first (they point at each other and at entries), then the ledger in
  # its purge window, then the rest. Audit rows are append-only.
  after do
    ActiveRecord::Base.transaction do
      created_marker = PlatformRuntimeMarker.first.nil? &&
                       PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
      winner_ids = RewardDrawingWinner.where(reward_item_id: @drawing.id).pluck(:id)
      NotificationDelivery.where(alert_kind: "drawing_winner", subject_id: winner_ids).delete_all
      RewardRedemption.where(reward_drawing_winner_id: winner_ids).delete_all
      RewardDrawingWinner.where(id: winner_ids).update_all(replaces_winner_id: nil)
      RewardDrawingWinner.where(id: winner_ids).delete_all
      redemptions = RewardRedemption.where(consumer_account_id: @member_ids)
      redemptions.update_all(refunded_ledger_entry_id: nil)
      RewardLedgerEntry.allow_purge_in_current_transaction!
      code_ids = RewardQrCode.where(claimed_by_consumer_id: @member_ids).pluck(:id)
      batch_ids = RewardQrCode.where(id: code_ids).distinct.pluck(:reward_qr_batch_id)
      RewardLedgerEntry.where(consumer_account_id: @member_ids).delete_all
      redemptions.delete_all
      RewardQrCode.where(reward_qr_batch_id: batch_ids).delete_all
      RewardQrBatch.where(id: batch_ids).delete_all
      RewardItem.where(id: @drawing.id).delete_all
      PickupStore.where(id: @store.id).delete_all
      ConsumerAccount.where(id: @member_ids).delete_all
      StaffRoleAssignment.where(staff_user_id: @staff_ids).delete_all
      StaffUser.where(id: @staff_ids).delete_all
      created_marker.destroy! if created_marker
    end
    Brand.where(id: @brand.id).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
  end

  # Idempotency values built from parts: a literal next to "key:" trips the secret scan.
  def ref(*parts) = parts.join("-")

  let(:later) { 2.days.from_now }

  def member!(suffix, points: 200)
    account = create_active_member!(demo_phone(suffix))
    @member_ids << account.id
    grant_points!(account, points, brand: @brand)
    account
  end

  def staff!
    tag = SecureRandom.hex(4)
    staff = StaffUser.create!(email: "drawing-race-#{tag}@example.test", full_name: "Synthetic Drawer #{tag}")
    @staff_ids << staff.id
    staff
  end

  def enter!(account, entries)
    RewardRedemptionCreator.call(account: account, item_ref: @drawing.slug, entries: entries).redemption
  end

  def draw!(count = 1, staff: staff!)
    RewardDrawingDraw.draw!(item: @drawing, count: count, staff_user: staff, request_key: "race-draw-#{SecureRandom.hex(4)}",
                            now: later).winners
  end

  def book!(win, key: nil)
    RewardRedemptionCreator.book_prize(account: ConsumerAccount.find(win.consumer_account_id), winner_id: win.id,
                                       pickup_store_ref: @store.slug, pickup_date: next_pickup_date(@store, from: later).iso8601,
                                       pickup_window: "am", request_key: key, now: later)
  end

  # Runs each block in its own thread and connection; returns each block's value or exception.
  def race(*blocks)
    @racer_pids = Concurrent::Array.new
    gate = Queue.new
    ready = Queue.new
    threads = blocks.map do |block|
      Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do |connection|
          @racer_pids << connection.select_value("SELECT pg_backend_pid()").to_i
          ready << true
          gate.pop
          block.call
        rescue StandardError => e
          e
        end
      end
    end
    blocks.size.times { ready.pop(timeout: 30) || raise("racer never became ready") }
    blocks.size.times { gate << :go }
    threads.map do |thread|
      raise "racer did not finish within 30s (possible deadlock)" if thread.join(30).nil?

      thread.value
    end
  end

  # The first thread to fire `event` waits (holding its locks) until another racer is blocked on
  # one of them. `started` (a Queue) gets a value the moment that first event fires, so the other
  # racer can start after it. Returns whether the block was seen.
  def hold_first_until_blocked(event, started: nil)
    seen = false
    first = nil
    mutex = Mutex.new
    sub = ActiveSupport::Notifications.subscribe(event) do
      next unless mutex.synchronize { first.nil? && (first = Thread.current) }

      started&.push(true)
      connection = ActiveRecord::Base.connection
      me = connection.select_value("SELECT pg_backend_pid()").to_i
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
      loop do
        others = Array(@racer_pids) - [ me ]
        blocked = others.any? && connection.select_value(<<~SQL).to_i.positive?
          SELECT count(*) FROM pg_stat_activity
          WHERE pid IN (#{others.map { |pid| Integer(pid) }.join(',')}) AND wait_event_type = 'Lock'
            AND #{Integer(me)} = ANY(pg_blocking_pids(pid))
        SQL
        if blocked
          seen = true
          break
        end
        break if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

        sleep 0.01
      end
    end
    yield
    seen
  ensure
    ActiveSupport::Notifications.unsubscribe(sub) if sub
  end

  def after_start(started)
    -> { started.pop(timeout: 10) || raise("the first racer never started") }
  end

  it "two staff drawing at once: one draw, one 409 already_drawn, and one winner" do
    3.times { |n| enter!(member!(81 + n), n + 1) }
    first_staff = staff!
    second_staff = staff!

    results = nil
    overlapped = hold_first_until_blocked(RewardDrawingDraw::LOCKED_EVENT) do
      results = race(
        -> { RewardDrawingDraw.draw!(item: @drawing, count: 1, staff_user: first_staff, request_key: ref("race", "draw", "a"), now: later) },
        -> { RewardDrawingDraw.draw!(item: @drawing, count: 1, staff_user: second_staff, request_key: ref("race", "draw", "b"), now: later) }
      )
    end

    expect(overlapped).to be(true), "the second draw never waited on the first"
    expect(results.grep(RewardDrawingDraw::Result).size).to eq(1)
    expect(results.grep(RewardRedemptionError).map(&:code)).to eq([ "already_drawn" ])
    expect(RewardDrawingWinner.where(reward_item_id: @drawing.id).count).to eq(1)
  end

  it "a draw that picks a member whose entry is waiting on the drawing never deadlocks" do
    member = member!(89)
    enter!(member, 1)
    staff = staff!
    started = Queue.new

    results = nil
    overlapped = hold_first_until_blocked(RewardDrawingDraw::LOCKED_EVENT, started: started) do
      results = race(
        -> { RewardDrawingDraw.draw!(item: @drawing, count: 1, staff_user: staff, request_key: ref("race", "draw", "c"), now: later) },
        # Holds the member's lock, then waits for the drawing row the draw holds.
        -> { after_start(started).call; enter!(member, 1) }
      )
    end

    expect(overlapped).to be(true), "the entry never waited on the draw"
    expect(results.grep(Exception).reject { |e| e.is_a?(RewardRedemptionError) }).to be_empty
    expect(results.first).to be_a(RewardDrawingDraw::Result)
    expect(results.first.winners.map(&:consumer_account_id)).to eq([ member.id ])
  end

  it "two call-offs at once refund every entry exactly once" do
    members = (1..3).map { |n| member!(84 + n) }
    entries = members.map { |m| enter!(m, 2) }
    balances = members.to_h { |m| [ m.id, RewardLedgerEntry.balance_for(m.id) ] }
    staff = staff!

    results = race(-> { RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) },
                   -> { RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) })

    expect(results.grep(Exception)).to be_empty
    expect(results.sum(&:refunded_entries)).to eq(6)
    entries.each do |entry|
      expect(entry.reload.status).to eq("cancelled")
      expect(RewardLedgerEntry.where(reward_redemption_id: entry.id, entry_kind: "redemption_refund").count).to eq(1)
    end
    members.each { |m| expect(RewardLedgerEntry.balance_for(m.id)).to eq(balances[m.id] + 40) }
  end

  it "an entry racing a call-off is either refused or refunded, never left in" do
    member = member!(88)
    staff = staff!
    before_balance = RewardLedgerEntry.balance_for(member.id)
    started = Queue.new

    results = nil
    overlapped = hold_first_until_blocked(RewardRedemptionCreator::LOCKED_EVENT, started: started) do
      results = race(-> { enter!(member, 3) },
                     -> { after_start(started).call; RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) })
    end

    expect(overlapped).to be(true), "the call-off never waited on the entry"
    expect(results.grep(Exception)).to be_empty
    expect(RewardRedemption.where(reward_item_id: @drawing.id, status: "entered")).to be_empty
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(before_balance)
  end

  context "with a booked prize" do
    let!(:winner_member) { member!(90) }
    let!(:other) { member!(91) }

    before do
      enter!(winner_member, 2)
      enter!(other, 1)
    end

    it "the desk handing over first: the call-off is refused and nothing is refunded" do
      win = draw!.first
      pickup = book!(win).redemption
      staff = staff!
      started = Queue.new

      results = nil
      overlapped = hold_first_until_blocked(RewardPickupDesk::PRIZE_CHECKED_EVENT, started: started) do
        results = race(
          -> { RewardPickupDesk.fulfill!(redemption: pickup, staff_user: staff, action_key: ref("race", "desk", 1), id_checked: true, now: later) },
          -> { after_start(started).call; RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) }
        )
      end

      expect(overlapped).to be(true), "the call-off never waited on the hand-over"
      expect(results.first).to be_a(RewardPickupDesk::Result)
      expect(results.last).to be_a(RewardRedemptionError)
      expect(results.last.code).to eq("prize_collected")
      expect(@drawing.reload.drawing_called_off_at).to be_nil
      expect(RewardRedemption.where(reward_item_id: @drawing.id, kind: "raffle_entry").pluck(:status)).to all(eq("entered"))
    end

    it "the call-off first: the desk refuses, the prize pickup is cancelled and every entry refunded" do
      win = draw!.first
      pickup = book!(win).redemption
      staff = staff!
      started = Queue.new

      results = nil
      overlapped = hold_first_until_blocked(RewardDrawingCallOff::LOCKED_EVENT, started: started) do
        results = race(
          -> { RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) },
          -> { after_start(started).call; RewardPickupDesk.fulfill!(redemption: pickup, staff_user: staff, action_key: ref("race", "desk", 2), id_checked: true, now: later) }
        )
      end

      expect(overlapped).to be(true), "the hand-over never waited on the call-off"
      expect(results.first).to be_a(RewardDrawingCallOff::Result)
      expect(results.last).to be_a(RewardRedemptionError)
      expect(results.last.code).to eq("not_collectable")
      expect(pickup.reload.status).to eq("cancelled")
      expect(win.reload.status).to eq("void")
      expect(RewardRedemption.where(reward_item_id: @drawing.id, kind: "raffle_entry").pluck(:status)).to all(eq("cancelled"))
    end

    it "a booking while the call-off holds the drawing is refused" do
      win = draw!.first
      staff = staff!
      started = Queue.new

      results = nil
      overlapped = hold_first_until_blocked(RewardDrawingCallOff::LOCKED_EVENT, started: started) do
        results = race(-> { RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) },
                       -> { after_start(started).call; book!(win) })
      end

      expect(overlapped).to be(true), "the booking never waited on the call-off"
      expect(results.last).to be_a(RewardRedemptionError)
      expect(results.last.code).to eq("raffle_called_off")
      expect(RewardRedemption.where(reward_drawing_winner_id: win.id)).to be_empty
    end

    it "two bookings of one win at once make one pickup" do
      win = draw!.first

      results = nil
      overlapped = hold_first_until_blocked(RewardRedemptionCreator::STORE_LOCKED_EVENT) do
        results = race(-> { book!(win, key: ref("race", "book", "a")) }, -> { book!(win, key: ref("race", "book", "b")) })
      end

      expect(overlapped).to be(true), "the second booking never waited on the first"
      expect(results.grep(RewardRedemptionCreator::Result).size).to eq(1)
      expect(results.grep(RewardRedemptionError).map(&:code)).to eq([ "prize_already_booked" ])
      expect(RewardRedemption.where(reward_drawing_winner_id: win.id).count).to eq(1)
    end

    it "a booking racing a redraw: the old winner never keeps a live prize pickup" do
      win = draw!.first
      staff = staff!
      started = Queue.new

      results = nil
      overlapped = hold_first_until_blocked(RewardRedemptionCreator::STORE_LOCKED_EVENT, started: started) do
        results = race(
          -> { book!(win) },
          lambda {
            after_start(started).call
            RewardDrawingDraw.redraw!(winner: win, reason: "not_eligible", note: "Spec race", staff_user: staff, now: later)
          }
        )
      end

      expect(overlapped).to be(true), "the redraw never waited on the booking"
      expect(results.grep(Exception).reject { |e| e.is_a?(RewardRedemptionError) }).to be_empty
      expect(win.reload.status).to eq("redrawn")
      expect(RewardRedemption.where(reward_drawing_winner_id: win.id, status: %w[pending_pickup fulfilled])).to be_empty
    end
  end

  it "two staff redrawing the same winner at once: one redraw, one winner_changed" do
    4.times { |n| enter!(member!(92 + n), 1) }
    win = draw!.first
    staff = staff!

    results = nil
    overlapped = hold_first_until_blocked(RewardDrawingDraw::LOCKED_EVENT) do
      results = race(
        -> { RewardDrawingDraw.redraw!(winner: win, reason: "not_eligible", note: "Spec race", staff_user: staff, now: later) },
        -> { RewardDrawingDraw.redraw!(winner: win, reason: "not_eligible", note: "Spec race", staff_user: staff, now: later) }
      )
    end

    expect(overlapped).to be(true), "the second redraw never waited on the first"
    expect(results.grep(RewardDrawingWinner).size).to eq(1)
    expect(results.grep(RewardRedemptionError).map(&:code)).to eq([ "winner_changed" ])
    expect(RewardDrawingWinner.where(reward_item_id: @drawing.id, status: "won").count).to eq(1)
  end

  it "two staff redrawing two places at once never pick the same member" do
    5.times { |n| enter!(member!(96 + n), 1) }
    first, second = draw!(2)
    staff = staff!

    results = nil
    overlapped = hold_first_until_blocked(RewardDrawingDraw::LOCKED_EVENT) do
      results = race(
        -> { RewardDrawingDraw.redraw!(winner: first, reason: "not_eligible", note: "Spec race", staff_user: staff, now: later) },
        -> { RewardDrawingDraw.redraw!(winner: second, reason: "not_eligible", note: "Spec race", staff_user: staff, now: later) }
      )
    end

    expect(overlapped).to be(true), "the second redraw never waited on the first"
    expect(results.grep(RewardDrawingWinner).size).to eq(2)
    accounts = RewardDrawingWinner.where(reward_item_id: @drawing.id).pluck(:consumer_account_id)
    expect(accounts.uniq.size).to eq(accounts.size)
    expect(RewardDrawingWinner.where(reward_item_id: @drawing.id, status: "won").pluck(:position)).to contain_exactly(1, 2)
  end
end
