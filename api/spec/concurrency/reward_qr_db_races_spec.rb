require "rails_helper"

# Two-connection races on the Rewards QR database guards. In each example connection A does its
# write inside an open transaction and holds it; connection B then starts the conflicting write;
# the spec waits until pg_stat_activity shows B blocked on a lock (so the race really happened);
# then A commits and B finishes. Each race runs in both orders.
RSpec.describe "Rewards QR database races" do
  self.use_transactional_tests = false

  let(:tobacco_error) { /tobacco/ }

  before { @preexisting_brand_ids = Brand.pluck(:id) }

  after do
    purge_committed_reward_rows!
    ConsumerAccount.delete_all
    # By slug too: an around hook can create the brand before the before hook above runs.
    Brand.where(slug: "spec-race-lager").or(Brand.where.not(id: @preexisting_brand_ids)).delete_all
  end

  def with_conn(&block)
    ActiveRecord::Base.connection_pool.with_connection(&block)
  end

  def lock_waiter?
    ActiveRecord::Base.connection.select_value(<<~SQL).to_i.positive?
      SELECT count(*) FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
    SQL
  end

  def wait_for_lock_waiter(timeout = 10)
    deadline = Time.now + timeout
    sleep 0.02 until lock_waiter? || Time.now > deadline
    lock_waiter?
  end

  # Returns [first's outcome, second's outcome, whether second was seen blocked]. An outcome is
  # :committed or the exception raised.
  def hold_then_race(first:, second:, before_release: nil)
    first_ready = Queue.new
    release = Queue.new
    holder = Thread.new do
      with_conn do
        ActiveRecord::Base.transaction do
          first.call
          first_ready << :ready
          release.pop
        end
        :committed
      end
    rescue StandardError => e
      first_ready << e
      e
    end

    ready = first_ready.pop(timeout: 10)
    raise ready if ready.is_a?(Exception)
    raise "first transaction never became ready" if ready.nil?

    racer = Thread.new do
      with_conn do
        ActiveRecord::Base.transaction { second.call }
        :committed
      end
    rescue StandardError => e
      e
    end
    blocked = wait_for_lock_waiter
    before_release&.call
    release << :go
    [ holder.join(15)&.value, racer.join(15)&.value, blocked ]
  ensure
    release << :go
    holder&.join(5)
    racer&.join(5)
  end

  def insert_batch(brand)
    RewardQrBatch.connection.execute(<<~SQL)
      INSERT INTO reward_qr_batches (public_reference, label, brand_id, points_value, codes_count, expires_at,
                                     pdf_generated_at, created_at, updated_at)
      VALUES ('QRB-RACE#{SecureRandom.alphanumeric(6).upcase}', 'Race', #{brand.id}, 10, 3,
              now() + interval '1 day', now(), now(), now())
    SQL
  end

  def move_brand(brand, category, corporate_only: false)
    Brand.connection.execute(
      "UPDATE brands SET brand_category_id = #{category.id}, is_tobacco_corporate_only = #{corporate_only} WHERE id = #{brand.id}"
    )
  end

  describe "batch insert vs moving its brand into tobacco (FOR SHARE on the brand and category)" do
    let!(:brand) { reward_brand(slug: "spec-race-lager") }
    let(:tobacco) { reward_category("tobacco") }

    it "insert first: the reclassification waits, then is refused" do
      first, second, blocked = hold_then_race(
        first: -> { insert_batch(brand) },
        second: -> { move_brand(brand, tobacco, corporate_only: true) }
      )
      expect(blocked).to be(true)
      expect(first).to eq(:committed)
      expect(second).to be_a(ActiveRecord::StatementInvalid)
      expect(second.message).to match(/referenced by reward_qr_batches and cannot be reclassified as tobacco/)
      expect(brand.reload.brand_category.slug).to eq("beer")
    end

    it "reclassification first: the insert waits, then is refused" do
      first, second, blocked = hold_then_race(
        first: -> { move_brand(brand, tobacco, corporate_only: true) },
        second: -> { insert_batch(brand) }
      )
      expect(blocked).to be(true)
      expect(first).to eq(:committed)
      expect(second).to be_a(ActiveRecord::StatementInvalid)
      expect(second.message).to match(/reward_qr_batches cannot reference a tobacco brand/)
      expect(RewardQrBatch.where(brand_id: brand.id)).to be_empty
    end

    it "an eligible brand with no conflict still inserts" do
      expect { insert_batch(brand) }.to change { RewardQrBatch.where(brand_id: brand.id).count }.by(1)
    end
  end

  describe "renaming a category to tobacco vs moving a batched brand into it (serialized on the category row)" do
    # Every category slug is unique and the test database may already hold all seven (CI seeds
    # it), so the seeded tobacco category is parked under a free slug for these examples and put
    # back afterwards.
    let!(:brand) { reward_brand(slug: "spec-race-lager") }
    let!(:target) { reward_category("wine") }

    around do |example|
      tobacco = BrandCategory.find_by(slug: "tobacco")
      spare = BrandCategory.find_by(slug: "specialty-other")
      spare_attrs = spare&.attributes
      if tobacco
        spare&.delete
        tobacco.update_columns(slug: "specialty-other", regulated_category: false)
      end
      create_qr_batch!(brand: brand)
      example.run
    ensure
      BrandCategory.where(id: target.id).update_all(slug: "wine", regulated_category: true)
      if tobacco
        BrandCategory.where(id: tobacco.id).update_all(slug: "tobacco", regulated_category: true)
        BrandCategory.insert_all!([ spare_attrs ]) if spare_attrs
      end
    end

    def rename_to_tobacco(category)
      BrandCategory.connection.execute("UPDATE brand_categories SET slug = 'tobacco' WHERE id = #{category.id}")
    end

    it "rename first: the brand move waits, then is refused" do
      first, second, blocked = hold_then_race(
        first: -> { rename_to_tobacco(target) },
        second: -> { move_brand(brand, target) }
      )
      expect(blocked).to be(true)
      expect(first).to eq(:committed)
      expect(second).to be_a(ActiveRecord::StatementInvalid)
      expect(second.message).to match(/cannot be reclassified as tobacco/)
      expect(brand.reload.brand_category.slug).to eq("beer")
    end

    it "brand move first: the rename waits, then is refused" do
      first, second, blocked = hold_then_race(
        first: -> { move_brand(brand, target) },
        second: -> { rename_to_tobacco(target) }
      )
      expect(blocked).to be(true)
      expect(first).to eq(:committed)
      expect(second).to be_a(ActiveRecord::StatementInvalid)
      expect(second.message).to match(/holds brands referenced by reward_qr_batches and cannot become tobacco/)
      expect(target.reload.slug).to eq("wine")
    end
  end

  describe "claim time is read after the code lock" do
    it "a claim that waits on the code lock past the expiry gets 410, not points" do
      batch, tokens = create_qr_batch!(points: 15, expires_at: 2.seconds.from_now)
      member = create_active_member!(demo_phone(1))
      code_id = RewardQrCode.find_by_token(tokens[0]).id

      first, second, blocked = hold_then_race(
        first: -> { RewardQrCode.lock.find(code_id) },
        second: -> { RewardQrClaim.call(account: member, raw_code: tokens[0]) },
        # Hold the code row until the batch has expired: the claim already holds its account lock
        # (and would have read the time) but is still waiting on the code.
        before_release: -> { sleep 0.05 until Time.current > batch.expires_at + 0.2 }
      )
      expect(blocked).to be(true)
      expect(first).to eq(:committed)
      expect(second).to be_a(RewardClaimError)
      expect(second.status).to eq(:gone)
      expect(second.code).to eq("qr_code_expired")
      expect(RewardLedgerEntry.count).to eq(0)
    end
  end

  describe "full-wipe preview purge vs a concurrent claim" do
    before do
      # The job's preview check reads the marker; a committed preview marker could never be deleted
      # again, so that read is stubbed. The ledger and claim triggers accept this database's own
      # development/test marker (created here if the database has none).
      @created_marker = PlatformRuntimeMarker.first.nil? &&
                        PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
      allow(PlatformRuntimeMarker).to receive(:first).and_return(PlatformRuntimeMarker.new(platform_environment: "preview"))
      allow(AuditLog).to receive(:record!) # its append-only row would outlive the example
    end

    after { PlatformRuntimeMarker.where(platform_environment: "test").delete_all if @created_marker }

    def consistent_claims?
      RewardQrCode.where.not(claimed_at: nil).all? do |code|
        RewardLedgerEntry.where(reward_qr_code_id: code.id, consumer_account_id: code.claimed_by_consumer_id).count == 1
      end && RewardLedgerEntry.all.all? do |entry|
        RewardQrCode.find(entry.reward_qr_code_id).claimed_by_consumer_id == entry.consumer_account_id
      end
    end

    it "a member who joined after the snapshot claims while the wipe runs: the claim waits, then earns a reset card" do
      _batch, tokens = create_qr_batch!(points: 30)
      old_member = create_active_member!(demo_phone(1))
      RewardQrClaim.call(account: old_member, raw_code: tokens[0])

      paused = Queue.new
      resume = Queue.new
      subscriber = ActiveSupport::Notifications.subscribe(PreviewPiiPurgeJob::LEDGER_PURGED_EVENT) do
        paused << true
        resume.pop(timeout: 15)
      end

      purge = Thread.new do
        with_conn { PreviewPiiPurgeJob.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" }) }
      rescue StandardError => e
        e
      end
      expect(paused.pop(timeout: 10)).to be(true)

      # Joined after the purge took its account snapshot, so the purge holds no lock on this row.
      late_member = create_active_member!(demo_phone(2))
      claim = Thread.new do
        with_conn { RewardQrClaim.call(account: late_member, raw_code: tokens[1]) }
      rescue StandardError => e
        e
      end
      blocked = wait_for_lock_waiter(3)
      resume << true

      purge_result = purge.join(15)&.value
      claim_result = claim.join(15)&.value
      ActiveSupport::Notifications.unsubscribe(subscriber)

      expect(purge_result).to include(purge_all: true)
      expect(blocked).to be(true), "the claim never waited on the purge's code lock"
      expect(claim_result).to be_a(RewardQrClaim::Result)
      expect(claim_result).to have_attributes(replayed: false, points_earned: 30, balance: 30)
      expect(consistent_claims?).to be(true)
      expect(RewardLedgerEntry.where(consumer_account_id: late_member.id).count).to eq(1)
      expect(RewardQrCode.find_by_token(tokens[0]).claimed_at).to be_nil # the old member's card was reset
    ensure
      resume << true
      ActiveSupport::Notifications.unsubscribe(subscriber) if subscriber
      purge&.join(5)
      claim&.join(5)
    end
  end
end
