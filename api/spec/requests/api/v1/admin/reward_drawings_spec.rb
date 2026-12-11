require "rails_helper"

# Slice D1: the Drawings tab's API (current.redemptions) and what a member sees of a drawing.
# Permissions are checked on the server, every change is in the activity log, members show as a
# masked reference only, and a member only ever sees their own win.
RSpec.describe "Admin prize drawings and member wins", type: :request do
  let!(:store) { shop_store!(slug: "spec-draw-req-store") }
  let!(:drawing) { shop_item!(slug: "spec-draw-req-cooler", kind: "raffle", points: 25, stock: 1, draw_at: 1.day.from_now) }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:viewer) { staff_with_roles!("read-only") }
  let!(:hr) { staff_with_roles!("hr") }
  let!(:alice) { create_active_member!(demo_phone(301)).tap { |m| grant_points!(m, 200) } }
  let!(:bob) { create_active_member!(demo_phone(302)).tap { |m| grant_points!(m, 200) } }

  before do
    configure_test_clerk_jwks!
    RewardRedemptionCreator.call(account: alice, item_ref: drawing.slug, entries: 3)
    RewardRedemptionCreator.call(account: bob, item_ref: drawing.slug, entries: 1)
    drawing.update_columns(draw_at: 1.minute.ago)
  end

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")
  def member_h(account) = json_headers(bearer(member_access_token(account)))

  def draw!(as: owner, count: 1, key: "req-draw-#{SecureRandom.hex(4)}")
    post "/api/v1/admin/reward_drawings/#{drawing.id}/draw", params: { count: count, request_key: key }.to_json, headers: h(as)
  end

  describe "GET /api/v1/admin/reward_drawings" do
    it "lists each drawing with its entries, in plain fields, for anyone who can view redemptions" do
      get "/api/v1/admin/reward_drawings", headers: h(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      row = response.parsed_body["drawings"].find { |d| d["id"] == drawing.id }
      expect(row).to include("entries_total" => 4, "members_count" => 2, "eligible_members_count" => 2,
                             "draw_due" => true, "drawn" => false, "winners" => [])
      expect(response.parsed_body["can_manage"]).to be(false)
    end

    it "pages past the first #{Api::V1::Admin::RewardDrawingsController::LIMIT} drawings" do
      stub_const("Api::V1::Admin::RewardDrawingsController::LIMIT", 1)
      shop_item!(slug: "spec-draw-req-older", kind: "raffle", points: 5, stock: 1, draw_at: 1.year.ago)
      get "/api/v1/admin/reward_drawings", headers: h(viewer)
      expect(response.parsed_body["drawings"].size).to eq(1)
      expect(response.parsed_body["next_page"]).to eq(2)
      get "/api/v1/admin/reward_drawings?page=2", headers: h(viewer)
      expect(response.parsed_body["drawings"].size).to eq(1)
      expect(response.parsed_body["drawings"].first["id"]).not_to eq(drawing.id)
    end

    it "is refused without the permission" do
      get "/api/v1/admin/reward_drawings", headers: h(hr)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "draw, redraw and call off" do
    it "are refused for view-only staff and change nothing" do
      draw!(as: viewer)
      expect(response).to have_http_status(:forbidden)
      post "/api/v1/admin/reward_drawings/#{drawing.id}/call_off", headers: h(viewer)
      expect(response).to have_http_status(:forbidden)
      expect(RewardDrawingWinner.count).to eq(0)
      expect(drawing.reload.drawing_called_off_at).to be_nil
    end

    it "draws a winner shown by masked member code only, and logs it" do
      draw!(count: 2)
      expect(response).to have_http_status(:ok)
      winners = response.parsed_body.dig("drawing", "winners")
      expect(winners.size).to eq(2)
      expect(winners.map { |w| w["member_reference"] }).to all(match(/\ACGR-•+[A-Z0-9]{3}\z/))
      expect(response.body).not_to include(alice.public_reference, bob.public_reference, "+1671")
      expect(winners.first).to include("status" => "won", "prize_pickup" => nil, "email" => "none", "claim_open" => true)
      expect(AuditLog.where(action: "reward_drawing.drawn", actor_staff_user_id: owner.id).count).to eq(1)
    end

    it "redraws with a reason and refuses an unknown reason" do
      draw!
      winner = RewardDrawingWinner.sole
      post "/api/v1/admin/reward_drawing_winners/#{winner.id}/redraw", params: { reason: "because" }.to_json, headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      post "/api/v1/admin/reward_drawing_winners/#{winner.id}/redraw", params: { reason: "not_eligible" }.to_json, headers: h(owner)
      expect(response.parsed_body["code"]).to eq("redraw_note_required")
      post "/api/v1/admin/reward_drawing_winners/#{winner.id}/redraw", params: { reason: "not_eligible", note: "Paused for a spec" }.to_json, headers: h(owner)
      expect(response).to have_http_status(:ok)
      statuses = response.parsed_body.dig("drawing", "winners").map { |w| w["status"] }
      expect(statuses).to contain_exactly("redrawn", "won")
      expect(AuditLog.where(action: "reward_drawing.redrawn", target_id: drawing.id).count).to eq(1)
    end

    it "refunds the first batch in the request, queues the rest, and shows what is left" do
      stub_const("RewardDrawingCallOff::REQUEST_BATCH", 1)
      allow(RewardDrawingCallOffJob).to receive(:perform_later)
      post "/api/v1/admin/reward_drawings/#{drawing.id}/call_off", headers: h(owner)
      body = response.parsed_body
      expect(body).to include("refunded_entries" => 3, "remaining_entries" => 1, "finishing_in_background" => true)
      expect(body["drawing"]).to include("refunded_entries_count" => 3, "entries_left_to_refund" => 1)
      expect(RewardDrawingCallOffJob).to have_received(:perform_later).with(drawing.id, owner.id)
    end

    it "calls a drawing off and refunds every entry, and a second call is harmless" do
      2.times do
        post "/api/v1/admin/reward_drawings/#{drawing.id}/call_off", headers: h(owner)
        expect(response).to have_http_status(:ok)
      end
      expect(RewardRedemption.where(reward_item_id: drawing.id).pluck(:status)).to all(eq("cancelled"))
      expect(balance_of(alice)).to eq(200)
      expect(response.parsed_body.dig("drawing", "called_off_at")).to be_present
    end
  end

  describe "what members see" do
    it "shows a member only their own win, and books the prize pickup for free" do
      draw!
      winner = RewardDrawingWinner.sole
      won = ConsumerAccount.find(winner.consumer_account_id)
      lost = ([ alice, bob ] - [ won ]).first

      get "/api/v1/rewards/redemptions", headers: member_h(won)
      wins = response.parsed_body["wins"]
      expect(wins.size).to eq(1)
      expect(wins.first).to include("id" => winner.id, "status" => "choose_pickup", "item_title" => drawing.title)
      expect(wins.first.keys).to match_array(%w[id item_title status drawn_at claim_by pickup_code])
      get "/api/v1/rewards/me", headers: member_h(won)
      expect(response.parsed_body.dig("consumer", "won_at")).to be_present

      get "/api/v1/rewards/redemptions", headers: member_h(lost)
      expect(response.parsed_body["wins"]).to eq([])
      get "/api/v1/rewards/me", headers: member_h(lost)
      expect(response.parsed_body.dig("consumer", "won_at")).to be_nil

      booking = { pickup_store_id: store.slug, pickup_date: next_pickup_date(store).iso8601, pickup_window: "am" }
      post "/api/v1/rewards/wins/#{winner.id}/pickup", params: booking.to_json, headers: member_h(lost)
      expect(response).to have_http_status(:not_found)

      balance = balance_of(won)
      post "/api/v1/rewards/wins/#{winner.id}/pickup", params: booking.to_json, headers: member_h(won)
      expect(response).to have_http_status(:created)
      expect(response.parsed_body["redemption"]).to include("prize" => true, "points_spent" => 0, "status" => "pending_pickup")
      expect(balance_of(won)).to eq(balance)

      get "/api/v1/rewards/redemptions", headers: member_h(won)
      expect(response.parsed_body["wins"].first).to include("status" => "booked")
    end
  end
end
