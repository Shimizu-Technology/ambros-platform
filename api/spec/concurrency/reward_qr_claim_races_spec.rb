require "rails_helper"

# Real races on RewardQrClaim: separate threads and database connections, committed data, all
# released together. Each example also proves the race was real rather than serialized by accident:
#   1. every racer reaches RewardQrClaim's BEFORE_LOCK_EVENT (code looked up, no lock yet) and waits
#      there until all of them have arrived, so they all go for the locks at the same moment; and
#   2. the first racer to hold the locks (LOCKED_EVENT) stays inside its transaction until the
#      database shows another racer's backend blocked on a lock, so the second claim provably
#      queued behind the first instead of running after it.
RSpec.describe "Rewards QR claim and void concurrency" do
  self.use_transactional_tests = false

  # The test database may be seeded (CI's db:prepare seeds it), so only rows this file created go.
  before { @preexisting_category_ids = BrandCategory.pluck(:id) }

  after do
    purge_committed_reward_rows!
    ConsumerAccount.delete_all
    Brand.where(slug: "spec-lager").delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
  end

  # Runs each block in its own thread and connection; returns each block's value or exception.
  def race(*blocks)
    ready = Queue.new
    gate = Queue.new
    threads = blocks.map do |block|
      Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do |connection|
          connection.select_value("SELECT 1")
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

  # Subscribes the two overlap probes for the duration of the block. Returns what they observed.
  def with_overlap_probes(racers, before_event: RewardQrClaim::BEFORE_LOCK_EVENT, locked_event: RewardQrClaim::LOCKED_EVENT)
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

      # Still holding every lock: wait until some other racer's backend is blocked on a lock.
      connection = ActiveRecord::Base.connection
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
      loop do
        waiting = connection.select_rows(<<~SQL)
          SELECT wait_event_type, wait_event FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
        SQL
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

  def unexpected_errors(results)
    results.select { |result| result.is_a?(Exception) && !result.is_a?(RewardClaimError) }
  end

  it "credits simultaneous retries once per member, without blocking a different member's credit" do
    raw = "SYN-aBc123456789"
    batch = LegacyRewardBatch.create!(reference: "race", points: 25, use_policy: "per_member_once",
                                      valid_from: 1.day.ago, valid_until: 1.day.from_now)
    code = batch.legacy_reward_codes.create!(code_hmac_hash: LegacyRewardCode.digest(raw))
    member = create_active_member!(demo_phone(1))
    other = create_active_member!(demo_phone(2))
    racers = [ member, member, other ].map do |account|
      -> { RewardQrClaim.call(account: account, raw_code: raw, legacy: true) }
    end

    results = nil
    observed = with_overlap_probes(3) { results = race(*racers) }
    expect(observed).to include(arrived_together: true, blocked_waiter_seen: true)
    expect(results.grep(Hash).size).to eq(2)
    expect(results.grep(RewardClaimError).map(&:status)).to eq([ :conflict ])
    expect(RewardLedgerEntry.pluck(:consumer_account_id)).to contain_exactly(member.id, other.id)
  ensure
    code&.delete
    batch&.delete
  end

  it "serializes simultaneous legacy claims and credits only one member" do
    raw = "SYN-aBc123456789"
    batch = LegacyRewardBatch.create!(reference: "race", points: 25, use_policy: "single_use",
                                      valid_from: 1.day.ago, valid_until: 1.day.from_now)
    code = batch.legacy_reward_codes.create!(code_hmac_hash: LegacyRewardCode.digest(raw))
    racers = [ 1, 2 ].map do |n|
      member = create_active_member!(demo_phone(n))
      -> { RewardQrClaim.call(account: member, raw_code: raw, legacy: true) }
    end

    results = nil
    observed = with_overlap_probes(2) { results = race(*racers) }
    expect(observed).to include(arrived_together: true, blocked_waiter_seen: true)
    expect(results.grep(Hash)).to contain_exactly(include(points_earned: 25))
    expect(results.grep(RewardClaimError).map(&:status)).to eq([ :conflict ])
    expect(RewardLedgerEntry.sole.entry_kind).to eq("legacy_code_claim")
  ensure
    code&.delete
    batch&.delete
  end

  it "two accounts scanning the same code at once: exactly one earn and one 409, and they really overlapped" do
    _batch, tokens = create_qr_batch!(points: 40)
    first = create_active_member!(demo_phone(1))
    second = create_active_member!(demo_phone(2))

    results = nil
    observed = with_overlap_probes(2) do
      results = race(
        -> { RewardQrClaim.call(account: first, raw_code: tokens[0]) },
        -> { RewardQrClaim.call(account: second, raw_code: tokens[0]) }
      )
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no racer was ever blocked on a lock: the claims did not overlap"
    # Different members take different advisory locks, so they meet on the code's row lock.
    expect(observed[:wait_events]).to all(match(/transactionid|tuple/))

    earned = results.grep(RewardQrClaim::Result)
    refused = results.grep(RewardClaimError)
    expect(earned.size).to eq(1)
    expect(earned.first).to have_attributes(replayed: false, points_earned: 40, balance: 40)
    expect(refused.map { |e| [ e.status, e.message ] }).to eq([ [ :conflict, "Already claimed" ] ])

    expect(RewardLedgerEntry.count).to eq(1)
    winner = RewardLedgerEntry.sole.consumer_account_id
    expect([ first.id, second.id ]).to include(winner)
    expect(RewardQrCode.find_by_token(tokens[0]).claimed_by_consumer_id).to eq(winner)
  end

  it "the same account retrying concurrently: one earn, the rest idempotent replays, zero duplicate points" do
    _batch, tokens = create_qr_batch!(points: 40)
    member = create_active_member!(demo_phone(1))

    results = nil
    observed = with_overlap_probes(3) do
      results = race(*Array.new(3) { -> { RewardQrClaim.call(account: member, raw_code: tokens[0]) } })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed[:arrived_together]).to be(true)
    expect(observed[:blocked_waiter_seen]).to be(true), "no retry was ever blocked on a lock: the retries did not overlap"
    # One member's retries queue on its ConsumerAuthLock advisory lock.
    expect(observed[:wait_events]).to include("advisory")

    expect(results).to all(be_a(RewardQrClaim::Result))
    expect(results.count { |r| !r.replayed }).to eq(1)
    expect(results.count(&:replayed)).to eq(2)
    expect(results.map(&:points_earned).uniq).to eq([ 40 ])
    expect(results.map(&:balance).uniq).to eq([ 40 ])
    expect(RewardLedgerEntry.where(consumer_account_id: member.id).count).to eq(1)
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(40)
  end

  it "N accounts on one code: still exactly one earn" do
    racers = [ ActiveRecord::Base.connection_pool.size - 1, 6 ].min
    expect(racers).to be >= 3
    _batch, tokens = create_qr_batch!(points: 10)
    members = Array.new(racers) { |i| create_active_member!(demo_phone(i + 1)) }

    results = nil
    observed = with_overlap_probes(racers) do
      results = race(*members.map { |m| -> { RewardQrClaim.call(account: m, raw_code: tokens[0]) } })
    end

    expect(unexpected_errors(results)).to be_empty
    expect(observed).to include(arrived_together: true, blocked_waiter_seen: true)
    expect(results.grep(RewardQrClaim::Result).size).to eq(1)
    expect(results.grep(RewardClaimError).map(&:status).uniq).to eq([ :conflict ])
    expect(RewardLedgerEntry.count).to eq(1)
  end

  # audit_logs is append-only, so this example's rows stay; it counts only its own batch's rows.
  it "two staff voiding one batch at once: one void and one audit row, and they really overlapped" do
    batch, = create_qr_batch!
    results = nil
    observed = with_overlap_probes(
      2, before_event: RewardQrBatchVoider::BEFORE_LOCK_EVENT, locked_event: RewardQrBatchVoider::LOCKED_EVENT
    ) do
      results = race(*Array.new(2) { -> { RewardQrBatchVoider.call(batch: RewardQrBatch.find(batch.id), staff_user: nil) } })
    end

    expect(results.grep(Exception)).to be_empty
    expect(observed).to include(arrived_together: true, blocked_waiter_seen: true)
    expect(results.sort_by { |r| r ? 0 : 1 }).to eq([ true, false ])
    expect(batch.reload.voided_at).to be_present
    expect(AuditLog.where(action: "reward_qr_batch.voided", target_id: batch.id.to_s).count).to eq(1)
  end
end
