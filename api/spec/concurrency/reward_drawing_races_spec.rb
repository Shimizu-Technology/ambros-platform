require "rails_helper"

# Slice D1: real races on prize drawings. Separate threads and database connections, committed
# data, released together. In each example the first racer to hold the contested lock stays in its
# transaction until the database shows the other blocked behind it (pg_blocking_pids), so the two
# really overlapped.
RSpec.describe "Prize drawing concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @member_ids = []
    @staff_ids = []
    @brand = reward_brand(slug: "spec-drawing-race-brand-#{SecureRandom.hex(4)}")
    @drawing = shop_item!(slug: "spec-drawing-race-#{SecureRandom.hex(3)}", kind: "raffle", points: 20, stock: 1,
                          draw_at: 1.day.from_now)
  end

  # Winners first (they point at entries), then the ledger in its purge window, then the rest.
  # Audit rows are append-only.
  after do
    ActiveRecord::Base.transaction do
      created_marker = PlatformRuntimeMarker.first.nil? &&
                       PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
      NotificationDelivery.where(alert_kind: "drawing_winner").delete_all
      redemptions = RewardRedemption.where(consumer_account_id: @member_ids)
      redemptions.update_all(refunded_ledger_entry_id: nil, reward_drawing_winner_id: nil)
      RewardDrawingWinner.where(reward_item_id: @drawing.id).where.not(replaces_winner_id: nil).delete_all
      RewardDrawingWinner.where(reward_item_id: @drawing.id).delete_all
      RewardLedgerEntry.allow_purge_in_current_transaction!
      code_ids = RewardQrCode.where(claimed_by_consumer_id: @member_ids).pluck(:id)
      batch_ids = RewardQrCode.where(id: code_ids).distinct.pluck(:reward_qr_batch_id)
      RewardLedgerEntry.where(consumer_account_id: @member_ids).delete_all
      redemptions.delete_all
      RewardQrCode.where(reward_qr_batch_id: batch_ids).delete_all
      RewardQrBatch.where(id: batch_ids).delete_all
      RewardItem.where(id: @drawing.id).delete_all
      ConsumerAccount.where(id: @member_ids).delete_all
      StaffRoleAssignment.where(staff_user_id: @staff_ids).delete_all
      StaffUser.where(id: @staff_ids).delete_all
      created_marker.destroy! if created_marker
    end
    Brand.where(id: @brand.id).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
  end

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

  # The first thread to fire `event` waits (inside its transaction) until another racer is blocked
  # on one of its locks. Returns whether that was seen.
  def hold_first_until_blocked(event)
    seen = false
    first = nil
    mutex = Mutex.new
    sub = ActiveSupport::Notifications.subscribe(event) do
      next unless mutex.synchronize { first.nil? && (first = Thread.current) }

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

  it "two staff drawing at once: one draw, one 409 already_drawn, and one winner" do
    3.times { |n| enter!(member!(81 + n), n + 1) }
    first_staff = staff!
    second_staff = staff!
    later = 2.days.from_now

    results = nil
    overlapped = hold_first_until_blocked(RewardDrawingDraw::LOCKED_EVENT) do
      results = race(
        -> { RewardDrawingDraw.draw!(item: @drawing, count: 1, staff_user: first_staff, request_key: "race-draw-aaaa", now: later) },
        -> { RewardDrawingDraw.draw!(item: @drawing, count: 1, staff_user: second_staff, request_key: "race-draw-bbbb", now: later) }
      )
    end

    expect(overlapped).to be(true), "the second draw never waited on the first"
    expect(results.grep(RewardDrawingDraw::Result).size).to eq(1)
    expect(results.grep(RewardRedemptionError).map(&:code)).to eq([ "already_drawn" ])
    expect(RewardDrawingWinner.where(reward_item_id: @drawing.id).count).to eq(1)
  end

  it "two call-offs at once refund every entry exactly once" do
    members = (1..3).map { |n| member!(84 + n) }
    entries = members.map { |m| enter!(m, 2) }
    balances = members.to_h { |m| [ m.id, RewardLedgerEntry.balance_for(m.id) ] }
    staff = staff!

    results = race(-> { RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) },
                   -> { RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) })

    expect(results.grep(Exception)).to be_empty
    expect(results.sum(&:refunded_entries)).to eq(3)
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

    results = nil
    overlapped = hold_first_until_blocked(RewardRedemptionCreator::LOCKED_EVENT) do
      results = race(-> { enter!(member, 3) }, -> { sleep 0.05; RewardDrawingCallOff.call!(item: @drawing, staff_user: staff) })
    end

    expect(overlapped).to be(true), "the call-off never waited on the entry"
    expect(results.grep(Exception)).to be_empty
    expect(RewardRedemption.where(reward_item_id: @drawing.id, status: "entered")).to be_empty
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(before_balance)
  end
end
