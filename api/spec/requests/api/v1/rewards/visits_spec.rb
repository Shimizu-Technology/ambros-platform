require "rails_helper"

# Slice R4: a member books a dated store visit with a Rewards pickup, sees it, and can move or
# cancel it until the window starts. Synthetic stores, items and members only.
RSpec.describe "Rewards store visits (member)", type: :request do
  let(:guam) { ActiveSupport::TimeZone["Pacific/Guam"] }
  let!(:store) { shop_store!(slug: "spec-visit-store") }
  let!(:hat) { shop_item!(slug: "spec-visit-hat", points: 20, stock: 6) }
  let!(:member) { create_active_member!(demo_phone(81)) }
  let!(:other) { create_active_member!(demo_phone(82)) }
  # Minted per request: access tokens are short-lived, and these examples travel hours ahead.
  def headers = json_headers(bearer(member_access_token(member)))
  def other_headers = json_headers(bearer(member_access_token(other)))
  # A fixed Tuesday 8 AM in Guam, so every window today is still bookable.
  let(:today) { Date.new(2027, 1, 12) }

  before do
    travel_to(guam.local(today.year, today.month, today.day, 8, 0))
    grant_points!(member, 200)
    grant_points!(other, 200)
  end

  after { travel_back }

  def book(date: today + 1, window: "am", as: headers)
    post "/api/v1/rewards/redemptions", params: pickup_params(hat, store, date: date, window: window).to_json, headers: as
  end

  def reschedule(code, date:, window:, as: headers)
    post "/api/v1/rewards/redemptions/#{code}/reschedule",
         params: { pickup_date: date.iso8601, pickup_window: window }.to_json, headers: as
  end

  def code = response.parsed_body.dig("redemption", "confirmation_code")

  # The owner's same-day option: book today, a window at least an hour out, 14 days ahead.
  def same_day! = visit_rules!(same_day: true, lead_minutes: 60, days_ahead: 14)

  describe "GET /api/v1/rewards/visit_days" do
    it "by default lists today's booking range: tomorrow through 21 days, missed visits refunded" do
      get "/api/v1/rewards/visit_days", params: { pickup_store_id: store.slug }, headers: headers
      body = response.parsed_body
      expect(body["rules"]).to eq("window_minutes" => 120, "days_ahead" => 21, "same_day" => false,
                                  "lead_minutes" => 0, "hold_missed" => false)
      expect(body["days"].pluck("date").values_at(0, -1)).to eq([ today + 1, today + 21 ].map(&:iso8601))
      expect(body["days"].first["windows"].pluck("open")).to eq([ true, true, true ])
    end

    it "lists the store's bookable days and windows under the rules, never anyone's booking" do
      same_day!
      store.update!(closed_dates: [ (today + 2).iso8601 ], visit_window_capacity: 1)
      book(date: today + 3, window: "mid", as: other_headers)
      travel_to(guam.local(today.year, today.month, today.day, 9, 30))

      get "/api/v1/rewards/visit_days", params: { pickup_store_id: store.slug }, headers: headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body).to include("pickup_store_id" => store.slug, "today" => today.iso8601)
      expect(body["rules"]).to eq("window_minutes" => 120, "days_ahead" => 14, "same_day" => true,
                                  "lead_minutes" => 60, "hold_missed" => false)
      dates = body["days"].pluck("date")
      expect(dates.first).to eq(today.iso8601)
      expect(dates.last).to eq((today + 14).iso8601)
      expect(dates).not_to include((today + 2).iso8601)
      first = body["days"].first["windows"]
      expect(first.map { |w| w.values_at("id", "open", "reason") }).to eq([ [ "am", false, "too_soon" ], [ "mid", true, nil ], [ "pm", true, nil ] ])
      full = body["days"].find { |d| d["date"] == (today + 3).iso8601 }["windows"].find { |w| w["id"] == "mid" }
      expect(full).to eq("id" => "mid", "label" => "1 – 3 PM", "open" => false, "reason" => "full")
      expect(response.body).not_to include("booked", "capacity", other.public_reference)
    end

    it "needs a member and a bookable store" do
      get "/api/v1/rewards/visit_days", params: { pickup_store_id: store.slug }
      expect(response).to have_http_status(:unauthorized)
      store.update!(active: false)
      get "/api/v1/rewards/visit_days", params: { pickup_store_id: store.slug }, headers: headers
      expect(response.parsed_body["code"]).to eq("invalid_pickup_store")
    end
  end

  describe "booking" do
    it "refuses today by default, as before" do
      book(date: today, window: "pm")
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
    end

    it "with same-day booking on, books a visit an hour out, shows the store's address, and refuses one sooner" do
      same_day!
      book(date: today, window: "am")
      expect(response).to have_http_status(:created)
      redemption = response.parsed_body["redemption"]
      expect(redemption).to include("pickup_date" => today.iso8601, "pickup_window" => "am",
                                    "pickup_window_label" => "10 AM – 12 PM", "cancellable" => true,
                                    "reschedulable" => true, "visit_missed" => false)
      expect(redemption["pickup_store"]).to include("name" => store.name, "address" => store.address)
      expect(Time.iso8601(redemption["pickup_window_starts_at"])).to eq(guam.local(2027, 1, 12, 10))

      travel_to(guam.local(today.year, today.month, today.day, 12, 1))
      book(date: today, window: "mid")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "visit_too_soon")
      expect(response.parsed_body["message"]).to include("at least 1 hour")
    end

    it "uses the rules staff set: a shorter window, fewer days ahead and no same-day cutoff" do
      visit_rules!(window_minutes: 60, days_ahead: 3, same_day: true, lead_minutes: 0)
      book(date: today + 4, window: "1000-1100")
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      book(date: today, window: "am")
      expect(response.parsed_body["code"]).to eq("invalid_pickup_window")
      travel_to(guam.local(today.year, today.month, today.day, 10, 0))
      book(date: today, window: "1000-1100")
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("redemption", "pickup_window_label")).to eq("10 – 11 AM")
    end

    it "refuses a closed date and a full window without spending points or stock" do
      store.update!(closed_dates: [ (today + 1).iso8601 ], visit_window_capacity: 1)
      book(date: today + 1)
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")

      book(date: today + 2, as: other_headers)
      expect(response).to have_http_status(:created)
      book(date: today + 2)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("visit_window_full")
      expect(balance_of(member)).to eq(200)
      expect(hat.reload.stock_qty).to eq(5)

      # A cancelled visit frees its place.
      RewardRedemptionRefund.cancel!(redemption: RewardRedemption.find_by!(consumer_account_id: other.id), source: "consumer")
      book(date: today + 2)
      expect(response).to have_http_status(:created)
    end
  end

  describe "POST /api/v1/rewards/redemptions/:code/reschedule" do
    it "moves a waiting visit at the same store before it starts, and logs it" do
      book(date: today + 1, window: "am")
      booked = code
      reschedule(booked, date: today + 2, window: "pm")
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["changed"]).to be(true)
      expect(body["redemption"]).to include("pickup_date" => (today + 2).iso8601, "pickup_window" => "pm",
                                            "pickup_window_label" => "4 – 6 PM", "status" => "pending_pickup")
      redemption = RewardRedemption.find_by!(confirmation_code: booked)
      expect(redemption.pickup_window_ends_at).to eq(guam.local(2027, 1, 14, 18))
      expect(redemption.expires_at).to eq(redemption.pickup_window_ends_at + 7.days)
      expect(balance_of(member)).to eq(180)
      entry = AuditLog.find_by!(action: "reward_redemption.rescheduled", target_id: redemption.id.to_s)
      expect(entry.actor_role).to eq("consumer")
      expect(entry.metadata_json).to include("source" => "member", "from_date" => (today + 1).iso8601, "from_window" => "am",
                                             "to_date" => (today + 2).iso8601, "to_window" => "pm")

      reschedule(booked, date: today + 2, window: "pm")
      expect(response.parsed_body["changed"]).to be(false)
      expect(AuditLog.where(action: "reward_redemption.rescheduled", target_id: redemption.id.to_s).count).to eq(1)
    end

    it "keeps the rules: a full window (not counting itself), the cutoff, and a closed date" do
      same_day!
      store.update!(visit_window_capacity: 1, closed_dates: [ (today + 4).iso8601 ])
      book(date: today + 1, window: "am")
      mine = code
      book(date: today + 2, window: "am", as: other_headers)

      reschedule(mine, date: today + 2, window: "am")
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("visit_window_full")
      reschedule(mine, date: today + 4, window: "am")
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      travel_to(guam.local(today.year, today.month, today.day, 9, 30))
      reschedule(mine, date: today, window: "am")
      expect(response.parsed_body["code"]).to eq("visit_too_soon")
      expect(RewardRedemption.find_by!(confirmation_code: mine).pickup_date).to eq(today + 1)
    end

    it "refuses once the window has started, and so does Cancel; another member's code is a 404" do
      same_day!
      book(date: today, window: "mid")
      mine = code
      reschedule(mine, date: today + 1, window: "am", as: other_headers)
      expect(response).to have_http_status(:not_found)

      travel_to(guam.local(today.year, today.month, today.day, 13, 0))
      reschedule(mine, date: today + 1, window: "am")
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("visit_started")
      post "/api/v1/rewards/redemptions/#{mine}/cancel", headers: headers
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("visit_started")
      expect(balance_of(member)).to eq(180)

      get "/api/v1/rewards/redemptions", headers: headers
      row = response.parsed_body["redemptions"].find { |r| r["confirmation_code"] == mine }
      expect(row).to include("cancellable" => false, "reschedulable" => false, "status" => "pending_pickup")
    end

    it "lets the member cancel right up to the start" do
      same_day!
      book(date: today, window: "mid")
      mine = code
      travel_to(guam.local(today.year, today.month, today.day, 12, 59))
      post "/api/v1/rewards/redemptions/#{mine}/cancel", headers: headers
      expect(response).to have_http_status(:ok)
      expect(balance_of(member)).to eq(200)
    end
  end
end
