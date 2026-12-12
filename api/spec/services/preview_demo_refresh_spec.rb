require "rails_helper"
require "stringio"

# preview:demo_refresh (prod-readiness audit A1, A3, A6, B-01, B-04, B-07, B-08, C-01, C-02, LC-01).
RSpec.describe PreviewDemoRefresh do
  include ActiveJob::TestHelper

  let(:out) { StringIO.new }
  # Nanoseconds on purpose (Linux clocks have them, macOS doesn't): the task must still compare and
  # save times at the database's microsecond precision.
  let(:now) { Time.current.change(nsec: 123_456_789) }
  let(:hq_address) { "100 Spec Road\nTamuning, Guam 96913" }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:hq) { Branch.find_or_create_by!(slug: "guam-hq") { |b| b.assign_attributes(name: "Guam HQ", territory_code: "GU", timezone: "Pacific/Guam") } }
  let!(:announcement) do
    Announcement.create!(title: "Preview site: Ambros Inc.", body: "Holiday cutoffs update live here.",
                         starts_at: 1.day.ago, ends_at: 30.days.from_now)
  end
  let!(:unconfirmed_leader) do
    LeadershipProfile.create!(slug: "spec-sopac-gm", name: "Spec Person", title: "General Manager, SoPac (American Samoa)", position: 3)
  end
  let!(:confirmed_leader) do
    LeadershipProfile.create!(slug: "spec-group-gm", name: "Spec Other",
                              title: "General Manager, Ambros, MarPac, Shimbros International and SoPac", position: 1)
  end
  let!(:ambros_sample_event) do
    CuratedEvent.create!(slug: "spec-sample-derby", title: "Spec Fishing Derby", site_scope: "ambros",
                         starts_at: 40.days.from_now, summary: "Spec summary.", is_sample: true)
  end
  let!(:synthetic_this_week) do
    CuratedEvent.create!(slug: "spec-synthetic-mixer", title: "Spec Mixer", venue: "Synthetic Hall, Tamuning",
                         site_scope: "current", starts_at: 2.days.from_now, summary: "Spec summary.", is_sample: true)
  end
  let!(:drawing) do
    shop_item!(slug: "spec-demo-drawing", kind: "raffle", points: 20, stock: 1, is_sample: true,
               title: "Spec Canopy", draw_at: 20.days.from_now)
  end
  let!(:raffle_named_item) { shop_item!(slug: "spec-raffle-tee", title: "Raffle Night Tee", short_name: "raffle tee", is_sample: true) }
  let!(:merch) { shop_item!(slug: "spec-demo-towel", points: 40, stock: 5, is_sample: true) }
  let!(:sample_store) do
    PickupStore.create!(slug: "spec-sample-tamuning", name: "Spec Tamuning Point", village: "Tamuning",
                        address: "Sample address, Spec Drive, Tamuning", pickup_weekdays: (0..6).to_a, is_sample: true)
  end
  let!(:other_store) do
    PickupStore.create!(slug: "spec-sample-dededo", name: "Spec Dededo Point", village: "Dededo",
                        address: "Sample address, Route 3, Dededo", pickup_weekdays: (0..6).to_a, is_sample: true)
  end
  let!(:brand) { reward_brand }

  before { hq.update!(address: hq_address) }

  def run(env = {})
    described_class.call(env: env, now: now, out: out)
    out.string
  end

  def member
    ConsumerAccount.find_by(public_reference: described_class::MEMBER_CODE)
  end

  def this_week_events
    CuratedEvent.publicly_visible.for_site_scope("current").where(starts_at: now..(now + 7.days))
  end

  # Everything the task writes, as plain values, to compare two runs.
  def demo_state
    {
      announcements: Announcement.order(:id).pluck(:id, :active, :ends_at),
      events: CuratedEvent.order(:id).pluck(:slug, :title, :venue, :starts_at, :ends_at, :active, :is_sample),
      leaders: LeadershipProfile.order(:id).pluck(:id, :active),
      items: RewardItem.order(:id).pluck(:slug, :title, :short_name, :active, :stock_qty),
      categories: RewardCategory.order(:id).pluck(:id, :name, :active),
      promotions: Promotion.order(:id).pluck(:slug, :title, :starts_at, :ends_at, :active, :is_sample),
      stores: PickupStore.order(:id).pluck(:slug, :name, :address),
      members: ConsumerAccount.order(:id).pluck(:public_reference, :status),
      ledger: RewardLedgerEntry.order(:id).pluck(:consumer_account_id, :delta_points),
      redemptions: RewardRedemption.order(:id).pluck(:confirmation_code, :status)
    }
  end

  def set_marker(environment)
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment)
  end

  describe "refusal" do
    it "refuses when PLATFORM_MODE=production, before changing anything" do
      expect { run("PLATFORM_MODE" => "production") }.to raise_error(PlatformMode::ProductionRefusalError, /preview:demo_refresh/)
      expect(announcement.reload.status_at(now)).to eq("live")
      expect(member).to be_nil
    end

    it "refuses on a production database, even when PLATFORM_MODE says preview" do
      set_marker("production")
      expect { run("PLATFORM_MODE" => "preview") }.to raise_error(PlatformMode::ProductionRefusalError, /platform_runtime_markers="production"/)
      expect(unconfirmed_leader.reload.active).to be(true)
      expect(member).to be_nil
    end

    it "runs on a preview database in preview mode" do
      set_marker("preview")
      expect(run("PLATFORM_MODE" => "preview")).to include("Done.")
    end
  end

  describe "a full run" do
    before { run }

    it "ends the Preview site announcement (A1)" do
      expect(announcement.reload.status_at(now + 1.second)).to eq("expired")
      expect(out.string).to include("announcements: ended 1")
    end

    it "fills This Week with 6 sample events over the next 7 days, evenings and daytime, none synthetic (B-01)" do
      ours = CuratedEvent.where(slug: described_class::THIS_WEEK_EVENTS.map { |spec| spec[:slug] })
      expect(ours.count).to eq(6)
      expect(ours.map(&:is_sample).uniq).to eq([ true ])
      expect(this_week_events.where(id: ours.select(:id)).count).to eq(6)
      hours = ours.map { |event| event.starts_at.in_time_zone("Pacific/Guam").hour }
      expect(hours).to include(be >= 17).and include(be < 17)
      expect(this_week_events.map { |event| "#{event.title} #{event.venue}" }.join(" ")).not_to match(/synthetic/i)
      expect(synthetic_this_week.reload.active).to be(false)
      golf = ours.find_by(source_kind: "hafagolf")
      expect(golf.valid_partner_destination?).to be(true)
    end

    it "hides the sample Ambros events (A3) and the unconfirmed leadership card only (A6)" do
      expect(ambros_sample_event.reload.active).to be(false)
      expect(unconfirmed_leader.reload.active).to be(false)
      expect(confirmed_leader.reload.active).to be(true)
      expect(out.string).not_to include("Spec Person")
    end

    it "hides the sample prize drawings and their category (B-04)" do
      expect(drawing.reload.active).to be(false)
      expect(RewardCategory.system_category.active).to be(false)
      expect(RewardItem.publicly_visible.where(kind: "raffle", is_sample: true)).to be_empty
    end

    it "leaves exactly one running sample promotion with rules and free entry, ending about 10 days out (B-08)" do
      running = Promotion.publicly_visible.where(is_sample: true).select { |promotion| promotion.running?(at: now) }
      expect(running.size).to eq(1)
      promotion = running.first
      expect(promotion.official_rules_markdown).to include("NO PURCHASE NECESSARY")
      expect(promotion.sase_amoe_instructions).to include("100 Spec Road, Tamuning, Guam 96913")
      expect(promotion.is_raffle_demo).to be(false)
      expect(promotion.ends_at).to be_within(2.days).of(now + 10.days)
      expect(promotion.brands.map(&:tobacco_listing?)).to all(be(false))
    end

    it "renames member-visible Raffle words to Prize drawing (LC-01)" do
      expect(raffle_named_item.reload.title).to eq("Prize drawing Night Tee")
      expect(raffle_named_item.short_name).to eq("prize drawing tee")
    end

    it "puts the HQ address on the HQ village's store and clears the other sample addresses (B-07)" do
      expect(sample_store.reload).to have_attributes(name: "Ambros HQ pickup, Tamuning", address: "100 Spec Road, Tamuning, Guam 96913")
      expect(other_store.reload).to have_attributes(name: "Spec Dededo Point", address: nil)
      expect(PickupStore.where("address ILIKE 'sample address%'")).to be_empty
    end

    it "makes one sample member with points and one waiting pickup, and prints its codes, not its phone (C-01, C-02)" do
      expect(member).to be_active
      expect(member.phone_e164).to eq(described_class.member_phone)
      expect(ConsumerPhone.reserved_demo_number?(member.phone_e164)).to be(true)
      expect(member.email).to be_nil
      pickup = RewardRedemption.pending_pickup.find_by!(consumer_account_id: member.id)
      expect(pickup.pickup_store.name).to start_with("Ambros HQ pickup")
      expect(pickup.pickup_window_ends_at).to be > now
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(described_class::MEMBER_POINTS - pickup.points_spent)
      expect(out.string).to include("member code #{member.public_reference}", "pickup code #{pickup.confirmation_code}")
      expect(out.string).not_to include(member.phone_e164, member.phone_e164.delete("+"), member.phone_e164[-7..])
    end

    it "marks the points adjustment's audit entry as the demo refresh, not an Owner by hand" do
      entry = AuditLog.find_by!(action: "member.points_adjusted", target_type: "ConsumerAccount", target_id: member.id.to_s)
      expect(entry.request_id).to eq("preview:demo_refresh")
    end

    it "prints the old value of every change it has no undo for" do
      expect(out.string).to include("Preview site: Ambros Inc., was ending #{announcement.ends_at.in_time_zone('Pacific/Guam').iso8601}")
      expect(out.string).to include("Spec Tamuning Point was at \"Sample address, Spec Drive, Tamuning\"",
                                    "Spec Dededo Point was at \"Sample address, Route 3, Dededo\"")
      expect(out.string).to include("renames: item \"Raffle Night Tee\" (short name \"raffle tee\") -> \"Prize drawing Night Tee\"")
    end

    it "records each hidden row as a system audit entry for the undo flags" do
      hidden = AuditLog.where(action: "preview.demo_hidden", request_id: "preview:demo_refresh")
      expect(hidden.pluck(:target_type, :target_id)).to include([ "LeadershipProfile", unconfirmed_leader.id.to_s ],
                                                                [ "CuratedEvent", ambros_sample_event.id.to_s ],
                                                                [ "RewardItem", drawing.id.to_s ])
      expect(hidden.pluck(:actor_staff_user_id).uniq).to eq([ nil ])
    end
  end

  it "is idempotent: a second run leaves the same state" do
    run
    first = demo_state
    second_output = StringIO.new
    described_class.call(env: {}, now: now, out: second_output)

    expect(demo_state).to eq(first)
    expect(second_output.string).to include("announcements: ended 0", "6 already current", "hid 0 sample Ambros",
                                             "hid 0 unconfirmed", "hid 0 sample prize", "promotion: already current",
                                             "no store shows a sample address")
    expect(second_output.string).not_to include("created sample member", "granted", "booked")
  end

  it "enqueues and sends no notification, OTP, receipt or email" do
    capture_sandbox_otps!
    deliveries = ActionMailer::Base.deliveries.size
    notifications = NotificationDelivery.count

    run

    jobs = enqueued_jobs.map { |job| job["job_class"] || job[:job].to_s } - [ "NetlifyRebuildHookJob" ]
    expect(jobs).to be_empty
    expect(sandbox_outbox).to be_empty
    expect(ConsumerOtpChallenge.where(consumer_account_id: member.id)).to be_empty
    expect(ActionMailer::Base.deliveries.size).to eq(deliveries)
    expect(NotificationDelivery.count).to eq(notifications)
    expect(NotifyInterest.notified).to be_empty
    expect(member.sms_marketing_opt_in || member.email_marketing_opt_in).to be(false)
  end

  describe "edge cases" do
    it "ends only live announcements: a scheduled one is left alone, and one starting now is turned off" do
      scheduled = Announcement.create!(title: "Preview site: holiday hours", body: "Spec body.",
                                       starts_at: now + 2.days, ends_at: now + 9.days)
      starting_now = Announcement.create!(title: "Preview site: today", body: "Spec body.", starts_at: now)
      run
      expect(scheduled.reload).to have_attributes(active: true, ends_at: be_within(1.second).of(now + 9.days))
      expect(starting_now.reload).to have_attributes(active: false, ends_at: nil)
      expect(announcement.reload.ends_at).to be_within(1.second).of(now)
    end

    it "matches the HQ village as a whole word: Agat is not in Hagåtña" do
      hq.update!(address: "1 Spec Road\nHagatna, Guam 96910")
      agat = PickupStore.create!(slug: "spec-sample-agat", name: "Spec Agat Point", village: "Agat", sort_order: 0,
                                 address: "Sample address, Route 2, Agat", pickup_weekdays: (0..6).to_a, is_sample: true)
      hagatna = PickupStore.create!(slug: "spec-sample-hagatna", name: "Spec Hagatna Point", village: "Hagåtña", sort_order: 1,
                                    address: "Sample address, Route 1, Hagatna", pickup_weekdays: (0..6).to_a, is_sample: true)
      run
      expect(agat.reload).to have_attributes(name: "Spec Agat Point", address: nil)
      expect(hagatna.reload).to have_attributes(name: "Ambros HQ pickup, Hagåtña", address: "1 Spec Road, Hagatna, Guam 96910")
    end

    it "skips a rename that would run past a length limit, and finishes the run" do
      long = shop_item!(slug: "spec-long-raffle", title: "#{'x' * 110} Raffle", short_name: "long one", is_sample: true)
      run
      expect(long.reload.title).to eq("#{'x' * 110} Raffle")
      expect(out.string).to include("renames: kept item", "Done.")
    end

    it "commits a hide only together with its audit entry" do
      allow(AuditLog).to receive(:record!).and_wrap_original do |original, **args|
        raise ActiveRecord::RecordInvalid, AuditLog.new if args[:action] == "preview.demo_hidden"

        original.call(**args)
      end
      expect { run }.to raise_error(ActiveRecord::RecordInvalid)
      expect(ambros_sample_event.reload.active).to be(true)
    end

    it "books the cheapest item the member can afford when the preferred one costs too much" do
      RewardItem.where(kind: "merch").update_all(active: false)
      preferred = RewardItem.find_or_initialize_by(slug: "bl-trucker")
      preferred.assign_attributes(title: "Spec Trucker", short_name: "trucker", kind: "merch", category: "hats",
                                  points_cost: described_class::MEMBER_POINTS + 100, stock_qty: 5, active: true, is_sample: true)
      preferred.save!
      affordable = shop_item!(slug: "spec-cheap-cap", points: 50, stock: 5, is_sample: true)
      run
      expect(RewardRedemption.pending_pickup.find_by!(consumer_account_id: member.id).reward_item).to eq(affordable)
    end

    it "asks for an unpause, never a closure, when the sample member is paused" do
      at = Time.current
      ConsumerAccount.create!(public_reference: described_class::MEMBER_CODE, phone_e164: described_class.member_phone,
                              status: "suspended", phone_verified_at: at, suspended_at: at, suspended_reason: "Spec pause",
                              age_verified_at: at, exclusion_attested_at: at, residency_attested_at: at)
      run
      expect(out.string).to include("member: skipped, #{described_class::MEMBER_CODE} is paused: unpause it in admin Members")
      expect(out.string).not_to match(/close/i)
    end
  end

  describe "flags" do
    it "skips each step with SKIP_<STEP>=1" do
      env = described_class::STEPS.to_h { |step| [ "SKIP_#{step.upcase}", "1" ] }
      before = demo_state

      output = run(env)

      expect(demo_state).to eq(before)
      described_class::STEPS.each { |step| expect(output).to include("#{step}: skipped (SKIP_#{step.upcase}=1)") }
    end

    it "shows the Ambros sample events again with HIDE_SAMPLE_AMBROS_EVENTS=0" do
      run
      run("HIDE_SAMPLE_AMBROS_EVENTS" => "0")
      expect(ambros_sample_event.reload.active).to be(true)
    end

    it "shows the unconfirmed leadership card again with HIDE_UNCONFIRMED_LEADERS=0" do
      run
      run("HIDE_UNCONFIRMED_LEADERS" => "0")
      expect(unconfirmed_leader.reload.active).to be(true)
    end

    it "shows the prize drawings and their category again with SHOW_DRAWINGS=1" do
      run
      run("SHOW_DRAWINGS" => "1")
      expect(drawing.reload.active).to be(true)
      expect(RewardCategory.system_category.active).to be(true)
    end

    it "shows again only the rows it hid, never ones that were already off" do
      off_drawing = shop_item!(slug: "spec-off-drawing", kind: "raffle", points: 20, stock: 1, is_sample: true,
                               title: "Spec Retired Drawing", draw_at: 30.days.from_now, active: false)
      off_event = CuratedEvent.create!(slug: "spec-off-derby", title: "Spec Old Derby", site_scope: "ambros",
                                       starts_at: 50.days.from_now, summary: "Spec summary.", is_sample: true, active: false)
      off_leader = LeadershipProfile.create!(slug: "spec-off-gm", name: "Spec Former", position: 4, active: false,
                                             title: "General Manager, SoPac (Samoa office)")
      run
      run("SHOW_DRAWINGS" => "1", "HIDE_SAMPLE_AMBROS_EVENTS" => "0", "HIDE_UNCONFIRMED_LEADERS" => "0")

      expect([ drawing, ambros_sample_event, unconfirmed_leader ].map { |row| row.reload.active }).to all(be(true))
      expect([ off_drawing, off_event, off_leader, synthetic_this_week ].map { |row| row.reload.active }).to all(be(false))
      shown = AuditLog.where(action: "preview.demo_shown", target_type: "RewardItem").pluck(:target_id)
      expect(shown).to include(drawing.id.to_s)
      expect(shown).not_to include(off_drawing.id.to_s)
    end

    it "hides a row again after an undo, and its next undo shows it again" do
      run
      run("SHOW_DRAWINGS" => "1")
      run
      expect(drawing.reload.active).to be(false)
      run("SHOW_DRAWINGS" => "1")
      expect(drawing.reload.active).to be(true)
    end

    it "leaves the stores alone when the guam-hq branch has no real address" do
      hq.update!(address: "Sample address, Harmon Industrial Park\nTamuning, Guam 96913")
      run
      expect(sample_store.reload.address).to eq("Sample address, Spec Drive, Tamuning")
      expect(out.string).to include("guam-hq branch has no real address")
    end
  end

  describe "the preview purge" do
    before do
      set_marker("preview")
      run("PLATFORM_MODE" => "preview")
    end

    it "keeps the new sample member in the 14-day window, like any new member" do
      PreviewPiiPurgeJob.perform_now(env: { "PLATFORM_MODE" => "preview" })
      expect(member).to be_present
    end

    it "removes the sample member, its points and its pickup on a full purge, and gives the stock back" do
      pickup = RewardRedemption.find_by!(consumer_account_id: member.id)
      item = pickup.reward_item
      stock = item.reload.stock_qty

      PreviewPiiPurgeJob.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })

      expect(member).to be_nil
      expect(RewardLedgerEntry.where(consumer_account_id: pickup.consumer_account_id)).to be_empty
      expect(RewardRedemption.exists?(pickup.id)).to be(false)
      expect(item.reload.stock_qty).to eq(stock + 1)

      run("PLATFORM_MODE" => "preview")
      expect(member).to be_active
    end
  end
end
