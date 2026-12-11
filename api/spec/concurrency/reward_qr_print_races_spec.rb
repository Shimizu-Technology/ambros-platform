require "rails_helper"

# Slice Q6: two-connection races on a batch's one-time card file. Connection A takes the batch row
# lock inside an open transaction and holds it; connection B starts the conflicting step; the spec
# waits until pg_stat_activity shows B blocked on that lock (so the race really happened), then A
# commits and B finishes.
RSpec.describe "Rewards QR card file races" do
  self.use_transactional_tests = false

  let(:storage) { PrivateDocumentStorage::MemoryAdapter.new }

  around do |example|
    @preexisting_brand_ids = Brand.pluck(:id)
    @preexisting_category_ids = BrandCategory.pluck(:id)
    example.run
  end

  before { PrivateDocumentStorage.adapter = storage }

  after do
    purge_committed_reward_rows!
    Brand.where.not(id: @preexisting_brand_ids).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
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

  # Runs `first` in a held transaction, then `second` on another connection; returns both values
  # (or the exceptions raised) and whether `second` was seen blocked.
  def hold_then_race(first:, second:)
    first_ready = Queue.new
    release = Queue.new
    holder = Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        ActiveRecord::Base.transaction do
          value = first.call
          first_ready << :ready
          release.pop
          value
        end
      end
    rescue StandardError => e
      first_ready << e
      e
    end
    ready = first_ready.pop(timeout: 10)
    raise ready if ready.is_a?(Exception)

    racer = Thread.new do
      ActiveRecord::Base.connection_pool.with_connection { second.call }
    rescue StandardError => e
      e
    end
    blocked = wait_for_lock_waiter
    release << :go
    [ holder.join(15)&.value, racer.join(15)&.value, blocked ]
  ensure
    release << :go
  end

  def ready_batch
    batch = RewardQrBatch.create!(brand: reward_brand, label: "Race batch", points_value: 10, codes_count: 3,
                                  expires_at: 30.days.from_now)
    RewardQrPrintJob.perform_now(batch.id, "https://api.example.test")
    batch.reload
  end

  it "gives the file to one of two staff downloading at once" do
    batch = ready_batch
    download = -> { RewardQrPrintFile.download!(batch: RewardQrBatch.find(batch.id), staff_user: nil) }

    first, second, blocked = hold_then_race(first: download, second: download)

    expect(blocked).to be(true)
    expect(first).to be_a(RewardQrPrintFile::Link)
    expect(second).to be_a(RewardQrPrintFile::NotReady)
    expect(second.code).to eq("reward_qr_file_already_downloaded")
    expect(storage.presigned_gets.size).to eq(1)
    expect(AuditLog.where(action: "reward_qr_batch.file_downloaded", target_id: batch.id.to_s).count).to eq(1)
  end

  it "saves no codes when a void commits while the job is about to save them" do
    batch = RewardQrBatch.create!(brand: reward_brand, label: "Race batch", points_value: 10, codes_count: 3,
                                  expires_at: 30.days.from_now)
    void = -> { RewardQrBatchVoider.call(batch: RewardQrBatch.find(batch.id), staff_user: nil) }
    job = -> { RewardQrPrintJob.perform_now(batch.id, "https://api.example.test") }

    _voided, _job, blocked = hold_then_race(first: void, second: job)

    expect(blocked).to be(true)
    expect(batch.reload).to have_attributes(print_status: "failed", print_storage_key: nil)
    expect(batch.voided_at).to be_present
    expect(batch.reward_qr_codes).to be_empty
    expect(storage.objects).to be_empty
  end

  it "never deletes a file under a download that committed first" do
    batch = ready_batch
    key = batch.print_storage_key
    # The download comes a second before the 24 hours are up; the purge a second after.
    deadline = batch.print_file_expires_at
    download = -> { RewardQrPrintFile.download!(batch: RewardQrBatch.find(batch.id), staff_user: nil, now: deadline - 1.second) }
    purge = -> { RewardQrPrintFile.purge_due!(now: deadline + 1.second) }

    link, deleted, blocked = hold_then_race(first: download, second: purge)

    expect(blocked).to be(true)
    expect(link).to be_a(RewardQrPrintFile::Link)
    expect(deleted).to eq(0)
    expect(storage.objects).to have_key(key)
    expect(batch.reload.print_status).to eq("downloaded")
  end

  it "refuses a download that waited on a void: the void commits first and the file is deleted" do
    batch = ready_batch
    key = batch.print_storage_key
    void = -> { RewardQrBatchVoider.call(batch: RewardQrBatch.find(batch.id), staff_user: nil) }
    download = -> { RewardQrPrintFile.download!(batch: RewardQrBatch.find(batch.id), staff_user: nil) }

    _voided, refused, blocked = hold_then_race(first: void, second: download)

    expect(blocked).to be(true)
    expect(refused).to be_a(RewardQrPrintFile::NotReady)
    expect(refused.code).to eq("reward_qr_batch_void")
    expect(storage.presigned_gets).to be_empty
    expect(RewardQrPrintFile.purge_due!).to eq(1)
    expect(storage.objects).not_to have_key(key)
    expect(batch.reload.print_status).to eq("deleted")
  end

  it "keeps one set of codes when two print jobs for one batch commit at once" do
    batch = RewardQrBatch.create!(brand: reward_brand, label: "Race batch", points_value: 10, codes_count: 3,
                                  expires_at: 30.days.from_now)
    job = -> { RewardQrPrintJob.perform_now(batch.id, "https://api.example.test") }

    hold_then_race(first: job, second: job).then { |_first, _second, blocked| expect(blocked).to be(true) }

    batch.reload
    expect(batch.print_status).to eq("ready")
    expect(batch.reward_qr_codes.count).to eq(3)
    # The loser's file was deleted; only the winner's stays.
    expect(storage.objects.keys).to eq([ batch.print_storage_key ])
    expect(storage.deleted_keys.size).to eq(1)
  end
end
