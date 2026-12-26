require "rails_helper"
require "stringio"

# preview:demo_refresh (prod-readiness audit A1, A3, A6, B-01, B-04, B-07, B-08, C-01, C-02, LC-01), and
# "every piece of content on the preview is real or absent" (2026-12-12).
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
  # Another member's open pickup at a sample store: it must survive the store swap.
  let!(:other_pickup) do
    account = create_active_member!(demo_phone(5))
    AdminMemberActions.adjust_points!(account: account, staff_user: owner, owner: true, points: 100, reason: "other",
                                      note: "Spec points.", request_key: "spec-other-points", request_id: "spec")
    RewardRedemptionCreator.call(account: account, item_ref: merch.id, pickup_store_ref: sample_store.id,
                                 pickup_date: next_weekday(1).iso8601, pickup_window: "pm",
                                 request_key: "spec-other-pickup").redemption
  end
  let!(:demo_desk) do
    ContactDesk.create!(slug: "spec-beer-desk", name: "Spec Beer Desk", branch: hq, phone: demo_phone(20),
                        whatsapp_e164: demo_phone(21), email: "spec-beer@example.test", is_demo_placeholder: true)
  end
  let!(:unflagged_desk) do
    ContactDesk.create!(slug: "spec-wine-desk", name: "Spec Wine Desk", branch: hq, phone: demo_phone(22))
  end
  let!(:direct_desk) do
    ContactDesk.create!(slug: "spec-spirits-desk", name: "Spec Spirits Desk", branch: hq, phone: "+1 671 477 0000")
  end

  before { hq.update!(address: hq_address) }

  # The next Guam date (after today) on that weekday, 0 = Sunday.
  def next_weekday(wday)
    today = now.in_time_zone("Pacific/Guam").to_date
    (1..7).map { |offset| today + offset }.find { |day| day.wday == wday }
  end

  let(:member_env) { { "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) } }

  def run(env = {})
    described_class.call(env: member_env.merge(env), now: now, out: out)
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
      events: CuratedEvent.order(:id).pluck(:slug, :title, :venue, :starts_at, :ends_at, :active, :is_sample, :no_alcohol_served, :media_id),
      leaders: LeadershipProfile.order(:id).pluck(:id, :active),
      items: RewardItem.order(:id).pluck(:slug, :title, :short_name, :active, :stock_qty),
      categories: RewardCategory.order(:id).pluck(:id, :name, :active),
      promotions: Promotion.order(:id).pluck(:slug, :title, :starts_at, :ends_at, :active, :is_sample),
      stores: PickupStore.order(:id).pluck(:slug, :name, :address, :active, :pickup_weekdays),
      desks: ContactDesk.order(:id).pluck(:slug, :phone, :whatsapp_e164, :uses_main_line, :is_demo_placeholder),
      branches: Branch.order(:id).pluck(:slug, :phone),
      members: ConsumerAccount.order(:id).pluck(:public_reference, :status),
      ledger: RewardLedgerEntry.order(:id).pluck(:consumer_account_id, :delta_points),
      redemptions: RewardRedemption.order(:id).pluck(:confirmation_code, :status, :pickup_store_id, :pickup_date)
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

    it "fills This Week with 6 tagged sample events over the next 7 days, at believable times and venues (B-01)" do
      ours = CuratedEvent.where(slug: described_class::THIS_WEEK_EVENTS.map { |spec| spec[:slug] })
      expect(ours.count).to eq(6)
      expect(ours.map(&:is_sample).uniq).to eq([ true ])
      expect(this_week_events.where(id: ours.select(:id)).count).to eq(6)
      guam = ours.map { |event| event.starts_at.in_time_zone("Pacific/Guam") }
      expect(guam.map(&:to_date)).to all(be > now.in_time_zone("Pacific/Guam").to_date)
      expect(guam.map(&:hour)).to include(be >= 17).and include(be < 12)
      ours.each do |event|
        hour = event.starts_at.in_time_zone("Pacific/Guam").hour
        expect(hour).to be_between(6, 19)
        expect(hour).to be < 12 if event.title.match?(/cleanup|sunrise|golf/i)
        expect(hour).to be >= 17 if event.title.match?(/night/i)
      end
      words = ours.map { |event| [ event.title, event.venue, event.summary ].join(" ") }.join(" ")
      expect(words).not_to match(/sample|demo|synthetic|budweiser|bud light|michelob|country club/i)
      expect(ours.find_by!(source_kind: "hafagolf").venue).to eq("Guam")
      expect(ours.where(age_gate_21: true, source_kind: "curated").pluck(:venue)).to all(match(/events center|event tent/))
      expect(ours.where(age_gate_21: false).pluck(:venue)).to all(match(/Beach Park|Chamorro Village/))
      race = ours.find_by!(slug: "tumon-bay-sunrise-5k")
      expect(race.starts_at.in_time_zone("Pacific/Guam").strftime("%H:%M")).to eq("06:15")
      expect(race.venue).to start_with("Start line: ")
      expect(ours.where.not(no_alcohol_served: nil).pluck(:slug, :no_alcohol_served)).to eq([ [ "ypao-beach-cleanup-and-cookout", true ] ])
      expect(ours.find_by!(giveaway: true).media.object_key).to eq("poc-v1/current-guam/merch/fokai-towel.jpg")
      expect(synthetic_this_week.reload.active).to be(false)
      expect(ours.find_by(source_kind: "hafagolf").valid_partner_destination?).to be(true)
    end

    it "creates only tagged merchandise in the sample shop" do
      slugs = SampleRewardCatalog::ITEMS.map { |item| item[:slug] }
      expect(RewardItem.where(slug: slugs, is_sample: true).count).to eq(slugs.size)
      expect(RewardItem.publicly_visible.where(slug: slugs, kind: "merch").count).to eq(slugs.size)
      expect(RewardItem.where(slug: slugs).minimum(:points_cost)).to eq(40)
    end

    it "says nothing about sample or demo data on any page it fills" do
      catalog = RewardItem.where(slug: SampleRewardCatalog::ITEMS.map { |item| item[:slug] })
      expect(catalog.pluck(:title, :short_name, :image_alt).flatten.join(" ")).not_to match(/sample|demo/i)
      expect(PickupStore.bookable.pluck(:name, :address, :hours_text).flatten.compact.join(" ")).not_to match(/sample|demo/i)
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

    it "leaves Drop without a sample promotion by default (B-08)" do
      expect(Promotion.where(is_sample: true, active: true)).to be_empty
      expect(out.string).to include("promotion: turned off 0 sample promotions")
    end

    it "restores only the umbrella giveaway with SHOW_SAMPLE_PROMOTION=1 (B-08)" do
      create_promotion!(brands: [ brand ], is_sample: true)
      run("SHOW_SAMPLE_PROMOTION" => "1")
      running = Promotion.publicly_visible.where(is_sample: true).select { |promotion| promotion.running?(at: now) }
      expect(running.size).to eq(1)
      promotion = Promotion.find_by!(slug: described_class::PROMOTION_SLUG)
      text = [ promotion.title, promotion.summary, promotion.official_rules_markdown, promotion.sase_amoe_instructions ].join(" ")
      expect(text).not_to match(/sample|demo|preview|drawing|raffle|random/i)
      expect(running.first).to eq(promotion)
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

    it "puts exactly the 6 stores the public locator lists in place of the sample stores (B-07)" do
      real = PickupStore.bookable.ordered
      expect(real.pluck(:name)).to eq(described_class::REAL_PICKUP_STORES.map { |spec| spec[:name] })
      expect(real.pluck(:is_sample).uniq).to eq([ false ])
      expect(PickupStore.where(is_sample: true, active: true)).to be_empty
      expect([ sample_store, other_store ].map { |store| store.reload.active }).to all(be(false))
      expect(PickupStore.find_by!(slug: "parks-market")).to have_attributes(
        village: "Dededo", address: "Y-Sengsong Rd, Y Sengsong, Guam", pickup_weekdays: [ 2 ], hours_text: "Pickups 4 – 6 PM"
      )
      expect(real.count).to eq(6)
      expect(PickupStore.where("name ILIKE '%day buy day%'")).to be_empty
      expect(PickupStore.find_by!(slug: "inarajan-papa-niyoc")).to have_attributes(pickup_weekdays: [ 3 ], hours_text: "Pickups 2 – 4 PM")
    end

    it "moves an open pickup at a sample store to a real store open that day, keeping its code, day and window" do
      before_move = other_pickup.attributes.slice("confirmation_code", "status", "pickup_date", "pickup_window",
                                                  "pickup_window_ends_at", "consumer_account_id", "reward_item_id")
      other_pickup.reload
      expect(other_pickup.attributes).to include(before_move)
      expect(other_pickup.pickup_store).to have_attributes(is_sample: false, active: true)
      expect(other_pickup.pickup_store.pickup_on?(other_pickup.pickup_date)).to be(true)
      expect(other_pickup.pickup_store.hours_text).to eq("Pickups #{other_pickup.window_label}")
      expect(out.string).to include("pickup #{other_pickup.confirmation_code} moved from Spec Tamuning Point to #{other_pickup.pickup_store.name}")
    end

    it "leaves no 555 number or demo label on any desk; only those desks switch to the Ambros main line" do
      ContactDesk.find_each do |desk|
        expect(desk.is_demo_placeholder).to be(false)
        expect([ desk.phone, desk.whatsapp_e164 ].compact.map { |number| number.gsub(/\D/, "")[4, 3] }).not_to include("555")
      end
      expect(demo_desk.reload).to have_attributes(phone: nil, whatsapp_e164: nil, email: "spec-beer@example.test", uses_main_line: true)
      expect(unflagged_desk.reload).to have_attributes(phone: nil, uses_main_line: true)
      # A desk staff set up keeps its own line and settings.
      expect(direct_desk.reload).to have_attributes(phone: "+1 671 477 0000", uses_main_line: false)
      expect(hq.reload.phone).to eq("(671) 477-1826")
      expect(demo_desk.main_line_phone).to eq("(671) 477-1826")
      expect(out.string).to include("desks: Spec Beer Desk was phone #{demo_phone(20).inspect}", "uses_main_line false",
                                    "desks: #{hq.name} was phone \"(671) 000-0100\"")
    end

    it "uses slugs that match the titles, with no sample word in any public URL" do
      slugs = CuratedEvent.where(is_sample: true, active: true).pluck(:slug) + Promotion.where(is_sample: true, active: true).pluck(:slug)
      expect(slugs).to include("current-guam-trivia-night")
      expect(slugs.join(" ")).not_to match(/sample|demo|bud-light|michelob/)
    end

    it "makes one sample member with points and two booked store visits, and prints its codes, not its phone (C-01, C-02, R4)" do
      expect(member).to be_active
      expect(member.phone_e164).to eq(demo_phone(41))
      expect(ConsumerPhone.reserved_demo_number?(member.phone_e164)).to be(true)
      expect(member.email).to be_nil
      expect(SampleRecord.exists?(record_type: "ConsumerAccount", record_id: member.id)).to be(true)
      pickups = RewardRedemption.pending_pickup.where(consumer_account_id: member.id).order(:id).to_a
      expect(pickups.size).to eq(described_class::MEMBER_VISITS)
      expect(pickups.map(&:pickup_date).uniq.size).to eq(pickups.size)
      pickups.each do |pickup|
        expect(pickup.pickup_store.is_sample).to be(false)
        expect(pickup.pickup_window).to eq(described_class::REAL_PICKUP_STORES.find { |spec| spec[:slug] == pickup.pickup_store.slug }[:window])
        expect(pickup.pickup_window_ends_at).to be > now
        expect(out.string).to include("pickup code #{pickup.confirmation_code}")
      end
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(described_class::MEMBER_POINTS)
      expect(out.string).to include("member code #{member.public_reference}")
      expect(out.string).not_to include(member.phone_e164, member.phone_e164.delete("+"), member.phone_e164[-7..])
    end

    it "marks the points adjustment's audit entry as the demo refresh, not an Owner by hand" do
      entry = AuditLog.find_by!(action: "member.points_adjusted", target_type: "ConsumerAccount", target_id: member.id.to_s)
      expect(entry.request_id).to eq("preview:demo_refresh")
    end

    it "prints the old value of every change it has no undo for" do
      expect(out.string).to include("Preview site: Ambros Inc., was ending #{announcement.ends_at.in_time_zone('Pacific/Guam').iso8601}")
      expect(out.string).to include("pickup #{other_pickup.confirmation_code} moved from Spec Tamuning Point")
      expect(out.string).to include("renames: item \"Raffle Night Tee\" (short name \"raffle tee\") -> \"Prize drawing Night Tee\"")
    end

    it "records each hidden row as a system audit entry for the undo flags" do
      hidden = AuditLog.where(action: "preview.demo_hidden", request_id: "preview:demo_refresh")
      expect(hidden.pluck(:target_type, :target_id)).to include([ "LeadershipProfile", unconfirmed_leader.id.to_s ],
                                                                [ "CuratedEvent", ambros_sample_event.id.to_s ],
                                                                [ "RewardItem", drawing.id.to_s ],
                                                                [ "PickupStore", sample_store.id.to_s ])
      expect(hidden.pluck(:actor_staff_user_id).uniq).to eq([ nil ])
    end
  end

  it "is idempotent: a second run leaves the same state" do
    run
    first = demo_state
    second_output = StringIO.new
    described_class.call(env: member_env, now: now, out: second_output)

    expect(demo_state).to eq(first)
    expect(second_output.string).to include("announcements: ended 0", "#{CuratedEvent.where(is_sample: true, site_scope: :current, active: true).count} already current", "shop: 0 sample items made", "hid 0 sample Ambros",
                                             "hid 0 unconfirmed", "hid 0 sample prize", "promotion: turned off 0 sample promotions",
                                             "0 real Current Guam stores created", "moved 0 open pickups", "hid 0 sample stores",
                                             "cleared demo numbers on 0 desks", "0 island main lines changed")
    expect(second_output.string).not_to include("created sample member", "adjusted balance", "booked")
  end

  it "enqueues and sends no notification, OTP, receipt or email" do
    capture_sandbox_otps!
    deliveries = ActionMailer::Base.deliveries.size
    notifications = NotificationDelivery.count

    travel_to Time.iso8601("2027-03-01T00:00:00+10:00")
    env = member_env.merge("REWARD_QR_SHORT_LINK_BASE_URL" => "https://api.example.test")
    expect { described_class.call(env: env, out: out) }.to have_enqueued_job(RewardQrPrintJob)

    # The QR batch's card file job only writes the card file to the private bucket, as in admin.
    jobs = enqueued_jobs.map { |job| job["job_class"] || job[:job].to_s } - %w[NetlifyRebuildHookJob RewardQrPrintJob]
    expect(jobs).to be_empty
    expect(sandbox_outbox).to be_empty
    expect(ConsumerOtpChallenge.where(consumer_account_id: member.id)).to be_empty
    expect(ActionMailer::Base.deliveries.size).to eq(deliveries)
    expect(NotificationDelivery.count).to eq(notifications)
    expect(NotifyInterest.notified).to be_empty
    expect(member.sms_marketing_opt_in || member.email_marketing_opt_in).to be(false)
  end

  it "corrects stored catalog and address defaults without replacing other staff edits" do
    run
    expect(PickupStore.find_by!(slug: "agat-kimchee-store").village).to eq("Hågat")
    store = PickupStore.find_by!(slug: "ncs-market")
    store.update!(address: "Y-Sensong Rd, Astumbo, Guam")
    hat = RewardItem.find_by!(slug: "bud-winter-hat")
    hat.update!(image_path: "merch/bud-winter-hat.webp", image_alt: "Budweiser knit winter hat",
                description: "A knit winter hat.", stock_qty: 11)
    stein = RewardItem.find_by!(slug: "bud-stein")
    stein.update!(image_path: "merch/bud-stein.webp")
    run
    expect(store.reload.address).to eq("Y-Sengsong Rd, Astumbo, Guam")
    expect(hat.reload).to have_attributes(image_alt: "Cream Budweiser cap with a red brim", description: "A cream and red snapback.",
                                         stock_qty: 11, image_path: "merch/bud-winter-hat-r1.webp")
    expect(stein.reload.image_path).to eq("merch/bud-stein-r1.webp")
    store.update!(address: "New location")
    hat.update!(image_alt: "Staff photo", image_path: "merch/custom.webp")
    run
    expect(store.reload.address).to eq("New location")
    expect(hat.reload).to have_attributes(image_alt: "Staff photo", image_path: "merch/custom.webp")
  end

  it "schedules tonight and New Year’s Eve on Guam dates, then retires the countdown" do
    refresh = ->(time) { described_class.call(now: Time.iso8601(time), env: { "SKIP_MEMBER" => "1" }, out: out) }
    refresh.call("2026-12-25T16:00:00Z")
    tonight = CuratedEvent.find_by!(slug: "tumon-beach-sessions")
    nye = CuratedEvent.find_by!(slug: "new-years-eve-countdown")
    expect(tonight.starts_at).to eq(Time.iso8601("2026-12-26T19:00:00+10:00"))
    expect(tonight.media.object_key).to eq("poc-v1/current-guam/merch/fokai-umbrella.jpg")
    expect(nye.starts_at).to eq(Time.iso8601("2026-12-31T21:00:00+10:00"))
    expect(nye.ends_at).to eq(Time.iso8601("2027-01-01T01:00:00+10:00"))
    refresh.call("2026-12-31T05:00:00+10:00")
    expect(tonight.reload).not_to be_active
    expect(nye.reload).to be_active
    refresh.call("2026-12-31T14:05:00Z") # Jan 1 at 00:05 in Guam
    expect(nye.reload).to be_active
    expect(nye.ends_at).to eq(Time.iso8601("2027-01-01T01:00:00+10:00"))
    expect(tonight.reload).to be_active
    refresh.call("2027-01-01T01:01:00+10:00")
    expect(nye.reload).not_to be_active
    expect(tonight.reload.starts_at).to eq(Time.iso8601("2027-01-01T19:00:00+10:00"))
    expect(tonight).to be_active
  end

  it "builds the fallback from the configured bucket and leaves an existing staff photo untagged" do
    staff_photo = MediaAsset.create!(object_key: "poc-v1/current-guam/merch/fokai-umbrella.jpg", alt_text: "Staff umbrella",
                                     usage_scope: "current_guam", license_status: "needs_rights")
    described_class.call(now: Time.iso8601("2026-12-26T05:00:00+10:00"), out: out,
                         env: { "SKIP_MEMBER" => "1", "AWS_S3_MEDIA_BUCKET" => "spec-media", "AWS_S3_MEDIA_REGION" => "ap-southeast-1" })
    towel = CuratedEvent.find_by!(slug: "current-guam-merch-giveaway").media
    expect(towel.public_url).to eq("https://spec-media.s3.ap-southeast-1.amazonaws.com/poc-v1/current-guam/merch/fokai-towel.jpg")
    expect(CuratedEvent.find_by!(slug: "tumon-beach-sessions").media).to eq(staff_photo)
    expect(SampleRecord.ids_for(MediaAsset)).to eq([ towel.id ])
  end

  it "leaves public_url unset when the CDN resolves catalog keys" do
    run("MEDIA_CDN_BASE_URL" => "https://media.example.test", "AWS_S3_MEDIA_BUCKET" => "spec-media")
    expect(CuratedEvent.find_by!(slug: "current-guam-merch-giveaway").media.public_url).to be_nil
  end

  describe "holiday weeks in Guam (B-01)" do
    {
      "2026-05-22T05:00:00+10:00" => %w[05-23 05-24 05-26 05-27 05-28 05-28], # Memorial Day
      "2026-09-04T05:00:00+10:00" => %w[09-05 09-06 09-08 09-09 09-10 09-10], # Labor Day
      "2026-11-23T05:00:00+10:00" => %w[11-24 11-25 11-27 11-28 11-29 11-29], # Thanksgiving
      "2026-07-01T05:00:00+10:00" => %w[07-02 07-03 07-05 07-06 07-07 07-07], # Independence Day
      "2026-12-21T05:00:00+10:00" => %w[12-22 12-23 12-26 12-26 12-27 12-27],
      "2026-12-28T05:00:00+10:00" => %w[12-29 12-30 01-02 01-02 01-03 01-03],
      "2022-12-21T05:00:00+10:00" => %w[12-22 12-22 12-23 12-23 12-27 12-27], # Christmas observed on Monday
      "2022-12-28T05:00:00+10:00" => %w[12-29 12-29 12-30 12-30 01-03 01-03], # New Year's Day observed on Monday
      "2026-12-30T15:00:00Z" => %w[01-02 01-03 01-04 01-05 01-06 01-06] # Dec 31 in Guam
    }.each do |timestamp, days|
      it "schedules six distinct starts within the Guam week at #{timestamp}" do
        at = Time.iso8601(timestamp)
        described_class.call(now: at, env: { "SKIP_MEMBER" => "1" }, out: out)
        events = CuratedEvent.where(is_sample: true, active: true, slug: described_class::THIS_WEEK_EVENTS.pluck(:slug))
        starts = events.order(:starts_at).map { |event| event.starts_at.in_time_zone("Pacific/Guam") }
        expect(starts.map { |start| start.strftime("%m-%d") }).to eq(days)
        expect(starts.map(&:hour)).to all(be >= 6)
        expect(starts).to all(be_between(at, at + 7.days))
        expect(starts.uniq).to eq(starts)
      end
    end
  end

  describe "sample promotions (B-08)" do
    it "retires the umbrella outside its run window, including the old slug" do
      future = create_promotion!(brands: [ brand ], slug: described_class::PROMOTION_SLUG, is_sample: true,
                                 starts_at: now + 1.day, ends_at: now + 2.days)
      expired = create_promotion!(brands: [ brand ], slug: described_class::OLD_PROMOTION_SLUG, is_sample: true,
                                  starts_at: now - 2.days, ends_at: now - 1.day)
      expect(run).to include("promotion: turned off 2 sample promotions")
      expect([ future, expired ].map { |row| row.reload.active }).to eq([ false, false ])
    end

    it "turns off the umbrella and other running samples once, leaving scheduled and real promotions alone" do
      run("SHOW_SAMPLE_PROMOTION" => "1")
      umbrella = Promotion.find_by!(slug: described_class::PROMOTION_SLUG)
      other = create_promotion!(brands: [ brand ], is_sample: true)
      scheduled = create_promotion!(brands: [ brand ], is_sample: true, starts_at: now + 1.day)
      real = create_promotion!(brands: [ brand ], is_sample: false)

      expect(run).to include("promotion: turned off 2 sample promotions", umbrella.title, other.title)
      expect([ umbrella, other ].map { |row| row.reload.active }).to eq([ false, false ])
      expect([ scheduled, real ].map { |row| row.reload.active }).to eq([ true, true ])
      expect { run }.not_to change { umbrella.reload.updated_at }
      expect(run("SHOW_SAMPLE_PROMOTION" => "true")).to include("promotion: refreshed")
      expect(umbrella.reload.active).to be(true)
    end

    it "respects a staff-owned umbrella in either mode and still turns off other running samples in each" do
      real = create_promotion!(brands: [ brand ], slug: described_class::PROMOTION_SLUG, is_sample: false)
      sample = create_promotion!(brands: [ brand ], is_sample: true)
      expect { run }.not_to change { real.reload.attributes }
      expect(sample.reload.active).to be(false)

      # Opt-in mode on its own: a running sample is still turned off while staff own the umbrella.
      sample.update_columns(active: true)
      expect { run("SHOW_SAMPLE_PROMOTION" => "1") }.not_to change { real.reload.attributes }
      expect(sample.reload.active).to be(false)
    end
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

    it "counts this week's HåfaPass events for staff to curate, and publishes none" do
      ExternalEventSnapshot.create!(source: "hafapass", external_id: "spec-hp-1", payload_json: { "title" => "Spec Gig" },
                                    synced_at: now, starts_at: now + 2.days, status: "candidate")
      expect { run("HAFAPASS_API_BASE_URL" => "https://hafapass.example.test") }
        .not_to(change { [ CuratedEvent.where(active: true, is_sample: false).count, ExternalEventSnapshot.candidates.count ] })
      expect(out.string).to include("1 HåfaPass events this week waiting for staff", "HåfaPass feed on")
    end

    it "keeps the same ten-point cards through February 28 in Guam and rolls over to leap day at local midnight" do
      travel_to Time.iso8601("2027-02-27T12:00:00+10:00")
      env = { "REWARD_QR_SHORT_LINK_BASE_URL" => "https://api.example.test" }
      described_class.call(env: env, out: out)
      tagged = RewardQrBatch.where(id: SampleRecord.ids_for(RewardQrBatch))
      expect(tagged.count).to eq(1)
      batch = tagged.sole
      expect(batch).to have_attributes(codes_count: 12, points_value: 10, print_status: "queued", label: /Sample/)
      expect(AuditLog.where(action: "reward_qr_batch.created", target_id: batch.id.to_s, request_id: "preview:demo_refresh")).to exist
      travel_to Time.iso8601("2027-02-28T23:59:59+10:00")
      expect(batch.status).to eq("active")
      expect { described_class.call(env: env, out: out) }.not_to change(RewardQrBatch, :count)
      travel 1.second
      expect(batch.reload.status).to eq("expired")
      expect { described_class.call(env: env, out: out) }.to change(RewardQrBatch, :count).by(1)
      replacement = RewardQrBatch.where(id: SampleRecord.ids_for(RewardQrBatch)).where.not(id: batch.id).sole
      expect(replacement.expires_at).to eq(Time.iso8601("2028-02-29T23:59:59.999999+10:00"))
      expect { described_class.call(env: env, out: out) }.not_to change(RewardQrBatch, :count)
    end

    it "retires only the tagged legacy run and prefers the configured short link" do
      travel_to Time.iso8601("2027-01-01T12:00:00+10:00")
      legacy, = create_qr_batch!(label: "Holiday cooler cards")
      staff, = create_qr_batch!(label: legacy.label)
      SampleRecord.tag!(legacy)
      env = { "REWARD_QR_SHORT_LINK_BASE_URL" => "https://short.example.test/", "API_PUBLIC_URL" => "https://api.example.test" }
      expect { described_class.call(env: env, out: out) }.to have_enqueued_job(RewardQrPrintJob).with(anything, "https://short.example.test")
      expect(legacy.reload).to be_voided
      expect(staff.reload).not_to be_voided
    end

    it "restores points after spending and after earning on the same day" do
      run
      [ -40, 10 ].each do |delta|
        AdminMemberActions.adjust_points!(account: member, staff_user: owner, owner: true, points: delta,
                                          reason: "other", note: "Spec points.", request_key: SecureRandom.uuid)
        run
        expect(RewardLedgerEntry.balance_for(member.id)).to eq(70)
      end
    end

    it "reuses a tagged member created while waiting for the first phone lock" do
      allow(ConsumerAuthLock).to receive(:for_phone).and_wrap_original do |original, phone, &block|
        account = create_active_member!(phone)
        account.update!(public_reference: described_class::MEMBER_CODE)
        SampleRecord.tag!(account)
        original.call(phone, &block)
      end

      expect { run }.to change(ConsumerAccount, :count).by(1)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(70)
      expect(out.string).not_to include("sign-in unavailable")
    end

    it "uses the supplied time for both the pickup and the balance adjustments" do
      at = 60.days.from_now.change(usec: 0)
      described_class.call(env: member_env, now: at, out: out)
      expect(member.reward_redemptions.pending_pickup.pluck(:created_at)).to eq([ at ] * described_class::MEMBER_VISITS)
      expect(member.reward_ledger_entries.where(entry_kind: "staff_adjustment").distinct.pluck(:created_at)).to eq([ at ])
    end

    it "moves the tagged member to a free allowlisted phone and completes sandbox sign-in" do
      run
      original = member.id
      env = { "OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => [ demo_phone(5), demo_phone(42) ].join(",") }
      stub_env(env)
      run(env)
      expect(member.id).to eq(original)
      expect(member.phone_e164).to eq(demo_phone(42))
      expect(out.string).not_to include(member.phone_e164)
      capture_sandbox_otps!
      perform_enqueued_jobs(only: ConsumerOtpDeliveryJob) do
        ConsumerOtpRequest.call(params: { phone: member.phone_e164 }, remote_ip: "127.0.0.1")
      end
      code = sandbox_outbox.sole.fetch(:text)[/^\d{6}$/]
      verified = ConsumerOtpVerification.call(params: { phone: member.phone_e164, code: code })
      expect(verified.consumer_account.id).to eq(original)
    end

    it "leaves occupied phones alone when no unused sandbox number is available" do
      expect { run("SANDBOX_OTP_ALLOWLIST" => demo_phone(5)) }.not_to change { demo_state[:members] }
      expect(out.string).to include("sign-in unavailable")
    end

    it "skips the QR batch without a short-link base, and says why" do
      travel_to Time.iso8601("2027-01-01T12:00:00+10:00")
      described_class.call(env: {}, out: out)
      expect(out.string).to include("qr_batch: skipped, REWARD_QR_SHORT_LINK_BASE_URL and API_PUBLIC_URL unset")
      expect(SampleRecord.where(record_type: "RewardQrBatch")).to be_empty
    end

    it "renames a card or promotion still under its first-run slug in place, leaving no duplicate" do
      old_event = CuratedEvent.create!(slug: "sample-bud-light-trivia-night", title: "Bud Light Trivia Night", site_scope: "current",
                                       starts_at: now + 2.days, summary: "Spec summary.", is_sample: true)
      run
      expect(old_event.reload.slug).to eq("current-guam-trivia-night")
      expect(CuratedEvent.where(slug: "sample-bud-light-trivia-night")).to be_empty
      expect(out.string).to include("moved from /sample-bud-light-trivia-night to /current-guam-trivia-night")
    end

    it "books the first open window when the rehearsal changes the window length" do
      SiteSetting.current.update!(rewards_visit_window_minutes: 60)
      run
      visits = RewardRedemption.pending_pickup.where(consumer_account_id: member.id)
      expect(visits.size).to eq(described_class::MEMBER_VISITS)
      visits.each do |visit|
        expect(visit.pickup_window).to eq(visit.pickup_store.pickup_windows.first.fetch(:id))
      end
    end

    it "keeps a pickup in place when the only matching store is closed on its date" do
      spec = described_class::REAL_PICKUP_STORES.find { |store| store[:weekdays].include?(other_pickup.pickup_date.wday) }
      PickupStore.create!(**spec.slice(:slug, :name, :village), pickup_weekdays: spec[:weekdays],
                          closed_dates: [ other_pickup.pickup_date ])
      run
      expect(other_pickup.reload.pickup_store).to eq(sample_store)
      expect(out.string).to include("WARNING pickup #{other_pickup.confirmation_code} stays")
    end

    it "leaves a pickup no real store takes that day and window where it is, and says so" do
      account = create_active_member!(demo_phone(6))
      give = { account: account, staff_user: owner, owner: true, points: 100, reason: "other", note: "Spec points.", request_id: "spec" }
      AdminMemberActions.adjust_points!(**give, request_key: "spec-sunday-points")
      sunday = RewardRedemptionCreator.call(account: account, item_ref: merch.id, pickup_store_ref: sample_store.id,
                                            pickup_date: next_weekday(0).iso8601, pickup_window: "mid",
                                            request_key: "spec-sunday-pickup").redemption
      run
      expect(sunday.reload).to have_attributes(pickup_store_id: sample_store.id, status: "pending_pickup")
      expect(out.string).to include("WARNING pickup #{sunday.confirmation_code} stays at Spec Tamuning Point")
    end

    it "keeps a store staff already made under a real store's name, and makes no copy" do
      staff_store = PickupStore.create!(name: "Parks Market", village: "Dededo", address: "Spec address", pickup_weekdays: [ 0 ])
      run
      expect(staff_store.reload).to have_attributes(address: "Spec address", pickup_weekdays: [ 0 ], active: true)
      expect(PickupStore.where("name ILIKE 'park%market'").count).to eq(1)
    end

    it "replaces a 555 Guam HQ main line with the Ambros main line, and keeps a real one" do
      hq.update!(phone: demo_phone(30))
      run
      expect(hq.reload.phone).to eq("(671) 477-1826")

      hq.update!(phone: "(671) 477-9999")
      run
      expect(hq.reload.phone).to eq("(671) 477-9999")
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
      ConsumerAccount.create!(public_reference: described_class::MEMBER_CODE, phone_e164: demo_phone(41),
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

    it "shows the sample stores again with SHOW_SAMPLE_STORES=1, and leaves moved pickups and the real stores" do
      run
      moved_to = other_pickup.reload.pickup_store_id
      run("SHOW_SAMPLE_STORES" => "1")
      expect([ sample_store, other_store ].map { |store| store.reload.active }).to all(be(true))
      expect(other_pickup.reload.pickup_store_id).to eq(moved_to)
      expect(PickupStore.where(slug: described_class::REAL_PICKUP_STORES.map { |spec| spec[:slug] }, active: true).count).to eq(6)
    end

    it "puts the old desk numbers and main lines back with RESTORE_DESK_NUMBERS=1, and clears them again on the next run" do
      run
      run("RESTORE_DESK_NUMBERS" => "1")
      expect(demo_desk.reload).to have_attributes(phone: demo_phone(20), whatsapp_e164: demo_phone(21), is_demo_placeholder: true,
                                                  uses_main_line: false)
      expect(unflagged_desk.reload).to have_attributes(phone: demo_phone(22), uses_main_line: false)
      expect(hq.reload.phone).to eq("(671) 000-0100")
      run
      expect(demo_desk.reload).to have_attributes(phone: nil, is_demo_placeholder: false, uses_main_line: true)
      expect(hq.reload.phone).to eq("(671) 477-1826")
    end

    it "never restores legacy sample drawings even with the old flag" do
      run
      run("SHOW_DRAWINGS" => "1")
      expect(drawing.reload.active).to be(false)
      expect(RewardCategory.system_category.active).to be(false)
    end

    it "shows again only the rows it hid, never ones that were already off" do
      off_event = CuratedEvent.create!(slug: "spec-off-derby", title: "Spec Old Derby", site_scope: "ambros",
                                       starts_at: 50.days.from_now, summary: "Spec summary.", is_sample: true, active: false)
      off_leader = LeadershipProfile.create!(slug: "spec-off-gm", name: "Spec Former", position: 4, active: false,
                                             title: "General Manager, SoPac (Samoa office)")
      run
      run("HIDE_SAMPLE_AMBROS_EVENTS" => "0", "HIDE_UNCONFIRMED_LEADERS" => "0")

      expect([ ambros_sample_event, unconfirmed_leader ].map { |row| row.reload.active }).to all(be(true))
      expect([ off_event, off_leader, synthetic_this_week ].map { |row| row.reload.active }).to all(be(false))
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

    it "removes the sample member, its points and its pickups on a full purge, and gives the stock back" do
      pickups = RewardRedemption.where(consumer_account_id: member.id).to_a
      pickup = pickups.first
      item = pickup.reward_item
      stock = item.reload.stock_qty
      held = pickups.count { |p| p.reward_item_id == item.id }

      PreviewPiiPurgeJob.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })

      expect(member).to be_nil
      expect(RewardLedgerEntry.where(consumer_account_id: pickup.consumer_account_id)).to be_empty
      expect(RewardRedemption.exists?(pickup.id)).to be(false)
      expect(item.reload.stock_qty).to eq(stock + held)

      run("PLATFORM_MODE" => "preview")
      expect(member).to be_active
    end
  end
end
