require "rails_helper"

# p2.08: a preview purge that crashes part-way leaves nothing half-deleted. Committed data and a
# real transaction (no test transaction around it), so the rollback seen here is the database's.
RSpec.describe "Preview PII purge rollback" do
  self.use_transactional_tests = false

  class SimulatedCrash < StandardError; end

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @preexisting_brand_ids = Brand.pluck(:id)
    # The job's preview check reads the marker; a committed preview marker could never be deleted
    # again, so that read is stubbed. The ledger and consent triggers accept this database's own
    # test marker (created here if the database has none).
    @created_marker = PlatformRuntimeMarker.first.nil? &&
                      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
    allow(PlatformRuntimeMarker).to receive(:first).and_return(PlatformRuntimeMarker.new(platform_environment: "preview"))
    allow(AuditLog).to receive(:record!) # its append-only row would outlive the example

    @store = shop_store!(slug: "spec-rollback-store")
    @item = shop_item!(slug: "spec-rollback-hat-#{SecureRandom.hex(3)}", points: 20, stock: 5)
    @member = create_active_member!(demo_phone(41))
    ConsumerTokens.issue!(@member)
    grant_points!(@member, 100)
    book = lambda do
      RewardRedemptionCreator.call(account: @member, item_ref: @item.slug, pickup_store_ref: @store.slug,
                                   pickup_date: next_pickup_date(@store).iso8601, pickup_window: "am").redemption
    end
    book.call
    # A cancelled pickup: its refund entry and the redemption point at each other, the link the
    # purge clears first.
    RewardRedemptionRefund.cancel!(redemption: book.call, source: "consumer")
    ConsentEvent.create!(channel: "sms", action: "opt_out", source: "preferences", occurred_at: Time.current,
                         contact_hmac: ConsentEvent.contact_hmac("sms", @member.phone_e164), consumer_account_id: @member.id)
    @interest = NotifyInterest.create!(consumer_account: @member, target_type: "reward_item", target_id: @item.id)
  end

  after do
    allow(PlatformRuntimeMarker).to receive(:first).and_call_original
    ActiveRecord::Base.transaction do
      RewardRedemption.where(consumer_account_id: @member.id).update_all(refunded_ledger_entry_id: nil)
      RewardLedgerEntry.allow_purge_in_current_transaction!
      ConsentEvent.allow_purge_in_current_transaction!
      ConsentEvent.where(consumer_account_id: @member.id).delete_all
      RewardLedgerEntry.where(consumer_account_id: @member.id).delete_all
      RewardRedemption.where(consumer_account_id: @member.id).delete_all
      NotifyInterest.where(id: @interest.id).delete_all
      batch_ids = RewardQrCode.where(claimed_by_consumer_id: @member.id).distinct.pluck(:reward_qr_batch_id)
      RewardQrCode.where(reward_qr_batch_id: batch_ids).delete_all
      RewardQrBatch.where(id: batch_ids).delete_all
      ConsumerAccount.where(id: @member.id).delete_all
      RewardItem.where(id: @item.id).delete_all
      PickupStore.where(id: @store.id).delete_all
    end
    Brand.where.not(id: @preexisting_brand_ids).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
    PlatformRuntimeMarker.where(id: @created_marker.id).delete_all if @created_marker
  end

  def snapshot
    {
      account: ConsumerAccount.exists?(@member.id),
      sessions: ConsumerSession.where(consumer_account_id: @member.id).count,
      refresh_tokens: ConsumerRefreshToken.joins(:consumer_session).where(consumer_sessions: { consumer_account_id: @member.id }).count,
      ledger: RewardLedgerEntry.where(consumer_account_id: @member.id).count,
      cards: RewardQrCode.where(claimed_by_consumer_id: @member.id).where.not(claimed_at: nil).count,
      redemptions: RewardRedemption.where(consumer_account_id: @member.id).order(:id).pluck(:status, :refunded_ledger_entry_id),
      stock: @item.reload.stock_qty,
      consent: ConsentEvent.where(consumer_account_id: @member.id).count,
      interests: NotifyInterest.where(consumer_account_id: @member.id).count
    }
  end

  def expect_rolled_back(before)
    expect(snapshot).to eq(before)
    expect(AuditLog).not_to have_received(:record!).with(hash_including(action: "preview.pii_purged"))
  end

  it "keeps every row when the purge crashes right after the ledger delete" do
    before = snapshot
    expect(before).to include(account: true, refresh_tokens: 1, ledger: 4, cards: 1, stock: 4, consent: 1, interests: 1)
    expect(before[:redemptions].map(&:first)).to eq(%w[pending_pickup cancelled])
    expect(before[:redemptions].last.last).to be_present # the refund link
    subscriber = ActiveSupport::Notifications.subscribe(PreviewPiiPurgeJob::LEDGER_PURGED_EVENT) { raise SimulatedCrash }

    expect { PreviewPiiPurgeJob.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" }) }
      .to raise_error(SimulatedCrash)

    expect_rolled_back(before)
  ensure
    ActiveSupport::Notifications.unsubscribe(subscriber) if subscriber
  end

  it "keeps every row, and the stock unchanged, when the purge crashes at its last step before the accounts" do
    before = snapshot
    allow(MemberListEntry).to receive(:where).and_raise(SimulatedCrash)

    expect { PreviewPiiPurgeJob.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" }) }
      .to raise_error(SimulatedCrash)

    expect_rolled_back(before)
  end
end
