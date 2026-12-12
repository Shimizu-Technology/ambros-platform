require "rails_helper"

# Slice TB-dash: the Rewards report. Counts and totals only, for anyone who can see some part of
# Rewards; claims per QR batch only with QR batches (view); a fixed number of queries whatever the
# data; never a member's code, phone or email.
RSpec.describe "Admin Rewards report", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let!(:read_only) { staff_with_roles!("read-only") }
  let!(:marketing) { staff_with_roles!("current-guam-marketing") }
  let!(:inquiries) { staff_with_roles!("inquiries-desk") }
  let(:store) { shop_store!(slug: "spec-report-store") }
  let(:brand) { reward_brand(slug: "spec-report-lager") }

  before { configure_test_clerk_jwks! }

  def report(user)
    get "/api/v1/admin/rewards_report", headers: staff_headers(user, mfa: true)
    response.parsed_body
  end

  def guam_now = Time.current.in_time_zone("Pacific/Guam")
  def week_starts = guam_now.to_date.beginning_of_week.in_time_zone("Pacific/Guam")

  def claim!(account, batch_tokens, at: Time.current)
    travel_to(at) { RewardQrClaim.call(account: account, raw_code: batch_tokens.shift) }
  end

  def book!(account, item, at: Time.current)
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store, from: at).iso8601, pickup_window: "am", now: at).redemption
  end

  def raffle_entry!(account, drawing, entries:)
    RewardRedemption.create!(consumer_account: account, reward_item: drawing, kind: "raffle_entry", status: "entered",
                             entries: entries, points_spent: drawing.points_cost * entries,
                             confirmation_code: RewardRedemption.generate_confirmation_code)
  end

  # A spread of members, scans, pickups, promotions and drawings: n of each kind.
  def build_data!(n, tag:)
    batch, tokens = create_qr_batch!(brand: brand, points: 25, count: 3 * n, label: "Spec report #{tag}")
    create_promotion!(brands: [ brand ], title: "Spec report promo #{tag}", slug: "spec-report-promo-#{tag}",
                      starts_at: 60.days.ago, ends_at: 30.days.from_now)
    item = shop_item!(slug: "spec-report-hat-#{tag}", points: 20, stock: 50)
    drawing = shop_item!(slug: "spec-report-draw-#{tag}", kind: "raffle", points: 5, stock: 1, draw_at: 10.days.from_now)
    n.times do |i|
      account = create_active_member!(demo_phone(40 + (tag == "b" ? 30 : 0) + i))
      claim!(account, tokens)
      claim!(account, tokens, at: 2.weeks.ago)
      book!(account, item)
      raffle_entry!(account, drawing, entries: 2)
    end
    batch
  end

  describe "who can open it" do
    it "is open to Rewards viewers, closed to everyone else, and listed in their sections" do
      [ owner, read_only, marketing ].each do |user|
        report(user)
        expect(response).to have_http_status(:ok)
        expect(response.headers["Cache-Control"]).to include("no-store")
      end
      report(inquiries)
      expect(response).to have_http_status(:forbidden)
      expect(StaffAbility.new(read_only).permitted_sections).to include("rewards_report")
      expect(StaffAbility.new(inquiries).permitted_sections).not_to include("rewards_report")
    end

    it "shows claims per QR batch only to people who can see QR batches" do
      expect(report(marketing)).to have_key("batches")
      expect(report(owner)).to have_key("batches")
      expect(report(read_only)).not_to have_key("batches")
    end

    it "says only an Owner may download the member list" do
      expect(report(owner)["can_export_members"]).to be(true)
      expect(report(marketing)["can_export_members"]).to be(false)
      expect(report(read_only)["can_export_members"]).to be(false)
    end
  end

  it "shows honest zeros when nothing has happened yet" do
    body = report(owner)
    expect(body["members"]).to eq("total" => 0, "paused" => 0, "new_this_week" => 0)
    expect(body["active"]).to eq("last_30_days" => 0, "last_90_days" => 0)
    expect(body["points_outstanding"]).to eq(0)
    expect(body["weeks"].size).to eq(5)
    expect(body["weeks"]).to all(include("scans" => 0, "points_issued" => 0))
    expect(body["weeks"].first).to include("this_week" => true, "week_starts_on" => week_starts.to_date.iso8601)
    expect(body["pickups_this_week"]).to eq("booked" => 0, "collected" => 0, "no_show" => 0, "waiting_now" => 0)
    expect(body["daily_points_cap"]).to be_nil
  end

  it "counts members, activity, points, weeks, batches, promotions, pickups and drawings" do
    batch = build_data!(2, tag: "a")
    paused = create_active_member!(demo_phone(60))
    paused.update!(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec")
    closed = create_active_member!(demo_phone(61))
    closed.anonymize!

    body = report(owner)
    expect(body["members"]).to eq("total" => 3, "paused" => 1, "new_this_week" => 3)
    expect(body["active"]).to eq("last_30_days" => 2, "last_90_days" => 2)
    # Two members: 2 scans of 25 each, minus one 20-point pickup (the spec's drawing entries are
    # written without a ledger row).
    expect(body["points_outstanding"]).to eq(2 * (50 - 20))
    this_week, *earlier = body["weeks"]
    two_weeks_ago = (2.weeks.ago.in_time_zone("Pacific/Guam").to_date.beginning_of_week).iso8601
    expect(this_week).to include("scans" => 2, "points_issued" => 50)
    expect(earlier.find { |w| w["week_starts_on"] == two_weeks_ago }).to include("scans" => 2, "points_issued" => 50)
    expect(body["batches"].find { |b| b["id"] == batch.id })
      .to include("label" => "Spec report a", "brand" => brand.name, "cards" => 6, "claimed" => 4, "claimed_this_week" => 2,
                  "status" => "live")
    expect(body["promotions"].find { |p| p["title"] == "Spec report promo a" })
      .to include("claims" => 4, "members" => 2, "status" => "running")
    expect(body["pickups_this_week"]).to include("booked" => 2, "collected" => 0, "no_show" => 0, "waiting_now" => 2)
    expect(body["drawings"].find { |d| d["title"] == "Spec Report Draw A" }).to include("entries" => 4, "members" => 2, "status" => "open")
  end

  it "counts collected and no-show pickups this week, not earlier ones" do
    item = shop_item!(slug: "spec-report-desk", points: 10, stock: 10)
    account = create_active_member!(demo_phone(62))
    grant_points!(account, 100, brand: brand)
    collected = book!(account, item)
    collected.update_columns(status: "fulfilled", id_checked_at: Time.current)
    missed = book!(account, item)
    missed.update_columns(status: "no_show", no_show_at: Time.current)
    old = book!(account, item)
    old.update_columns(status: "fulfilled", id_checked_at: 3.weeks.ago, created_at: 3.weeks.ago)

    expect(report(owner)["pickups_this_week"]).to eq("booked" => 2, "collected" => 1, "no_show" => 1, "waiting_now" => 0)
  end

  it "words each drawing truthfully, and keeps an overdue one that nobody has drawn" do
    draft = shop_item!(slug: "spec-report-draft", kind: "raffle", points: 5, stock: 1, draw_at: 10.days.from_now, active: false)
    open = shop_item!(slug: "spec-report-open", kind: "raffle", points: 5, stock: 1, draw_at: 10.days.from_now)
    overdue = shop_item!(slug: "spec-report-overdue", kind: "raffle", points: 5, stock: 1, draw_at: 120.days.ago)
    old_drawn = shop_item!(slug: "spec-report-old", kind: "raffle", points: 5, stock: 1, draw_at: 120.days.ago)
    old_drawn.update_columns(drawing_drawn_at: 119.days.ago)
    called_off = shop_item!(slug: "spec-report-off", kind: "raffle", points: 5, stock: 1, draw_at: 5.days.ago)
    called_off.update_columns(drawing_called_off_at: 6.days.ago)

    rows = report(owner)["drawings"].to_h { |d| [ d["id"], d["status"] ] }
    expect(rows).to include(draft.id => "hidden", open.id => "open", overdue.id => "waiting_to_draw",
                            called_off.id => "called_off")
    expect(rows).not_to have_key(old_drawn.id)
    # Latest draw date first.
    ids = report(owner)["drawings"].map { |d| d["id"] }
    expect(ids.index(open.id)).to be < ids.index(called_off.id)
    expect(ids.index(called_off.id)).to be < ids.index(overdue.id)
  end

  it "never sends a member code, phone number or email" do
    build_data!(1, tag: "a")
    account = ConsumerAccount.last
    account.update!(email: "spec-report@example.test")
    report(owner)
    expect(response.body).not_to include(account.public_reference)
    expect(response.body).not_to include(account.public_reference[-3..]) if account.public_reference[-3..].match?(/[A-Z]/)
    expect(response.body).not_to include(account.phone_e164.delete_prefix("+1")[-4..])
    expect(response.body).not_to include("@")
  end

  it "runs the same number of queries for one row of everything as for many" do
    build_data!(1, tag: "a")
    report(owner) # warm the sign-in caches
    few = count_queries { report(owner) }
    build_data!(3, tag: "b")
    many = count_queries { report(owner) }
    expect(response).to have_http_status(:ok)
    expect(many).to eq(few)
    # One query per figure: members, active, points, weeks, batches, promotions, pickups, drawings,
    # the daily limit, plus the sign-in.
    report_queries = capture_queries { report(owner) }.grep(/reward_|consumer_accounts|promotions|site_settings/)
    expect(report_queries.size).to eq(9)
  end
end
