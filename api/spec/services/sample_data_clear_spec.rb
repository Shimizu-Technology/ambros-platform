require "rails_helper"
require "stringio"

# sample_data:clear: removes exactly the tagged sample records and what hangs off them, for go-live.
RSpec.describe SampleDataClear do
  include ActiveJob::TestHelper

  let(:out) { StringIO.new }
  let(:now) { Time.current }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:hq) { Branch.find_or_create_by!(slug: "guam-hq") { |b| b.assign_attributes(name: "Guam HQ", territory_code: "GU", timezone: "Pacific/Guam") } }
  let!(:brand) { reward_brand }

  def refresh
    PreviewDemoRefresh.call(env: { "SHOW_SAMPLE_PROMOTION" => "1", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }, now: now, out: StringIO.new)
  end

  let(:confirm) { { "CONFIRM" => "clear-sample-data" } }

  def clear(env = confirm)
    described_class.call(env: env, out: out)
  end

  def sample_member
    ConsumerAccount.find_by(public_reference: PreviewDemoRefresh::MEMBER_CODE)
  end

  def give_points!(account, points, key)
    AdminMemberActions.adjust_points!(account: account, staff_user: owner, owner: true, points: points, reason: "other",
                                      note: "Spec points.", request_key: key, request_id: "spec")
  end

  def book!(account, item, key)
    store = PickupStore.find_or_create_by!(slug: "spec-staff-store") do |row|
      row.assign_attributes(name: "Spec Staff Store", village: "Hagåtña", pickup_weekdays: (0..6).to_a)
    end
    today = now.in_time_zone("Pacific/Guam").to_date
    date = (1..7).map { |offset| today + offset }.find { |day| store.pickup_on?(day) }
    RewardRedemptionCreator.call(account: account, item_ref: item.id, pickup_store_ref: store.id, pickup_date: date.iso8601,
                                 pickup_window: "am", request_key: key).redemption
  end

  # Everything the clear could touch, as plain values.
  def state
    {
      events: CuratedEvent.order(:id).pluck(:id), promotions: Promotion.order(:id).pluck(:id),
      items: RewardItem.order(:id).pluck(:id, :stock_qty), stores: PickupStore.order(:id).pluck(:id),
      accounts: ConsumerAccount.order(:id).pluck(:id), ledger: RewardLedgerEntry.order(:id).pluck(:id),
      redemptions: RewardRedemption.order(:id).pluck(:id), batches: RewardQrBatch.order(:id).pluck(:id),
      codes: RewardQrCode.order(:id).pluck(:id, :claimed_by_consumer_id), interests: NotifyInterest.order(:id).pluck(:id),
      photos: MediaAsset.order(:id).pluck(:id), tags: SampleRecord.order(:id).pluck(:id)
    }
  end

  describe "on a preview, development or test database" do
    let!(:staff_event) do
      CuratedEvent.create!(slug: "spec-staff-event", title: "Spec Staff Event", site_scope: "current",
                           starts_at: 3.days.from_now, summary: "Spec summary.")
    end
    let!(:staff_item) { shop_item!(slug: "spec-staff-cap", points: 30, stock: 9) }
    let!(:sample_batch) do
      batch, tokens = create_qr_batch!(brand: brand, count: 2, label: "Spec sample batch")
      SampleRecord.tag!(batch)
      [ batch, tokens ]
    end
    let!(:staff_batch) { create_qr_batch!(brand: brand, count: 2, label: "Spec staff batch") }
    let!(:real_member) { create_active_member!(demo_phone(7)) }

    before do
      refresh
      give_points!(real_member, 200, "spec-real-points")
      @real_pickup = book!(real_member, staff_item, "spec-real-pickup")
      @sample_pickup_of_staff_item = book!(sample_member, staff_item, "spec-sample-staff-pickup")
      RewardQrClaim.call(account: sample_member, raw_code: sample_batch.last.first)
      RewardQrClaim.call(account: sample_member, raw_code: staff_batch.last.first)
      RewardQrClaim.call(account: real_member, raw_code: staff_batch.last.last)
      NotifyInterest.create!(consumer_account: sample_member, target_type: "reward_item", target_id: staff_item.id,
                             channels: [ "in_app" ])
    end

    it "removes exactly the tagged records and their dependents, and leaves everything untagged" do
      member_id = sample_member.id
      stock = staff_item.reload.stock_qty
      photos = SampleRecord.ids_for(MediaAsset)
      expect(photos).to include(CuratedEvent.find_by!(slug: "current-guam-merch-giveaway").media_id)
      counts = clear

      expect(CuratedEvent.where(is_sample: true)).to be_empty
      expect(Promotion.where(is_sample: true)).to be_empty
      expect(RewardItem.where(is_sample: true)).to be_empty
      expect(PickupStore.where(is_sample: true)).to be_empty
      expect(SampleRecord.count).to eq(0)
      expect(counts["media_assets"]).to eq(photos.size)
      expect(MediaAsset.where(id: photos)).to be_empty
      expect(ConsumerAccount.exists?(member_id)).to be(false)
      expect(RewardLedgerEntry.where(consumer_account_id: member_id)).to be_empty
      expect(RewardRedemption.where(consumer_account_id: member_id)).to be_empty
      expect(ConsentEvent.where(consumer_account_id: member_id)).to be_empty
      expect(NotifyInterest.where(consumer_account_id: member_id)).to be_empty
      expect(RewardQrBatch.exists?(sample_batch.first.id)).to be(false)
      expect(RewardQrCode.where(reward_qr_batch_id: sample_batch.first.id)).to be_empty

      # Untagged: kept as they were.
      expect(staff_event.reload).to be_present
      expect(real_member.reload).to be_active
      expect(@real_pickup.reload.status).to eq("pending_pickup")
      expect(RewardLedgerEntry.balance_for(real_member.id)).to eq(200 + 25 - 30)
      expect(RewardQrBatch.exists?(staff_batch.first.id)).to be(true)
      expect(PickupStore.where(slug: PreviewDemoRefresh::REAL_PICKUP_STORES.map { |spec| spec[:slug] }).count).to eq(6)

      # A staff card the sample member claimed can be scanned again; the real member's claim stays.
      codes = staff_batch.first.reward_qr_codes.order(:serial).pluck(:claimed_by_consumer_id)
      expect(codes).to eq([ nil, real_member.id ])
      # The sample member's waiting pickup of a staff item gave it back.
      expect(staff_item.reload.stock_qty).to eq(stock + 1)
      expect(counts).to include("consumer_accounts" => 1, "reward_qr_batches" => 1, "items_restocked" => 1)
      expect(out.string).to include("deleting", "reward_items: #{SampleRewardCatalog::ITEMS.size}", "Done.")
      expect(out.string).not_to include(demo_phone(7), demo_phone(41))
    end

    it "keeps a photo shared with staff content until the last reference is removed" do
      photo = CuratedEvent.find_by!(slug: "current-guam-merch-giveaway").media
      staff_item.update!(media: photo)
      expect(clear({})["media_assets"]).to eq(SampleRecord.ids_for(MediaAsset).size - 1)
      clear
      expect(out.string).to include("kept: photo #{photo.id} (still in use)")
      expect(staff_item.reload.media).to eq(photo)
      expect(SampleRecord.ids_for(MediaAsset)).to eq([ photo.id ])
      staff_item.update!(media: nil)
      expect(clear["media_assets"]).to eq(1)
      expect(MediaAsset.exists?(photo.id)).to be(false)
    end

    it "is idempotent: a second run finds nothing" do
      clear
      after_first = state
      counts = described_class.call(env: confirm, out: StringIO.new)
      expect(state).to eq(after_first)
      expect(counts.values.uniq).to eq([ 0 ])
    end

    it "only counts without CONFIRM=clear-sample-data, so nobody wipes the preview by accident" do
      before_run = state
      counts = clear({})
      expect(state).to eq(before_run)
      expect(counts["consumer_accounts"]).to eq(1)
      expect(out.string).to include("dry run, nothing deleted", "Run with CONFIRM=clear-sample-data")
      clear("CONFIRM" => "yes")
      expect(state).to eq(before_run)
    end

    it "refuses, changing nothing, when a real member claimed a sample card and spent the points" do
      RewardQrClaim.call(account: real_member, raw_code: sample_batch.last.last)
      code = sample_batch.first.reward_qr_codes.order(:serial).last
      spend = book!(real_member, staff_item, "spec-real-spend")
      balance = RewardLedgerEntry.balance_for(real_member.id)
      before_run = state

      expect { clear }.to raise_error(described_class::Refused, /codes of sample QR batches claimed by other members \(ids #{code.id}; member ids #{real_member.id}\)/)
      expect(state).to eq(before_run)
      expect(RewardLedgerEntry.balance_for(real_member.id)).to eq(balance)
      expect(balance).to be >= 0
      expect(spend.reload.status).to eq("pending_pickup")
      expect(out.string).to include("blocked by: 1 codes of sample QR batches")
      expect(out.string).not_to include(demo_phone(7))
    end

    it "lists a real member's pickup of a sample item as a blocker on a dry run, and changes nothing" do
      give_points!(real_member, 100, "spec-real-more")
      pickup = book!(real_member, RewardItem.find_by!(slug: "fokai-towel"), "spec-real-sample-pickup")
      before_run = state
      clear({})
      expect(state).to eq(before_run)
      expect(out.string).to include("pickups and drawing entries of sample items by other members (ids #{pickup.id}",
                                    "It would refuse")
    end

    it "keeps a sample QR batch whose card file is still queued, and says so" do
      sample_batch.first.update_columns(print_status: "queued", pdf_generated_at: nil)
      clear
      expect(RewardQrBatch.exists?(sample_batch.first.id)).to be(true)
      expect(out.string).to include("kept: QR batch #{sample_batch.first.public_reference}")
    end

    it "lets the demo refresh make everything again afterwards" do
      clear
      refresh
      expect(sample_member).to be_active
      expect(SampleRecord.exists?(record_type: "ConsumerAccount", record_id: sample_member.id)).to be(true)
      expect(RewardRedemption.pending_pickup.where(consumer_account_id: sample_member.id).count).to eq(PreviewDemoRefresh::MEMBER_VISITS)
      expect(RewardItem.where(is_sample: true).count).to eq(SampleRewardCatalog::ITEMS.size)
      date = now.in_time_zone("Pacific/Guam")
      expected = PreviewDemoRefresh::THIS_WEEK_EVENTS.pluck(:slug)
      expected << "tumon-beach-sessions" unless date.strftime("%m-%d") == "12-31"
      if (date.month == 12 && date.day >= 25) || (date.month == 1 && date.day == 1 && date.hour.zero?)
        expected << "new-years-eve-countdown"
      end
      expect(CuratedEvent.where(is_sample: true, active: true, site_scope: "current").pluck(:slug)).to match_array(expected)
      expect(Promotion.where(is_sample: true, active: true).count).to eq(1)
    end
  end

  describe "on production" do
    let(:production) { { "PLATFORM_MODE" => "production" } }
    let!(:sample_event) do
      CuratedEvent.create!(slug: "spec-sample-gig", title: "Spec Gig", site_scope: "current", is_sample: true,
                           starts_at: 3.days.from_now, summary: "Spec summary.")
    end
    let!(:staff_event) do
      CuratedEvent.create!(slug: "spec-staff-gig", title: "Spec Staff Gig", site_scope: "current",
                           starts_at: 3.days.from_now, summary: "Spec summary.")
    end

    it "only counts by default" do
      before_run = state
      counts = clear(production)
      expect(state).to eq(before_run)
      expect(counts["curated_events"]).to be >= 1
      expect(out.string).to include("dry run", "(production)", "CONFIRM=clear-sample-data")
    end

    it "deletes tagged content with CONFIRM=clear-sample-data and leaves the rest" do
      clear(production.merge(confirm))
      expect(CuratedEvent.exists?(sample_event.id)).to be(false)
      expect(CuratedEvent.exists?(staff_event.id)).to be(true)
      expect(RewardItem.where(is_sample: true)).to be_empty
    end

    it "refuses, changing nothing, when a real member has a pickup of a sample item or waits on a sample promotion" do
      account = create_active_member!(demo_phone(10))
      give_points!(account, 100, "spec-prod-points")
      item = RewardItem.find_by!(slug: "fokai-towel")
      book!(account, item, "spec-prod-pickup")
      before_run = state
      expect { clear(production.merge(confirm)) }.to raise_error(described_class::Refused, /pickups and drawing entries of sample items/)
      expect(state).to eq(before_run)
    end

    it "refuses, changing nothing, when it would touch a member's records" do
      account = create_active_member!(demo_phone(9))
      SampleRecord.tag!(account)
      before_run = state
      expect { clear(production.merge(confirm)) }
        .to raise_error(described_class::Refused, /consumer_accounts/)
      expect(state).to eq(before_run)
    end

    it "only counts when CONFIRM has any other value" do
      before_run = state
      clear(production.merge("CONFIRM" => "yes"))
      expect(state).to eq(before_run)
    end
  end

  it "sends nothing" do
    refresh
    clear_enqueued_jobs
    deliveries = ActionMailer::Base.deliveries.size
    clear
    jobs = enqueued_jobs.map { |job| job["job_class"] || job[:job].to_s } - [ "NetlifyRebuildHookJob" ]
    expect(jobs).to be_empty
    expect(ActionMailer::Base.deliveries.size).to eq(deliveries)
  end
end
