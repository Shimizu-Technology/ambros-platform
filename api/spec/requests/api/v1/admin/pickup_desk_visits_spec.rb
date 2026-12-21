require "rails_helper"

# Slice R4 at the pickup desk (`pickup.fulfill`, store-scoped): the visit list per store and day,
# a missed visit whose points are held (the optional "hold" rule), giving the points back, and
# rebooking. Members book same-day here, so a visit can sit on today's list. Synthetic stores, items, members and staff only.
RSpec.describe "Admin pickup desk: store visits", type: :request do
  let(:guam) { ActiveSupport::TimeZone["Pacific/Guam"] }
  let(:today) { Date.new(2027, 1, 12) }
  let!(:store_a) { shop_store!(slug: "spec-visits-store-a") }
  let!(:store_b) { shop_store!(slug: "spec-visits-store-b") }
  let!(:item) { shop_item!(slug: "spec-visits-hat", points: 30, stock: 8) }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:clerk_a) { staff_with_roles!([ "pickup-staff", { store: store_a } ]).tap { |u| u.update!(full_name: "Sam Example") } }
  let!(:clerk_b) { staff_with_roles!([ "pickup-staff", { store: store_b } ]) }

  before do
    configure_test_clerk_jwks!
    visit_rules!(same_day: true)
    travel_to(guam.local(today.year, today.month, today.day, 8, 0))
  end

  after { travel_back }

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  def visit!(store:, suffix:, date: today, window: "am")
    member = create_active_member!(demo_phone(suffix))
    grant_points!(member, 100)
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: date.iso8601, pickup_window: window).redemption
  end

  def visits(user, **params)
    get "/api/v1/admin/pickup_desk/visits", params: params, headers: h(user)
  end

  def no_show(redemption, user, key:, return_points: false, override_window: false)
    post "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/no_show",
         params: { idempotency_key: key, return_points: return_points, override_window: override_window }.to_json,
         headers: h(user)
  end

  def rebook(redemption, user, date:, window:)
    post "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/rebook",
         params: { pickup_date: date.iso8601, pickup_window: window }.to_json, headers: h(user)
  end

  describe "GET /api/v1/admin/pickup_desk/visits" do
    it "lists one store's visits on one day by window, with each day's count, for that store's staff only" do
      store_a.update!(visit_window_capacity: 2)
      early = visit!(store: store_a, suffix: 83, window: "am")
      late = visit!(store: store_a, suffix: 84, window: "pm")
      tomorrow = visit!(store: store_a, suffix: 85, date: today + 1, window: "am")
      visit!(store: store_b, suffix: 86, window: "am")

      visits(clerk_a)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body).to include("store_id" => store_a.id, "date" => today.iso8601, "today" => today.iso8601, "capacity" => 2,
                              "closed" => false, "pickup_day" => true)
      expect(body["visits"].pluck("id")).to eq([ early.id, late.id ])
      expect(body["visits"].first).to include("pickup_window" => "am", "pickup_window_label" => "10 AM – 12 PM",
                                              "visit_missed_at" => nil, "member_reference" => start_with("CGR-"))
      expect(body["windows"].map { |w| w.values_at("id", "booked", "capacity") }).to eq([ [ "am", 1, 2 ], [ "mid", 0, 2 ], [ "pm", 1, 2 ] ])
      expect(body["days"].first(2)).to eq([ { "date" => today.iso8601, "waiting" => 2 }, { "date" => (today + 1).iso8601, "waiting" => 1 } ])
      expect(body["schedule_days"].first).to eq("date" => today.iso8601, "waiting" => 2, "visits" => 2, "bookable" => true,
                                                "closed" => false, "past" => false)
      expect(response.body).not_to include("phone", "email")

      visits(clerk_a, date: (today + 1).iso8601)
      expect(response.parsed_body["visits"].pluck("id")).to eq([ tomorrow.id ])

      # Another store's list is refused and never named; an owner picks any store.
      visits(clerk_a, store_id: store_b.id)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("wrong_store")
      visits(owner, store_id: store_b.id)
      expect(response.parsed_body["visits"].size).to eq(1)
      visits(owner)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "keeps past and newly closed days that still have visits on the schedule, but not on the rebook list" do
      past = visit!(store: store_a, suffix: 95)
      closing = visit!(store: store_a, suffix: 96, date: today + 3)
      store_a.update!(closed_dates: [ today + 3 ])
      travel_to(guam.local(today.year, today.month, today.day + 2, 8, 0))

      visits(clerk_a)
      body = response.parsed_body
      rows = body["schedule_days"].index_by { |row| row["date"] }
      expect(rows[today.iso8601]).to include("past" => true, "bookable" => false, "waiting" => 1)
      expect(rows[(today + 3).iso8601]).to include("closed" => true, "bookable" => false, "waiting" => 1)
      expect(body["days"].pluck("date")).not_to include(today.iso8601, (today + 3).iso8601)

      visits(clerk_a, date: (today + 3).iso8601)
      expect(response.parsed_body).to include("closed" => true)
      expect(response.parsed_body["visits"].pluck("id")).to eq([ closing.id ])
      visits(clerk_a, date: today.iso8601)
      expect(response.parsed_body["visits"].pluck("id")).to eq([ past.id ])
    end

    it "refuses a day outside the list and people without desk access" do
      visits(clerk_a, date: (today + 30).iso8601)
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      visits(clerk_a, date: "garbage")
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      visits(staff_with_roles!("read-only"))
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "a missed visit under the hold rule" do
    before { visit_rules!(missed_policy: "hold") }

    it "marks the visit missed without a refund, then gives the points back on request" do
      redemption = visit!(store: store_a, suffix: 87)
      member = redemption.consumer_account
      travel_to(guam.local(today.year, today.month, today.day, 12, 30))

      no_show(redemption, clerk_a, key: "desk-key-missed")
      expect(response).to have_http_status(:ok)
      pickup = response.parsed_body["pickup"]
      expect(pickup).to include("status" => "pending_pickup", "visit_missed_at" => be_present)
      expect(balance_of(member)).to eq(70)
      expect(item.reload.stock_qty).to eq(7)
      expect(AuditLog.find_by!(action: "reward_redemption.visit_missed", target_id: redemption.id.to_s).metadata_json)
        .to include("before_window_end" => false, "pickup_store_id" => store_a.id)

      no_show(redemption, clerk_a, key: "desk-key-missed")
      expect(response.parsed_body["replayed"]).to be(true)
      expect(AuditLog.where(action: "reward_redemption.visit_missed", target_id: redemption.id.to_s).count).to eq(1)
      expect(RewardRedemptionExpiryJob.perform_now(now: redemption.expires_at + 1.day)).to eq(expired: 0, held: true)

      no_show(redemption, clerk_a, key: "desk-key-return", return_points: true)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickup"]).to include("status" => "no_show", "no_show_by" => "Sam Example")
      expect(balance_of(member)).to eq(100)
      expect(item.reload.stock_qty).to eq(8)
      expect(AuditLog.find_by!(action: "reward_redemption.no_show", target_id: redemption.id.to_s).metadata_json)
        .to include("refunded_points" => 30)
    end

    it "still waits for the window to end unless staff confirm, and can still hand the item over" do
      redemption = visit!(store: store_a, suffix: 88)
      no_show(redemption, clerk_a, key: "desk-key-early")
      expect(response.parsed_body["code"]).to eq("window_not_over")
      no_show(redemption, clerk_a, key: "desk-key-early", override_window: true)
      expect(response.parsed_body["pickup"]["visit_missed_at"]).to be_present

      post "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/fulfill",
           params: { idempotency_key: "desk-key-late-collect", id_checked: true }.to_json, headers: h(clerk_a)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickup"]["status"]).to eq("fulfilled")
    end

    it "does not keep the device's key, so the same key can still hand the item over" do
      redemption = visit!(store: store_a, suffix: 94)
      travel_to(guam.local(today.year, today.month, today.day, 12, 30))
      no_show(redemption, clerk_a, key: "desk-key-shared")
      expect(redemption.reload.staff_action_key).to be_nil

      post "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/fulfill",
           params: { idempotency_key: "desk-key-shared", id_checked: true }.to_json, headers: h(clerk_a)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("replayed" => false)
      expect(response.parsed_body["pickup"]["status"]).to eq("fulfilled")
    end

    it "refunds at once under the refund rule (today's behavior)" do
      visit_rules!(missed_policy: "refund")
      redemption = visit!(store: store_a, suffix: 89)
      travel_to(guam.local(today.year, today.month, today.day, 12, 30))
      no_show(redemption, clerk_a, key: "desk-key-refund")
      expect(response.parsed_body["pickup"]["status"]).to eq("no_show")
      expect(balance_of(redemption.consumer_account)).to eq(100)
    end
  end

  describe "POST /api/v1/admin/pickup_desk/pickups/:id/rebook" do
    it "rebooks a missed visit at the same store, clears the miss, and logs who did it" do
      visit_rules!(missed_policy: "hold")
      redemption = visit!(store: store_a, suffix: 90)
      travel_to(guam.local(today.year, today.month, today.day, 12, 30))
      no_show(redemption, clerk_a, key: "desk-key-missed-2")

      rebook(redemption, clerk_a, date: today, window: "pm")
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["changed"]).to be(true)
      expect(response.parsed_body["pickup"]).to include("pickup_date" => today.iso8601, "pickup_window" => "pm",
                                                        "visit_missed_at" => nil, "status" => "pending_pickup")
      expect(redemption.reload.pickup_window_ends_at).to eq(guam.local(2027, 1, 12, 18))
      entry = AuditLog.find_by!(action: "reward_redemption.rescheduled", target_id: redemption.id.to_s)
      expect(entry.actor_staff_user_id).to eq(clerk_a.id)
      expect(entry.metadata_json).to include("source" => "staff", "was_missed" => true, "from_window" => "am", "to_window" => "pm")
      expect(balance_of(redemption.consumer_account)).to eq(70)
    end

    it "lets staff pick a window that has started but not ended, never an ended one, a full one or another store's pickup" do
      store_a.update!(visit_window_capacity: 1)
      redemption = visit!(store: store_a, suffix: 91, date: today + 1)
      visit!(store: store_a, suffix: 92, date: today + 2, window: "mid")
      travel_to(guam.local(today.year, today.month, today.day, 13, 30))

      rebook(redemption, clerk_a, date: today, window: "am")
      expect(response.parsed_body["code"]).to eq("visit_too_soon")
      rebook(redemption, clerk_a, date: today + 2, window: "mid")
      expect(response.parsed_body["code"]).to eq("visit_window_full")
      rebook(redemption, clerk_b, date: today, window: "mid")
      expect(response).to have_http_status(:forbidden)
      rebook(redemption, clerk_a, date: today, window: "mid")
      expect(response).to have_http_status(:ok)
      expect(redemption.reload.pickup_date).to eq(today)
    end

    it "refuses a pickup that is no longer waiting" do
      redemption = visit!(store: store_a, suffix: 93)
      RewardRedemptionRefund.cancel!(redemption: redemption, source: "staff", staff_user: owner)
      rebook(redemption, clerk_a, date: today + 1, window: "am")
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("not_pending")
    end
  end
end
