require "rails_helper"

# p2.06: the public Rewards catalog and a member's redemptions (pickup, raffle entries, cancel).
RSpec.describe "Rewards shop: catalog and redemptions", type: :request do
  before { stub_env("CURRENT_REWARDS_API_ENABLED" => "true") }

  let!(:store) { shop_store!(slug: "spec-open-daily") }
  let!(:closed_store) { shop_store!(slug: "spec-closed-store", active: false) }
  let!(:hat) { shop_item!(slug: "spec-hat", points: 80, stock: 3) }
  let!(:tee) { shop_item!(slug: "spec-tee", points: 60, stock: 2, category: "shirts", sizes_json: %w[S M L]) }
  let!(:raffle) { shop_item!(slug: "spec-raffle", kind: "raffle", points: 20, stock: 1, draw_at: 10.days.from_now) }
  let!(:member) { create_active_member!(demo_phone(11)) }
  let(:headers) { json_headers(bearer(member_access_token(member))) }

  def redeem(params, as: headers)
    post "/api/v1/rewards/redemptions", params: params.to_json, headers: as
  end

  def cancel(code, as: headers)
    post "/api/v1/rewards/redemptions/#{code}/cancel", headers: as
  end

  describe "GET /api/v1/public/rewards_catalog" do
    it "lists active items, active stores and the pickup windows; raffles carry the demo notice" do
      shop_item!(slug: "spec-off", active: false)
      get "/api/v1/public/rewards_catalog"
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      slugs = body["items"].map { |i| i["id"] }
      expect(slugs).to include("spec-hat", "spec-tee", "spec-raffle")
      expect(slugs).not_to include("spec-off")
      expect(body["stores"].map { |s| s["id"] }).to include("spec-open-daily")
      expect(body["stores"].map { |s| s["id"] }).not_to include("spec-closed-store")
      expect(body["pickup_windows"].map { |w| w["id"] }).to eq(%w[am mid pm])
      expect(body["hold_days"]).to eq(7)
      raffle_row = body["items"].find { |i| i["id"] == "spec-raffle" }
      expect(raffle_row["raffle_notice"]).to eq("Demo — Official Rules / AMOE required before live launch")
      expect(body["items"].find { |i| i["id"] == "spec-hat" }["raffle_notice"]).to be_nil
      expect(body["raffle_notice"]).to eq("Demo — Official Rules / AMOE required before live launch")
    end

    it "publishes the display rate and respects an explicitly cleared rate" do
      SiteSetting.delete_all
      get "/api/v1/public/rewards_catalog"
      expect(response.parsed_body.fetch("points_per_pack")).to eq(10)
      expect(SiteSetting.exists?).to be(false)

      setting = SiteSetting.ensure_defaults!
      expect(setting.rewards_points_per_pack).to eq(10)
      [ 10, 25, nil ].each do |rate|
        setting.update!(rewards_points_per_pack: rate)
        get "/api/v1/public/rewards_catalog"
        expect(response.parsed_body.fetch("points_per_pack")).to eq(rate)
      end
      expect(setting.update(rewards_points_per_pack: 0)).to be(false)
    end

    it "marks a sold-out item out of stock" do
      hat.update!(stock_qty: 0)
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == "spec-hat" }
      expect(row).to include("out_of_stock" => true, "stock_qty" => 0)
    end

    it "hides sample items in production" do
      hat.update_columns(is_sample: true)
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/rewards_catalog"
      expect(response.parsed_body["items"].map { |i| i["id"] }).not_to include("spec-hat")
    end
  end

  describe "POST /api/v1/rewards/redemptions (pickup)" do
    before { grant_points!(member, 100) }

    it "offers only the store's hours and keeps the booked time after a schedule change" do
      store = PickupStore.create!(name: "Inarajan Papa Niyoc", village: "Inalåhan", pickup_weekdays: [ 3 ],
                                  hours_text: "Pickups 2 – 4 PM")
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["stores"].find { |s| s["id"] == store.slug }
      expect(row["pickup_windows"]).to eq([ { "id" => "1400-1600", "label" => "2 – 4 PM" } ])

      redeem(pickup_params(hat, store, window: "mid"))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_window")
      expect(hat.reload.stock_qty).to eq(3)
      expect(balance_of(member)).to eq(100)

      date = next_pickup_date(store)
      params = pickup_params(hat, store, date: date, window: "1400-1600", request_key: "store-hour-retry")
      redeem(params)
      expect(response).to have_http_status(:created)
      booked = RewardRedemption.where(consumer_account: member).sole
      store.update!(pickup_slots: [ { start: "14:30", end: "16:45" } ])
      redeem(params)
      expect(response.parsed_body.dig("redemption", "pickup_window_label")).to eq("2 – 4 PM")
      expect(booked.reload.pickup_window_ends_at).to eq(date.in_time_zone("Pacific/Guam") + 16.hours)
      expect(booked.expires_at).to eq(booked.pickup_window_ends_at + 7.days)
      expect(hat.reload.stock_qty).to eq(2)
      expect(balance_of(member)).to eq(20)
      cancel(booked.confirmation_code)
      expect(booked.reload.status).to eq("cancelled")
    end

    it "spends the points, takes one from stock and returns a confirmation code held until window end + 7 days" do
      date = next_pickup_date(store)
      redeem(pickup_params(hat, store, date: date, window: "pm"))
      expect(response).to have_http_status(:created), response.body
      body = response.parsed_body
      code = body.dig("redemption", "confirmation_code")
      expect(code).to match(/\ACG-[A-Z0-9]{6}\z/)
      expect(body["points_balance"]).to eq(20)
      expect(body.dig("redemption", "status")).to eq("pending_pickup")
      expect(body.dig("redemption", "pickup_window_label")).to eq("4 – 6 PM")

      redemption = RewardRedemption.find_by!(confirmation_code: code)
      ends_at = ActiveSupport::TimeZone["Pacific/Guam"].local(date.year, date.month, date.day, 18)
      expect(redemption.pickup_window_ends_at).to eq(ends_at)
      expect(redemption.expires_at).to eq(ends_at + 7.days)
      expect(hat.reload.stock_qty).to eq(2)
      expect(balance_of(member)).to eq(20)
      expect(RewardLedgerEntry.where(reward_redemption_id: redemption.id).pluck(:entry_kind, :delta_points))
        .to eq([ [ "redemption", -80 ] ])
    end

    it "refuses when the balance is short (422) and changes nothing" do
      shop_item!(slug: "spec-pricey", points: 500, stock: 1)
      redeem(pickup_params(RewardItem.find_by!(slug: "spec-pricey"), store))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("insufficient_points")
      expect(RewardRedemption.count).to eq(0)
      expect(balance_of(member)).to eq(100)
    end

    it "refuses an out-of-stock item (409) and changes nothing" do
      hat.update!(stock_qty: 0)
      redeem(pickup_params(hat, store))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("out_of_stock")
      expect(hat.reload.stock_qty).to eq(0)
      expect(balance_of(member)).to eq(100)
    end

    it "needs one of the item's sizes" do
      redeem(pickup_params(tee, store))
      expect(response.parsed_body["code"]).to eq("size_required")
      redeem(pickup_params(tee, store, size: "XXL"))
      expect(response.parsed_body["code"]).to eq("size_required")
      redeem(pickup_params(tee, store, size: "M"))
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("redemption", "selected_size")).to eq("M")
    end

    it "refuses an inactive store, a closed weekday, yesterday, a day past the horizon and an unknown window" do
      redeem(pickup_params(hat, closed_store))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_store")

      weekday_store = shop_store!(slug: "spec-mondays", weekdays: [ 1 ])
      today = Time.current.in_time_zone("Pacific/Guam").to_date
      not_monday = (1..7).map { |n| today + n }.find { |d| d.wday != 1 }
      redeem(pickup_params(hat, weekday_store, date: not_monday))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      redeem(pickup_params(hat, store, date: today - 1))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      redeem(pickup_params(hat, store, date: today + StoreVisitRules::DEFAULTS[:days_ahead] + 1))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_day")
      redeem(pickup_params(hat, store, window: "midnight"))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_window")
      expect(RewardRedemption.count).to eq(0)
      expect(hat.reload.stock_qty).to eq(3)
    end

    it "enforces per_member_limit, counting only live pickups" do
      hat.update!(per_member_limit: 1, points_cost: 10)
      redeem(pickup_params(hat, store))
      expect(response).to have_http_status(:created)
      first = response.parsed_body.dig("redemption", "confirmation_code")
      redeem(pickup_params(hat, store))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("per_member_limit")
      cancel(first)
      redeem(pickup_params(hat, store))
      expect(response).to have_http_status(:created)
    end

    it "404s an unknown item and refuses an inactive one" do
      redeem({ reward_item_id: "nope" })
      expect(response).to have_http_status(:not_found)
      hat.update!(active: false)
      redeem(pickup_params(hat, store))
      expect(response.parsed_body["code"]).to eq("item_unavailable")
    end

    it "needs a signed-in member (401)" do
      redeem(pickup_params(hat, store), as: json_headers)
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "what the member confirmed" do
    before { grant_points!(member, 300) }

    it "reads a JSON number as an id and a string as a slug, for items and stores" do
      decoy = shop_item!(slug: hat.id.to_s, points: 10, stock: 5)
      decoy_store = shop_store!(slug: store.id.to_s)
      redeem(pickup_params(hat, store).merge(reward_item_id: hat.id, pickup_store_id: store.id))
      expect(response).to have_http_status(:created), response.body
      expect(response.parsed_body.dig("redemption", "item", "id")).to eq("spec-hat")
      expect(response.parsed_body.dig("redemption", "pickup_store", "id")).to eq("spec-open-daily")

      redeem(pickup_params(hat, store).merge(reward_item_id: hat.id.to_s, pickup_store_id: store.id.to_s))
      expect(response.parsed_body.dig("redemption", "item", "id")).to eq(decoy.slug)
      expect(response.parsed_body.dig("redemption", "pickup_store", "id")).to eq(decoy_store.slug)
    end

    it "refuses a pickup when the item became a raffle (409 item_changed), spending nothing" do
      hat.update_columns(kind: "raffle", category: "raffle")
      redeem(pickup_params(hat, store, kind: "pickup"))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("item_changed")
      expect(balance_of(member)).to eq(300)
    end

    it "refuses a changed price (409 price_changed) and charges only what was confirmed" do
      hat.update!(points_cost: 100)
      redeem(pickup_params(hat, store, expected_points: 80))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("price_changed")
      expect(balance_of(member)).to eq(300)
      redeem({ reward_item_id: raffle.slug, entries: 2, expected_points: 20 })
      expect(response.parsed_body["code"]).to eq("price_changed")
      redeem(pickup_params(hat, store, expected_points: 100))
      expect(response).to have_http_status(:created)
    end

    it "returns the original booking for a retried request_key, charging once" do
      key = "intent-#{SecureRandom.hex(8)}"
      redeem(pickup_params(hat, store, request_key: key))
      expect(response).to have_http_status(:created)
      code = response.parsed_body.dig("redemption", "confirmation_code")
      redeem(pickup_params(hat, store, request_key: key))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("replayed" => true, "points_balance" => 220)
      expect(response.parsed_body.dig("redemption", "confirmation_code")).to eq(code)
      expect(RewardRedemption.count).to eq(1)
      expect(hat.reload.stock_qty).to eq(2)

      redeem(pickup_params(tee, store, size: "M", request_key: key))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("request_key_reused")
    end

    it "checks the visit time against the clock read after the store lock (a wait past the cutoff)" do
      visit_rules!(same_day: true, lead_minutes: 60)
      guam = ActiveSupport::TimeZone["Pacific/Guam"]
      today = guam.now.to_date
      # 10 AM starts 1 hour and 1 second away: bookable. The lock wait takes it past the 1-hour cutoff.
      travel_to(guam.local(today.year, today.month, today.day, 8, 59, 59))
      waited = ActiveSupport::Notifications.subscribe(RewardRedemptionCreator::STORE_LOCKED_EVENT) do
        travel_to(guam.local(today.year, today.month, today.day, 9, 0, 1))
      end
      redeem(pickup_params(hat, store, date: today, window: "am"))
      expect(response.parsed_body["code"]).to eq("visit_too_soon")
      expect(RewardRedemption.count).to eq(0)
    ensure
      ActiveSupport::Notifications.unsubscribe(waited) if waited
      travel_back
    end

    it "closes raffle entries at the draw" do
      raffle.update_columns(draw_at: 1.minute.ago)
      redeem({ reward_item_id: raffle.slug, entries: 1 })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("raffle_closed")
      expect(balance_of(member)).to eq(300)
    end

    it "never books or lists a synthetic sample store in production" do
      store.update_columns(is_sample: true)
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/rewards_catalog"
      expect(response.parsed_body["stores"].map { |s| s["id"] }).not_to include(store.slug)
      redeem(pickup_params(hat, store))
      expect(response.parsed_body["code"]).to eq("invalid_pickup_store")
    end

    it "lists every pending pickup even behind more than 50 newer raffle entries" do
      raffle.update_columns(points_cost: 1)
      redeem(pickup_params(hat, store))
      code = response.parsed_body.dig("redemption", "confirmation_code")
      51.times { RewardRedemptionCreator.call(account: member, item_ref: raffle.slug, entries: 1) }
      get "/api/v1/rewards/redemptions", headers: headers
      expect(response.parsed_body["redemptions"].map { |r| r["confirmation_code"] }).to include(code)
    end

    it "lists every pending pickup, with no cap on pending ones" do
      stub_const("Api::V1::Rewards::RedemptionsController::PENDING_LIMIT", 2)
      hat.update!(points_cost: 10)
      codes = Array.new(3) do
        redeem(pickup_params(hat, store))
        response.parsed_body.dig("redemption", "confirmation_code")
      end
      get "/api/v1/rewards/redemptions", headers: headers
      expect(response.parsed_body["redemptions"].map { |r| r["confirmation_code"] }).to include(*codes)
    end

    it "reports a replay's receipt outcome as unknown (null), never as a failure" do
      key = "intent-#{SecureRandom.hex(8)}"
      redeem(pickup_params(hat, store, request_key: key, receipt_email: "member@example.test"))
      expect(response.parsed_body["receipt_queued"]).to be(true)
      redeem(pickup_params(hat, store, request_key: key, receipt_email: "member@example.test"))
      expect(response.parsed_body).to include("replayed" => true, "receipt_queued" => nil)
    end

    it "tells an ended raffle (draw passed) apart from an unlaunched one in the catalog" do
      raffle.update_columns(draw_at: 1.minute.ago)
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == raffle.slug }
      expect(row).to include("entries_open" => false, "entries_closed_reason" => "draw_passed")
      raffle.update_columns(draw_at: 3.days.from_now)
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == raffle.slug }
      expect(row).to include("entries_open" => false, "entries_closed_reason" => "rules_required")
    end

    it "hides a pickup's photo path once its attached asset loses clearance" do
      photo = MediaAsset.create!(object_key: "rewards/spec-hat.jpg", public_url: "https://media.shimizu-technology.com/rewards/spec-hat.jpg",
                                 alt_text: "Synthetic hat", license_status: "licensed", usage_scope: "current_guam")
      hat.update!(media: photo, image_path: "merch/spec-hat.webp")
      redeem(pickup_params(hat, store))
      photo.update_columns(license_status: "needs_rights")
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/rewards/redemptions", headers: headers
      expect(response.parsed_body["redemptions"].first.dig("item", "image_path")).to be_nil
      expect(response.parsed_body["redemptions"].first.dig("item", "image_url")).to be_nil
    end

    it "gives away neither the address nor the description of a blocked, refused or archived photo" do
      photo = MediaAsset.create!(object_key: "rewards/spec-secret.jpg", public_url: "https://media.shimizu-technology.com/rewards/spec-secret.jpg",
                                 alt_text: "Synthetic unreleased bottle", license_status: "licensed", usage_scope: "current_guam")
      hat.update!(media: photo, image_path: nil, image_alt: nil)
      redeem(pickup_params(hat, store))
      blockers = {
        "not cleared" => -> { photo.update_columns(license_status: "needs_rights") },
        "refused" => -> { photo.update_columns(status: "refused") },
        "archived" => -> { photo.update_columns(status: "archived") }
      }
      blockers.each do |label, block|
        photo.update_columns(license_status: "licensed", status: "ready")
        block.call
        allow(PlatformMode).to receive(:current).and_return("production")
        get "/api/v1/public/rewards_catalog"
        image = response.parsed_body["items"].find { |i| i["id"] == hat.slug }["image"]
        expect(image["url"]).to be_nil, label
        expect(image["alt"]).to eq(hat.title), label
        get "/api/v1/rewards/redemptions", headers: headers
        item = response.parsed_body["redemptions"].first["item"]
        expect(item["image_url"]).to be_nil, label
        expect(item["image_alt"]).to eq(hat.title), label
      end
    end

    it "loads every pickup's photo in a fixed number of queries" do
      photo = ->(key) { MediaAsset.create!(object_key: "rewards/spec-#{key}.jpg", public_url: "https://media.shimizu-technology.com/rewards/spec-#{key}.jpg", alt_text: "Synthetic #{key}", license_status: "licensed", usage_scope: "current_guam") }
      hat.update!(media: photo.call("hat"))
      tee.update!(media: photo.call("tee"))
      redeem(pickup_params(hat, store))
      one = count_queries(matching: /FROM "media_assets"/) { get "/api/v1/rewards/redemptions", headers: headers }
      redeem(pickup_params(tee, store, size: "M"))
      expect(response).to have_http_status(:created), response.body
      two = count_queries(matching: /FROM "media_assets"/) { get "/api/v1/rewards/redemptions", headers: headers }
      expect(response.parsed_body["redemptions"].size).to eq(2)
      expect(two).to eq(one)
    end

    it "carries a chosen photo's address, so a pending pickup keeps its photo after the item leaves the catalog" do
      photo = MediaAsset.create!(object_key: "rewards/spec-cap.jpg", public_url: "https://media.shimizu-technology.com/rewards/spec-cap.jpg",
                                 alt_text: "Synthetic cap", license_status: "licensed", usage_scope: "current_guam")
      hat.update!(media: photo, image_path: nil)
      redeem(pickup_params(hat, store))
      hat.update!(active: false)
      get "/api/v1/rewards/redemptions", headers: headers
      item = response.parsed_body["redemptions"].first["item"]
      expect(item["image_path"]).to be_nil
      expect(item["image_url"]).to eq(photo.resolved_url)
      expect(item["image_url"]).to be_present
    end
  end

  describe "raffle entries" do
    before { grant_points!(member, 100) }

    it "spends points per entry, takes no stock and isn't cancellable" do
      redeem({ reward_item_id: raffle.slug, entries: 3 })
      expect(response).to have_http_status(:created), response.body
      body = response.parsed_body
      expect(body["points_balance"]).to eq(40)
      expect(body.dig("redemption", "kind")).to eq("raffle_entry")
      expect(body.dig("redemption", "entries")).to eq(3)
      expect(raffle.reload.stock_qty).to eq(1)

      cancel(body.dig("redemption", "confirmation_code"))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("not_cancellable")
      expect(balance_of(member)).to eq(40)
    end

    it "refuses 0 or more than 10 entries" do
      redeem({ reward_item_id: raffle.slug, entries: 0 })
      expect(response.parsed_body["code"]).to eq("invalid_entries")
      redeem({ reward_item_id: raffle.slug, entries: 11 })
      expect(response.parsed_body["code"]).to eq("invalid_entries")
    end
  end

  # Launch policy: raffle entries stay a labeled demo on preview and in development;
  # production refuses them until the item has its official rules URL and AMOE instructions.
  describe "raffle legal guard" do
    let(:rules) do
      { official_rules_url: "https://example.test/rules/spec-raffle",
        sase_amoe_instructions: "Free entry by mail: a 3 x 5 card and a SASE to the synthetic address." }
    end

    before { grant_points!(member, 100) }

    def in_mode(mode)
      allow(PlatformMode).to receive(:current).and_return(mode)
    end

    it "refuses a production raffle entry without the official rules and AMOE (422), spending nothing" do
      in_mode("production")
      raffle.update_columns(official_rules_url: rules[:official_rules_url]) # AMOE still missing
      redeem({ reward_item_id: raffle.slug, entries: 1 })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("raffle_rules_required")
      expect(RewardRedemption.count).to eq(0)
      expect(balance_of(member)).to eq(100)

      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == "spec-raffle" }
      expect(row).to include("entries_open" => false, "raffle_notice" => RewardItem::RAFFLE_DEMO_NOTICE)
    end

    it "accepts a production raffle entry once both are set, and drops the demo notice" do
      in_mode("production")
      raffle.update!(rules)
      redeem({ reward_item_id: raffle.slug, entries: 2 })
      expect(response).to have_http_status(:created), response.body
      expect(balance_of(member)).to eq(60)

      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == "spec-raffle" }
      expect(row).to include("entries_open" => true, "raffle_notice" => nil,
                             "official_rules_url" => rules[:official_rules_url],
                             "sase_amoe_instructions" => rules[:sase_amoe_instructions])
    end

    %w[preview development].each do |mode|
      it "keeps demo raffle entries working in #{mode} without the legal fields" do
        in_mode(mode)
        redeem({ reward_item_id: raffle.slug, entries: 1 })
        expect(response).to have_http_status(:created), response.body
        expect(balance_of(member)).to eq(80)
        get "/api/v1/public/rewards_catalog"
        row = response.parsed_body["items"].find { |i| i["id"] == "spec-raffle" }
        expect(row).to include("entries_open" => true, "raffle_notice" => RewardItem::RAFFLE_DEMO_NOTICE)
      end
    end

    it "only takes an https rules link" do
      expect(raffle.update(official_rules_url: "http://example.test/rules")).to be(false)
      expect(raffle.errors[:official_rules_url]).to be_present
    end
  end

  describe "cancel" do
    before { grant_points!(member, 100) }

    it "refunds the points once, restores stock (+1), and refuses a second cancel with 409" do
      redeem(pickup_params(hat, store))
      code = response.parsed_body.dig("redemption", "confirmation_code")
      expect(hat.reload.stock_qty).to eq(2)

      cancel(code)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("points_balance" => 100, "refunded_points" => 80)
      expect(response.parsed_body.dig("redemption", "status")).to eq("cancelled")
      expect(hat.reload.stock_qty).to eq(3)

      cancel(code)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("not_pending")
      expect(hat.reload.stock_qty).to eq(3)
      expect(balance_of(member)).to eq(100)
      redemption = RewardRedemption.find_by!(confirmation_code: code)
      expect(RewardLedgerEntry.where(reward_redemption_id: redemption.id).order(:id).pluck(:entry_kind, :delta_points))
        .to eq([ [ "redemption", -80 ], [ "redemption_refund", 80 ] ])
      expect(redemption.refunded_ledger_entry_id).to eq(RewardLedgerEntry.find_by!(reward_redemption_id: redemption.id, entry_kind: "redemption_refund").id)
      expect(redemption).to have_attributes(cancel_source: "consumer")
    end

    it "only cancels the member's own pickups (404 otherwise)" do
      redeem(pickup_params(hat, store))
      code = response.parsed_body.dig("redemption", "confirmation_code")
      other = create_active_member!(demo_phone(12))
      cancel(code, as: json_headers(bearer(member_access_token(other))))
      expect(response).to have_http_status(:not_found)
      expect(RewardRedemption.find_by!(confirmation_code: code).status).to eq("pending_pickup")
    end
  end

  describe "GET /api/v1/rewards/redemptions" do
    it "lists only the member's own redemptions, newest first, with the balance" do
      grant_points!(member, 200)
      redeem(pickup_params(hat, store))
      redeem({ reward_item_id: raffle.slug, entries: 1 })
      other = create_active_member!(demo_phone(13))
      grant_points!(other, 100)
      redeem(pickup_params(hat, store), as: json_headers(bearer(member_access_token(other))))

      get "/api/v1/rewards/redemptions", headers: headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      # Pending pickups first (all of them), then recent history.
      expect(body["redemptions"].map { |r| r["kind"] }).to eq(%w[pickup raffle_entry])
      expect(body["points_balance"]).to eq(100)
      expect(body["redemptions"].find { |r| r["kind"] == "pickup" }["cancellable"]).to be(true)
      expect(response.headers["Cache-Control"]).to include("no-store")
    end
  end

  describe "receipt email" do
    before do
      grant_points!(member, 100)
      RewardReceiptDeliveryJob.queue_adapter = :inline
    end

    after do
      RewardReceiptDeliveryJob.queue_adapter = ActiveJob::Base.queue_adapter
      RewardReceiptService.custom_sender = nil
    end

    it "sends one receipt with the 21+ responsibility line when the member gives an email, and stores no email" do
      sent = []
      RewardReceiptService.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
      stub_env("PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live", "MEMBER_EMAIL_FROM" => nil)

      redeem(pickup_params(hat, store, receipt_email: "member@example.test"))
      expect(response).to have_http_status(:created)
      expect(response.parsed_body["receipt_queued"]).to be(true)
      expect(sent.size).to eq(1)
      expect(sent.first[:to]).to eq([ "member@example.test" ])
      expect(sent.first[:from]).to eq("Current Guam <noreply@shimizu-technology.com>")
      code = response.parsed_body.dig("redemption", "confirmation_code")
      expect(sent.first[:text]).to include(code, "21+ · Enjoy responsibly · Do not forward to anyone under 21", "photo ID")
      # LC-28: the account holds no name to match an ID against.
      expect(sent.first[:text]).to include("Bring this code and a valid photo ID showing you're 21 or older.")
      expect(sent.first[:text]).not_to include("match your account")
      expect(member.reload.email).to be_nil
      expect(RewardRedemption.column_names.grep(/email/)).to be_empty
    end

    it "reroutes to the sandbox inbox in preview and never writes the member's address into it" do
      sent = []
      RewardReceiptService.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
      stub_env("PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox",
               "PREVIEW_SANDBOX_EMAIL" => nil, "EMAIL_SANDBOX_TO" => nil)

      redeem(pickup_params(hat, store, receipt_email: "member@example.test"))
      expect(sent.first[:to]).to eq([ "admin@shimizu-technology.com" ])
      expect(sent.first[:subject]).to start_with("[PREVIEW SANDBOX]")
      expect(sent.first.to_s).not_to include("member@example.test")
    end

    it "sends from MEMBER_EMAIL_FROM, like every member email, never the staff sender" do
      sent = []
      RewardReceiptService.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
      stub_env("PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live",
               "MEMBER_EMAIL_FROM" => "Current Guam <rewards@example.test>",
               "RESEND_FROM_EMAIL" => "Ambros Staff Admin <staff@example.test>")

      redeem(pickup_params(hat, store, receipt_email: "member@example.test"))
      expect(sent.sole[:from]).to eq("Current Guam <rewards@example.test>")
    end

    it "queues the receipt with the address sealed, never in plaintext job arguments" do
      RewardReceiptDeliveryJob.queue_adapter = :test
      redeem(pickup_params(hat, store, receipt_email: "member@example.test"))
      jobs = RewardReceiptDeliveryJob.queue_adapter.enqueued_jobs
      expect(jobs.size).to eq(1)
      expect(jobs.first.to_s).not_to include("member@example.test")
      sealed = jobs.first[:args].last
      expect(RewardReceiptDeliveryJob.encryptor.decrypt_and_verify(sealed, purpose: RewardReceiptDeliveryJob::SEAL_PURPOSE))
        .to eq("member@example.test")
    end

    it "still returns the committed booking when the receipt can't be queued" do
      allow(RewardReceiptDeliveryJob).to receive(:perform_later).and_raise(StandardError, "queue down")
      redeem(pickup_params(hat, store, receipt_email: "member@example.test"))
      expect(response).to have_http_status(:created)
      expect(response.parsed_body["receipt_queued"]).to be(false)
      expect(response.parsed_body.dig("redemption", "confirmation_code")).to be_present
      expect(RewardRedemption.count).to eq(1)
      expect(balance_of(member)).to eq(20)
    end

    it "sends no booking receipt for a pickup cancelled before the job ran" do
      sent = []
      RewardReceiptService.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
      RewardReceiptDeliveryJob.queue_adapter = :test
      redeem(pickup_params(hat, store, receipt_email: "member@example.test"))
      code = response.parsed_body.dig("redemption", "confirmation_code")
      cancel(code)
      expect(response).to have_http_status(:ok)
      job = RewardReceiptDeliveryJob.queue_adapter.enqueued_jobs.sole
      RewardReceiptDeliveryJob.perform_now(*ActiveJob::Arguments.deserialize(job[:args]))
      expect(sent).to be_empty
    end

    it "sends no receipt when the optional field is left blank, even if the account has an email" do
      sent = []
      RewardReceiptService.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
      member.update!(email: "account@example.test")
      redeem(pickup_params(hat, store))
      expect(response).to have_http_status(:created)
      expect(response.parsed_body["receipt_queued"]).to be(false)
      expect(sent).to be_empty
    end

    it "sends nothing without an email, and refuses a malformed one before redeeming (422)" do
      sent = []
      RewardReceiptService.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
      redeem(pickup_params(hat, store))
      expect(response.parsed_body["receipt_queued"]).to be(false)
      expect(sent).to be_empty

      redeem(pickup_params(hat, store, receipt_email: "not-an-email"))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invalid_email")
      expect(RewardRedemption.count).to eq(1)
    end
  end
end
