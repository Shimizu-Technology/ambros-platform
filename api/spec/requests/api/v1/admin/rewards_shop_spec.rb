require "rails_helper"

# p2.06: the admin Rewards shop. Items and pickup stores sit under `current.rewards_catalog`,
# redemption oversight under `current.redemptions` (view for reads, manage for writes). The
# ticket's super_admin/marketing are today's Owner and Current Guam marketing; every role without
# the key gets 403.
RSpec.describe "Admin Rewards shop", type: :request do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store) { shop_store!(slug: "spec-admin-store") }
  let!(:item) { shop_item!(slug: "spec-admin-hat", points: 30, stock: 4) }
  let(:lager) { reward_brand(slug: "spec-admin-lager") }
  let(:tobacco_brand) { reward_brand(slug: "spec-admin-tobacco-co", category_slug: "tobacco") }

  let!(:owner) { staff_with_roles!("owner") }
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }

  before { configure_test_clerk_jwks! }

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  # The version the screen read: a stock change must name it (expected_updated_at).
  def opened_at(record) = record.reload.updated_at.utc.iso8601(6)

  def item_payload(overrides = {})
    {
      reward_item: {
        slug: "spec-new-tee", title: "Spec New Tee", short_name: "new tee", kind: "merch", category: "shirts",
        points_cost: 120, stock_qty: 10, sizes: %w[S M L], also_in: %w[holiday], active: true
      }.merge(overrides)
    }
  end

  def store_payload(overrides = {})
    { pickup_store: { slug: "spec-new-store", name: "Spec New Store", village: "Yigo", address: "Synthetic",
                      hours_text: "10–6", pickup_weekdays: [ 1, 3, 5 ], active: true }.merge(overrides) }
  end

  def pending_redemption!(member: create_active_member!(demo_phone(31)))
    grant_points!(member, 100)
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store).iso8601, pickup_window: "mid").redemption
  end

  describe "catalog CRUD" do
    it "creates, updates and deletes an item, and lists it with the embedded non-tobacco brands" do
      tobacco_brand
      lager
      post "/api/v1/admin/reward_items", params: item_payload(brand_id: lager.id).to_json, headers: h(marketer)
      expect(response).to have_http_status(:created), response.body
      created = response.parsed_body["reward_item"]
      expect(created).to include("sizes" => %w[S M L], "also_in" => %w[holiday], "brand_id" => lager.id)

      patch "/api/v1/admin/reward_items/#{created['id']}", params: { reward_item: { stock_qty: 3, sizes: [], expected_updated_at: created["updated_at"] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["reward_item"]).to include("stock_qty" => 3, "sizes" => [])

      get "/api/v1/admin/reward_items", headers: h(marketer)
      body = response.parsed_body
      expect(body["can_manage"]).to be(true)
      expect(body["eligible_brands"].map { |b| b["slug"] }).to include("spec-admin-lager")
      expect(body["eligible_brands"].map { |b| b["slug"] }).not_to include("spec-admin-tobacco-co")
      expect(body["raffle_notice"]).to eq("Demo — Official Rules / AMOE required before live launch")

      delete "/api/v1/admin/reward_items/#{created['id']}", headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(RewardItem.exists?(created["id"])).to be(false)
      expect(AuditLog.where(action: %w[reward_item.created reward_item.updated reward_item.deleted]).count).to eq(3)
    end

    it "uses the default pack rate before setup and preserves an explicitly cleared rate" do
      SiteSetting.delete_all
      get "/api/v1/admin/reward_items", headers: h(marketer)
      expect(response.parsed_body.fetch("points_per_pack")).to eq(10)
      expect(SiteSetting.exists?).to be(false)

      setting = SiteSetting.ensure_defaults!
      get "/api/v1/admin/reward_items", headers: h(marketer)
      expect(response.parsed_body.fetch("points_per_pack")).to eq(10)

      setting.update!(rewards_points_per_pack: nil)
      get "/api/v1/admin/reward_items", headers: h(marketer)
      expect(response.parsed_body.fetch("points_per_pack")).to be_nil
    end

    it "counts the stores members can book for the editor's preview, and says the mode" do
      shop_store!(slug: "spec-admin-sample-store").update!(is_sample: true)
      shop_store!(slug: "spec-admin-hidden-store", active: false)
      allow(PlatformMode).to receive(:current).and_return("preview")
      get "/api/v1/admin/reward_items", headers: h(marketer)
      expect(response.parsed_body).to include("bookable_store_count" => PickupStore.bookable.count, "platform_mode" => "preview")
      preview_count = response.parsed_body["bookable_store_count"]

      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/admin/reward_items", headers: h(marketer)
      # Other sample stores may already exist (seeds), so compare with the scope, not a fixed offset.
      production_count = PickupStore.active.where(is_sample: false).count
      expect(response.parsed_body).to include("bookable_store_count" => production_count, "platform_mode" => "production")
      expect(production_count).to be < preview_count
    end

    it "refuses a tobacco brand on an item (422) and saves nothing" do
      post "/api/v1/admin/reward_items", params: item_payload(brand_id: tobacco_brand.id).to_json, headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["brand_id"].join).to include("tobacco")
      expect(RewardItem.where(slug: "spec-new-tee")).to be_empty

      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { brand_id: tobacco_brand.id } }.to_json, headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(item.reload.brand_id).to be_nil
    end

    it "answers 422 when the database trigger refuses a brand that turned tobacco mid-request" do
      allow_any_instance_of(RewardItem).to receive(:brand_is_not_tobacco).and_return(nil)
      post "/api/v1/admin/reward_items", params: item_payload(brand_id: tobacco_brand.id).to_json, headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("tobacco_brand_refused")
    end

    it "refuses reclassifying a reward-item brand to tobacco through the brands admin (422)" do
      item.update!(brand: lager)
      editor = staff_with_roles!("ambros-site-editor")
      patch "/api/v1/admin/brands/#{lager.id}", params: { brand_category_id: reward_category("tobacco").id }.to_json,
                                                headers: h(editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(lager.reload.brand_category.slug).to eq("beer")
    end

    it "refuses a stale edit (409) instead of writing the old stock back over a redemption" do
      get "/api/v1/admin/reward_items", headers: h(owner)
      opened_at = response.parsed_body["reward_items"].find { |i| i["id"] == item.id }["updated_at"]
      pending_redemption!
      expect(item.reload.stock_qty).to eq(3)

      patch "/api/v1/admin/reward_items/#{item.id}",
            params: { reward_item: { title: "Renamed", stock_qty: 4, expected_updated_at: opened_at } }.to_json, headers: h(owner)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("stale_item")
      expect(item.reload).to have_attributes(stock_qty: 3, title: "Spec Admin Hat")

      fresh = response.parsed_body.dig("reward_item", "updated_at")
      patch "/api/v1/admin/reward_items/#{item.id}",
            params: { reward_item: { title: "Renamed", stock_qty: 3, expected_updated_at: fresh } }.to_json, headers: h(owner)
      expect(response).to have_http_status(:ok)
      expect(item.reload.title).to eq("Renamed")
    end

    it "caps staff stock raises below the column's range, and a cancel at the cap still refunds" do
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { stock_qty: 2_147_483_647, expected_updated_at: opened_at(item) } }.to_json, headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      redemption = pending_redemption!
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { stock_qty: RewardItem::MAX_STAFF_STOCK, expected_updated_at: opened_at(item) } }.to_json, headers: h(owner)
      expect(response).to have_http_status(:ok)
      post "/api/v1/admin/reward_redemptions/#{redemption.id}/cancel", headers: h(owner)
      expect(response).to have_http_status(:ok)
      expect(item.reload.stock_qty).to eq(RewardItem::MAX_STAFF_STOCK + 1)
    end

    it "refuses a negative stock (422)" do
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { stock_qty: -1, expected_updated_at: opened_at(item) } }.to_json, headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(item.reload.stock_qty).to eq(4)
    end

    it "won't delete an item that has redemptions (422) and keeps it" do
      pending_redemption!
      delete "/api/v1/admin/reward_items/#{item.id}", headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("reward_item_in_use")
      expect(RewardItem.exists?(item.id)).to be(true)
    end

    it "saves store-specific times in order and refuses invalid or overlapping windows" do
      early = { start: "09:15", end: "11:00" }
      late = { start: "14:00", end: "16:30" }
      post "/api/v1/admin/pickup_stores", params: store_payload(pickup_slots: [ late, early ]).to_json, headers: h(marketer)
      expect(response).to have_http_status(:created)
      saved = response.parsed_body.fetch("pickup_store")
      expect(saved["pickup_slots"]).to eq([ early.stringify_keys, late.stringify_keys ])
      expect(saved["pickup_windows"].pluck("label")).to eq([ "9:15 – 11 AM", "2 – 4:30 PM" ])

      [ nil, [], late, [ nil ], [ late, early, early ], [ { start: "25:00", end: "26:00" } ],
        [ { start: "11:00", end: "11:00" } ], [ late, { start: "15:30", end: "18:00" } ] ].each do |invalid|
        patch "/api/v1/admin/pickup_stores/#{saved['id']}", params: { pickup_store: { pickup_slots: invalid } }.to_json, headers: h(marketer)
        expect(response).to have_http_status(:unprocessable_content)
      end
      expect(PickupStore.find(saved["id"]).pickup_slots).to eq(saved["pickup_slots"])
      PickupStore.find(saved["id"]).update!(hours_text: "Pickups 4 – 6 PM")
      patch "/api/v1/admin/pickup_stores/#{saved['id']}", params: { pickup_store: { pickup_slots: [ late ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(PickupStore.find(saved["id"])).to have_attributes(pickup_slots: [ late.stringify_keys ], hours_text: nil)
    end

    it "saves a store's closed dates and visits per pickup time (slice R4), and refuses bad ones" do
      post "/api/v1/admin/pickup_stores",
           params: store_payload(closed_dates: [ "2027-01-01", "2026-12-25", "2027-01-01" ], visit_window_capacity: 6).to_json,
           headers: h(marketer)
      expect(response).to have_http_status(:created)
      saved = response.parsed_body.fetch("pickup_store")
      expect(saved).to include("closed_dates" => [ "2026-12-25", "2027-01-01" ], "visit_window_capacity" => 6)
      log = AuditLog.where(action: "pickup_store.created").last
      expect(log.target_id).to eq(saved["id"].to_s)

      [ { closed_dates: [ "garbage" ] }, { closed_dates: [ "2027-02-30" ] }, { visit_window_capacity: 0 },
        { visit_window_capacity: 1001 }, { visit_window_capacity: 2.5 } ].each do |bad|
        patch "/api/v1/admin/pickup_stores/#{saved['id']}", params: { pickup_store: bad }.to_json, headers: h(marketer)
        expect(response).to have_http_status(:unprocessable_content), "accepted #{bad.inspect}"
      end

      # Not a list of dates: a clear 422 naming the field, never a 500 or a silent drop.
      [ "2027-01-01", { "day" => "2027-01-01" }, [ [ "2027-01-01" ] ], [ { "date" => "2027-01-01" } ],
        "", {}, false, nil ].each do |bad|
        patch "/api/v1/admin/pickup_stores/#{saved['id']}", params: { pickup_store: { closed_dates: bad } }.to_json, headers: h(marketer)
        expect(response).to have_http_status(:unprocessable_content), "accepted #{bad.inspect}"
        expect(response.parsed_body["details"]).to include("closed_dates")
      end
      post "/api/v1/admin/pickup_stores", params: store_payload(slug: "spec-bad-closed", closed_dates: "2027-01-01").to_json,
                                          headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(PickupStore.find(saved["id"]).closed_dates).to eq(%w[2026-12-25 2027-01-01].map { |d| Date.iso8601(d) })

      patch "/api/v1/admin/pickup_stores/#{saved['id']}", params: { pickup_store: { closed_dates: [], visit_window_capacity: nil } }.to_json,
                                                          headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickup_store"]).to include("closed_dates" => [], "visit_window_capacity" => nil)
      updated = AuditLog.where(action: "pickup_store.updated").last
      expect(updated.metadata_json["updated_fields"]).to contain_exactly("closed_dates", "visit_window_capacity")
      expect(AuditLogPresenter.present([ updated ]).first[:summary]).to include("closed dates", "visits per pickup time")
    end

    it "creates, updates and (when unused) deletes a pickup store" do
      post "/api/v1/admin/pickup_stores", params: store_payload.to_json, headers: h(marketer)
      expect(response).to have_http_status(:created), response.body
      id = response.parsed_body.dig("pickup_store", "id")
      expect(response.parsed_body["pickup_store"]["pickup_weekdays"]).to eq([ 1, 3, 5 ])

      patch "/api/v1/admin/pickup_stores/#{id}", params: { pickup_store: { pickup_weekdays: [ 0, 6 ] } }.to_json, headers: h(marketer)
      expect(response.parsed_body["pickup_store"]["pickup_weekdays"]).to eq([ 0, 6 ])
      patch "/api/v1/admin/pickup_stores/#{id}", params: { pickup_store: { pickup_weekdays: [ 9 ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)

      delete "/api/v1/admin/pickup_stores/#{id}", headers: h(marketer)
      expect(response).to have_http_status(:ok)

      patch "/api/v1/admin/pickup_stores/#{store.id}", params: { pickup_store: { pickup_weekdays: [ [ 1 ] ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]).to have_key("pickup_weekdays")
      patch "/api/v1/admin/pickup_stores/#{store.id}", params: { pickup_store: { pickup_weekdays: [ "garbage" ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      patch "/api/v1/admin/pickup_stores/#{store.id}", params: { pickup_store: { pickup_weekdays: [ "1.5" ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(store.reload.pickup_weekdays).to eq((0..6).to_a)
      patch "/api/v1/admin/pickup_stores/#{store.id}", params: { pickup_store: { pickup_weekdays: %w[1 3] } }.to_json, headers: h(marketer)
      expect(response.parsed_body["pickup_store"]["pickup_weekdays"]).to eq([ 1, 3 ])
      store.reload.update!(pickup_weekdays: (0..6).to_a)

      pending_redemption!
      delete "/api/v1/admin/pickup_stores/#{store.id}", headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("pickup_store_in_use")
    end
  end

  describe "store removal" do
    it "answers 422 in use (never 500) when a booking lands between the check and the delete" do
      allow_any_instance_of(PickupStore).to receive(:destroy!).and_raise(ActiveRecord::RecordNotDestroyed.new("in use", store))
      delete "/api/v1/admin/pickup_stores/#{store.id}", headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("pickup_store_in_use")
      expect(PickupStore.exists?(store.id)).to be(true)
    end
  end

  describe "item photos" do
    let!(:photo) do
      MediaAsset.create!(object_key: "rewards/spec-hat.jpg", public_url: "https://media.shimizu-technology.com/rewards/spec-hat.jpg",
                         alt_text: "Synthetic hat", license_status: "licensed", usage_scope: "current_guam")
    end

    before do
      item.update!(media: photo, image_path: "merch/spec-hat.webp")
      allow(PlatformMode).to receive(:current).and_return("production")
    end

    it "publishes stored photo sizes only while the item photo is cleared" do
      stub_env("MEDIA_CDN_BASE_URL" => "https://media.shimizu-technology.com")
      photo.update!(width: 2400, height: 1600,
                    variants: %w[thumb medium large].index_with { |name| "media/2026/spec-#{name}.webp" })
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == item.slug }
      expect(row.dig("image", "sizes")).to eq([
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-thumb.webp", "width" => 480, "height" => 320 },
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-medium.webp", "width" => 1200, "height" => 800 },
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-large.webp", "width" => 2400, "height" => 1600 }
      ])

      photo.update_columns(license_status: "needs_rights")
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == item.slug }
      expect(row.dig("image", "sizes")).to be_nil
    end

    it "stops publishing a photo (URL and path) once it is no longer cleared for production" do
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == item.slug }
      expect(row["image"]).to include("url" => photo.public_url, "path" => "merch/spec-hat.webp")

      photo.update_columns(license_status: "needs_rights")
      get "/api/v1/public/rewards_catalog"
      row = response.parsed_body["items"].find { |i| i["id"] == item.slug }
      expect(row["image"]).to include("url" => nil, "path" => nil)
    end

    it "refuses downgrading or flagging a photo a Rewards item uses" do
      expect(photo.update(license_status: "needs_rights")).to be(false)
      expect(photo.errors[:license_status].join).to include("Rewards item: Spec Admin Hat (photo) uses this photo")
      expect(photo.reload.update(shows_minors: true)).to be(false)
      expect(photo.errors[:shows_minors].join).to include("Rewards item: Spec Admin Hat (photo) uses this photo")
    end
  end

  describe "redemption oversight" do
    it "lists redemptions with a masked member reference only, and a staff cancel refunds once (409 after)" do
      member = create_active_member!(demo_phone(32))
      member.update!(email: "member@example.test")
      redemption = pending_redemption!(member: member)

      get "/api/v1/admin/reward_redemptions", headers: h(marketer)
      expect(response).to have_http_status(:ok)
      row = response.parsed_body["reward_redemptions"].find { |r| r["id"] == redemption.id }
      expect(row["member_reference"]).to include("•")
      expect(row["member_reference"]).not_to eq(member.public_reference)
      expect(response.body).not_to include("member@example.test", member.phone_e164, member.public_reference)

      post "/api/v1/admin/reward_redemptions/#{redemption.id}/cancel", headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("reward_redemption", "status")).to eq("cancelled")
      expect(redemption.reload).to have_attributes(cancel_source: "staff", cancelled_by_staff_user_id: marketer.id)
      expect(item.reload.stock_qty).to eq(4)
      expect(balance_of(member)).to eq(100)

      post "/api/v1/admin/reward_redemptions/#{redemption.id}/cancel", headers: h(owner)
      expect(response).to have_http_status(:conflict)
      expect(item.reload.stock_qty).to eq(4)
      expect(RewardLedgerEntry.where(reward_redemption_id: redemption.id, entry_kind: "redemption_refund").count).to eq(1)
      expect(AuditLog.where(action: "reward_redemption.cancelled", target_id: redemption.id.to_s).count).to eq(1)
    end
  end

  describe "role matrix" do
    it "lets Owner and Current Guam marketing manage the catalog, stores and redemptions" do
      [ owner, marketer ].each_with_index do |user, i|
        post "/api/v1/admin/reward_items", params: item_payload(slug: "spec-role-#{i}").to_json, headers: h(user)
        expect(response).to have_http_status(:created), "#{user.primary_role}: #{response.body}"
        post "/api/v1/admin/pickup_stores", params: store_payload(slug: "spec-role-store-#{i}").to_json, headers: h(user)
        expect(response).to have_http_status(:created)
        get "/api/v1/admin/reward_redemptions", headers: h(user)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["can_manage"]).to be(true)
      end
    end

    it "shows view-only staff the lists without manage, and 403s their writes" do
      viewers = [
        staff_with_roles!("read-only"),
        staff_with_roles!(custom_role!("Shop viewer", "current.rewards_catalog" => "view", "current.redemptions" => "view"))
      ]
      redemption = pending_redemption!
      viewers.each do |user|
        get "/api/v1/admin/reward_items", headers: h(user)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["can_manage"]).to be(false)
        get "/api/v1/admin/pickup_stores", headers: h(user)
        expect(response.parsed_body["can_manage"]).to be(false)
        get "/api/v1/admin/reward_redemptions", headers: h(user)
        expect(response.parsed_body["can_manage"]).to be(false)

        post "/api/v1/admin/reward_items", params: item_payload.to_json, headers: h(user)
        expect(response).to have_http_status(:forbidden)
        patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { stock_qty: 0 } }.to_json, headers: h(user)
        expect(response).to have_http_status(:forbidden)
        delete "/api/v1/admin/reward_items/#{item.id}", headers: h(user)
        expect(response).to have_http_status(:forbidden)
        post "/api/v1/admin/pickup_stores", params: store_payload.to_json, headers: h(user)
        expect(response).to have_http_status(:forbidden)
        patch "/api/v1/admin/pickup_stores/#{store.id}", params: { pickup_store: { name: "x" } }.to_json, headers: h(user)
        expect(response).to have_http_status(:forbidden)
        post "/api/v1/admin/reward_redemptions/#{redemption.id}/cancel", headers: h(user)
        expect(response).to have_http_status(:forbidden)
      end
      expect(item.reload.stock_qty).to eq(3)
      expect(redemption.reload.status).to eq("pending_pickup")
    end

    # The ticket's hr_manager, branch_manager and rewards_ops map to today's built-in HR, Island
    # manager and Pickup staff roles; none of them, nor any other role without the key, reaches
    # these endpoints.
    it "403s every role without the shop permissions, scoped or not, and changes nothing" do
      redemption = pending_redemption!
      users = [
        staff_with_roles!("hr"),
        staff_with_roles!([ "hr", { branch: guam } ]),
        staff_with_roles!([ "island-manager", { branch: guam } ]),
        staff_with_roles!("island-manager"),
        staff_with_roles!([ "pickup-staff", { store: store } ]),
        staff_with_roles!("pickup-staff"),
        staff_with_roles!("inquiries-desk"),
        staff_with_roles!("ambros-site-editor"),
        staff_with_roles!(custom_role!("Promos only", "current.promotions" => "manage", "current.qr_batches" => "manage")),
        staff_with_roles!(custom_role!("Events only", "current.events" => "manage", "ambros.brands" => "manage"))
      ]
      users.each do |user|
        label = user.primary_role
        [
          [ :get, "/api/v1/admin/reward_items", nil ],
          [ :post, "/api/v1/admin/reward_items", item_payload(slug: "spec-denied") ],
          [ :patch, "/api/v1/admin/reward_items/#{item.id}", { reward_item: { stock_qty: 0 } } ],
          [ :delete, "/api/v1/admin/reward_items/#{item.id}", nil ],
          [ :get, "/api/v1/admin/pickup_stores", nil ],
          [ :post, "/api/v1/admin/pickup_stores", store_payload(slug: "spec-denied-store") ],
          [ :patch, "/api/v1/admin/pickup_stores/#{store.id}", { pickup_store: { name: "x" } } ],
          [ :delete, "/api/v1/admin/pickup_stores/#{store.id}", nil ],
          [ :get, "/api/v1/admin/reward_redemptions", nil ],
          [ :post, "/api/v1/admin/reward_redemptions/#{redemption.id}/cancel", nil ]
        ].each do |method, path, params|
          send(method, path, params: params&.to_json, headers: h(user))
          expect(response).to have_http_status(:forbidden), "#{label} #{method} #{path} got #{response.status}"
          expect(response.parsed_body["code"]).to eq("insufficient_permission")
        end
      end
      expect(RewardItem.where(slug: "spec-denied")).to be_empty
      expect(PickupStore.where(slug: "spec-denied-store")).to be_empty
      expect(item.reload.stock_qty).to eq(3)
      expect(store.reload.name).to eq("Spec Admin Store")
      expect(redemption.reload.status).to eq("pending_pickup")
    end

    it "shows the rewards_shop section only to staff holding a shop permission" do
      expect(ability_for(owner).permitted_sections).to include("rewards_shop")
      expect(ability_for(marketer).permitted_sections).to include("rewards_shop")
      expect(ability_for(staff_with_roles!("read-only")).permitted_sections).to include("rewards_shop")
      expect(ability_for(staff_with_roles!([ "pickup-staff", { store: store } ])).permitted_sections).not_to include("rewards_shop")
      expect(ability_for(staff_with_roles!("hr")).permitted_sections).not_to include("rewards_shop")
    end

    it "refuses unauthenticated requests and consumer tokens (401)" do
      get "/api/v1/admin/reward_items"
      expect(response).to have_http_status(:unauthorized)
      consumer = create_active_member!(demo_phone(33))
      get "/api/v1/admin/reward_redemptions", headers: bearer(member_access_token(consumer))
      expect(response).to have_http_status(:unauthorized)
    end
  end
end
