require "rails_helper"

# Slice R1a: the Rewards item editor's server rules. The description is plain text (HTML is
# refused in plain words), quick restock moves stock by a relative +N / −N under the redemption
# lock and is audited, validation messages read in plain words, production asks for the LC-25
# prize check before an item shows, and the list says whether the shop shows each item.
RSpec.describe "Admin Rewards item editor", type: :request do
  let!(:item) { shop_item!(slug: "spec-editor-hat", points: 30, stock: 4) }
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }

  before { configure_test_clerk_jwks! }

  def h(user = marketer) = staff_headers(user).merge("Content-Type" => "application/json")

  def create_item(overrides = {})
    payload = { slug: "spec-editor-tee", title: "Spec Editor Tee", short_name: "editor tee", kind: "merch",
                category: "shirts", points_cost: 120, stock_qty: 10, active: true }.merge(overrides)
    post "/api/v1/admin/reward_items", params: { reward_item: payload }.to_json, headers: h
  end

  def restock(change, target = item, user = marketer)
    post "/api/v1/admin/reward_items/#{target.id}/restock", params: { reason: "shipment_received", change: change }.to_json, headers: h(user)
  end

  def activity_sentence(action)
    AuditLogPresenter.present([ AuditLog.where(action: action).order(:id).last ]).first[:summary]
  end

  describe "description" do
    it "refuses HTML in plain words, on create and on update, and saves nothing" do
      create_item(description: "Soft cap.<script>alert(1)</script>")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Description can only be plain words. Take out anything between < and >.")
      expect(response.parsed_body["details"]["description"]).to be_present
      expect(RewardItem.where(slug: "spec-editor-tee")).to be_empty

      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { description: "<b>Bold</b> cap" } }.to_json, headers: h
      expect(response).to have_http_status(:unprocessable_content)
      expect(item.reload.description).to be_nil

      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { description: "<!-- note --> cap" } }.to_json, headers: h
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "accepts plain text with < and > in prose, and caps it at one or two sentences" do
      create_item(description: "Cooler than 3 < 4 > 2. Pick yours up this week.")
      expect(response).to have_http_status(:created), response.body
      expect(response.parsed_body["reward_item"]["description"]).to eq("Cooler than 3 < 4 > 2. Pick yours up this week.")

      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { description: "a" * 301 } }.to_json, headers: h
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("300 characters at most")

      # Far too long still says one thing, not two contradicting limits.
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { description: "a" * 1200 } }.to_json, headers: h
      expect(response.parsed_body["details"]["description"]).to eq([ "is too long (300 characters at most: one or two sentences)" ])
    end

    it "never blocks an unrelated edit on a description saved before these rules" do
      item.update_columns(description: "<i>Old</i> text from before")
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { points_cost: 35 } }.to_json, headers: h
      expect(response).to have_http_status(:ok), response.body
      expect(item.reload.points_cost).to eq(35)
    end
  end

  describe "validation messages" do
    it "names the fields the way the screen does" do
      create_item(points_cost: 0, stock_qty: -1, short_name: "")
      expect(response).to have_http_status(:unprocessable_content)
      message = response.parsed_body["message"]
      expect(message).to include("Points must be greater than or equal to 1")
      expect(message).to include("Stock must be greater than or equal to 0")
      expect(message).to include("Short name can't be blank")
      expect(message).not_to match(/points cost|stock qty|_/i)
    end

    it "calls a drawing a prize drawing, never a raffle" do
      create_item(kind: "raffle", category: "shirts", sizes: %w[S])
      message = response.parsed_body["message"]
      expect(message).to include("Prize drawings")
      expect(message).to include("prize drawing")
      expect(message.downcase).not_to include("raffle")

      get "/api/v1/admin/reward_items", headers: h
      labels = response.parsed_body["categories"].map { |c| c["label"] }
      expect(labels).to include("Prize drawings")
      expect(labels.join.downcase).not_to include("raffle")
    end
  end

  describe "the LC-25 prize check" do
    it "is asked of staff saves in production only, and redemptions never need it" do
      allow(PlatformMode).to receive(:current).and_return("production")
      create_item
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to start_with("The prize check must be ticked")

      create_item(active: false)
      expect(response).to have_http_status(:created), response.body
      hidden = RewardItem.find_by!(slug: "spec-editor-tee")
      patch "/api/v1/admin/reward_items/#{hidden.id}", params: { reward_item: { active: true } }.to_json, headers: h
      expect(response).to have_http_status(:unprocessable_content)
      patch "/api/v1/admin/reward_items/#{hidden.id}", params: { reward_item: { active: true, prize_content_attested: true } }.to_json, headers: h
      expect(response).to have_http_status(:ok), response.body
      expect(response.parsed_body["reward_item"]).to include("active" => true, "prize_content_attested" => true)
      expect(activity_sentence("reward_item.updated")).to include("prize check")

      # An older shown item without the check still redeems and restocks: only staff edits ask.
      expect(item.reload.prize_content_attested).to be(false)
      restock(2)
      expect(response).to have_http_status(:ok), response.body
    end

    it "isn't asked in preview" do
      create_item
      expect(response).to have_http_status(:created), response.body
    end
  end

  describe "quick restock" do
    it "adds and takes away relative to the stock it finds, and words each in the activity log" do
      restock(5)
      expect(response).to have_http_status(:ok), response.body
      expect(response.parsed_body).to include("change" => 5, "stock_before" => 4)
      expect(response.parsed_body["reward_item"]["stock_qty"]).to eq(9)
      expect(activity_sentence("reward_item.restocked")).to eq(
        "#{marketer.full_name} added 5 to the stock of the Rewards shop item “Spec Editor Hat” (now 9). Reason: Shipment received"
      )

      # Someone redeems one meanwhile: −3 applies to the 8 left, never to the 9 the screen showed.
      item.update_columns(stock_qty: 8)
      restock("-3")
      expect(response).to have_http_status(:ok)
      expect(item.reload.stock_qty).to eq(5)
      expect(item.updated_by_staff_user_id).to eq(marketer.id)
      expect(activity_sentence("reward_item.restocked")).to eq(
        "#{marketer.full_name} took 3 off the stock of the Rewards shop item “Spec Editor Hat” (now 5). Reason: Shipment received"
      )
    end

    it "applies a repeated request key once and answers with the first result" do
      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "intent-key-001" }.to_json, headers: h
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("change" => 5, "stock_before" => 4, "replayed" => false)

      # A lost answer and a retry, or a double tap: same key, nothing changes again.
      expect do
        post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "intent-key-001" }.to_json, headers: h
      end.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("change" => 5, "stock_before" => 4, "replayed" => true)
      expect(response.parsed_body["reward_item"]["stock_qty"]).to eq(9)
      expect(item.reload.stock_qty).to eq(9)

      # The same key for a different change, or from someone else, is refused and changes nothing.
      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 3, request_key: "intent-key-001" }.to_json, headers: h
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("request_key_reused")
      other = staff_with_roles!("current-guam-marketing")
      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "intent-key-001" }.to_json, headers: h(other)
      expect(response).to have_http_status(:conflict)
      expect(item.reload.stock_qty).to eq(9)

      # A new key is a new restock.
      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "intent-key-002" }.to_json, headers: h
      expect(item.reload.stock_qty).to eq(14)

      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "bad key!" }.to_json, headers: h
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invalid_request_key")
    end

    it "keeps request keys unique per item in the database, and looks them up through that index" do
      record = ->(target) { AuditLog.record!(actor: marketer, action: "reward_item.restocked", target_type: "RewardItem", target_id: target, metadata: { change: 1, request_key: "db-key-0001" }) }
      record.call(item.id)
      expect { record.call(item.id) }.to raise_error(ActiveRecord::RecordNotUnique)
      other = shop_item!(slug: "spec-editor-other")
      expect { record.call(other.id) }.not_to raise_error

      plan = ActiveRecord::Base.transaction do
        ActiveRecord::Base.connection.execute("SET LOCAL enable_seqscan = off")
        RewardItem.send(:prior_restock_relation, item.id, "db-key-0001").explain.inspect
      end
      expect(plan).to include("index_audit_logs_on_restock_request_key")
    end

    it "treats a key that loses the unique-index race as a replay, never a 500" do
      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "race-key-0001" }.to_json, headers: h
      calls = 0
      allow(RewardItem).to receive(:change_stock!).and_wrap_original do |original, *args, **kwargs, &block|
        calls += 1
        raise ActiveRecord::RecordNotUnique, "duplicate key" if calls == 1

        original.call(*args, **kwargs, &block)
      end
      post "/api/v1/admin/reward_items/#{item.id}/restock", params: { reason: "shipment_received", change: 5, request_key: "race-key-0001" }.to_json, headers: h
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["replayed"]).to be(true)
      expect(item.reload.stock_qty).to eq(9)
    end

    it "answers 404, never 500, when the item is deleted between finding and locking it" do
      allow(RewardItem).to receive(:change_stock!).and_raise(ActiveRecord::RecordNotFound)
      restock(1)
      expect(response).to have_http_status(:not_found)
      expect(response.parsed_body["code"]).to eq("reward_item_not_found")
    end

    it "refuses going below zero (what's left after booked pickups) and changes nothing" do
      store = shop_store!(slug: "spec-editor-store")
      member = create_active_member!(demo_phone(41))
      grant_points!(member, 100)
      RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                   pickup_date: next_pickup_date(store).iso8601, pickup_window: "am")
      expect(item.reload.stock_qty).to eq(3)

      expect { restock(-4) }.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["stock_qty"]).to eq([ "3" ])
      expect(response.parsed_body).to include("code" => "stock_below_zero", "stock_qty" => 3,
                                              "message" => "There are only 3 in stock, so you can take away at most 3.")
      expect(item.reload.stock_qty).to eq(3)

      restock(-3)
      expect(response).to have_http_status(:ok)
      expect(item.reload.stock_qty).to eq(0)
      expect(RewardRedemption.where(reward_item: item, status: "pending_pickup").count).to eq(1)
    end

    it "refuses zero, non-numbers, huge changes and going over the ceiling" do
      [ 0, "abc", "1.5", 10_001, nil ].each do |change|
        restock(change)
        expect(response).to have_http_status(:unprocessable_content), "change #{change.inspect}"
        expect(response.parsed_body["code"]).to eq("invalid_change")
        expect(response.parsed_body["message"]).to eq("Enter how many to add (like 5) or take away (like -3).")
      end
      item.update_columns(stock_qty: RewardItem::MAX_STAFF_STOCK - 1)
      restock(2)
      expect(response.parsed_body["code"]).to eq("stock_too_high")
      expect(item.reload.stock_qty).to eq(RewardItem::MAX_STAFF_STOCK - 1)
    end

    it "403s view-only staff and 404s a missing item" do
      viewer = staff_with_roles!("read-only")
      restock(5, item, viewer)
      expect(response).to have_http_status(:forbidden)
      expect(item.reload.stock_qty).to eq(4)

      post "/api/v1/admin/reward_items/0/restock", params: { reason: "shipment_received", change: 1 }.to_json, headers: h
      expect(response).to have_http_status(:not_found)
    end
  end

  describe "the list" do
    it "says whether the shop shows each item, with the overview's low-stock number" do
      hidden = shop_item!(slug: "spec-editor-hidden", active: false)
      sample = shop_item!(slug: "spec-editor-sample", is_sample: true)

      get "/api/v1/admin/reward_items", headers: h
      body = response.parsed_body
      expect(body["low_stock_at"]).to eq(Api::V1::Admin::OverviewController::LOW_STOCK_AT)
      expect(body["description_max"]).to eq(300)
      expect(body["prize_attestation_text"]).to include("not an alcoholic beverage")
      expect(body["prize_check_required"]).to be(false)
      rows = body["reward_items"].index_by { |r| r["slug"] }
      expect(rows[item.slug]["publicly_visible"]).to be(true)
      expect(rows[hidden.slug]["publicly_visible"]).to be(false)
      expect(rows[sample.slug]["publicly_visible"]).to be(true)
      expect(rows[item.slug]["image"]).to include("framed" => false)

      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/admin/reward_items", headers: h
      expect(response.parsed_body["prize_check_required"]).to be(true)
      rows = response.parsed_body["reward_items"].index_by { |r| r["slug"] }
      expect(rows[sample.slug]["publicly_visible"]).to be(false)
    end

    it "saves the framed photo choice and the extra categories" do
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { image_framed: true, also_in: %w[holiday outdoor] } }.to_json, headers: h
      expect(response).to have_http_status(:ok), response.body
      expect(response.parsed_body["reward_item"]).to include("image_framed" => true, "also_in" => %w[holiday outdoor])
    end
  end
end
