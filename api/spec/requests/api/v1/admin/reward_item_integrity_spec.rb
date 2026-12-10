require "rails_helper"

# Slice R6: Rewards integrity rules on the admin item API.
#   * The type (merch or prize drawing) is chosen when the item is made and never changes.
#   * An absolute stock save must say which version it was read from (expected_updated_at).
#   * A drawing needs a draw date (staff saves), and production never opens one without it.
#   * A restock says why (a fixed list, plus a note for "Other"), kept in the activity log.
#   * The item's brand comes with whether it's still active, so the editor can keep it as a choice.
RSpec.describe "Admin Rewards item integrity", type: :request do
  let!(:hat) { shop_item!(slug: "spec-integrity-hat", points: 30, stock: 4) }
  let!(:drawing) { shop_item!(slug: "spec-integrity-drawing", kind: "raffle", points: 20, stock: 1, draw_at: 10.days.from_now) }
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }

  before { configure_test_clerk_jwks! }

  def h = staff_headers(marketer).merge("Content-Type" => "application/json")
  def version(item) = item.reload.updated_at.utc.iso8601(6)

  def patch_item(item, attrs)
    patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: attrs }.to_json, headers: h
  end

  def restock(item, body)
    post "/api/v1/admin/reward_items/#{item.id}/restock", params: body.to_json, headers: h
  end

  def last_restock_sentence
    AuditLogPresenter.present([ AuditLog.where(action: "reward_item.restocked").order(:id).last ]).first[:summary]
  end

  describe "the type" do
    it "refuses a change on update in plain words and saves nothing, either way round" do
      patch_item(hat, kind: "raffle", category: "raffle", title: "Renamed")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include(
        "code" => "kind_locked",
        "message" => "Type can't change once the item is made. Make a new item of the other type instead."
      )
      expect(hat.reload).to have_attributes(kind: "merch", category: "hats", title: "Spec Integrity Hat")

      patch_item(drawing, kind: "merch", category: "hats")
      expect(response.parsed_body["code"]).to eq("kind_locked")
      expect(drawing.reload.kind).to eq("raffle")
    end

    it "accepts the same type sent back with an edit (the editor sends the whole form)" do
      patch_item(hat, kind: "merch", title: "Renamed hat")
      expect(response).to have_http_status(:ok), response.body
      expect(hat.reload.title).to eq("Renamed hat")
    end

    it "is fixed in the model too, whoever saves" do
      hat.kind = "raffle"
      hat.category = "raffle"
      expect(hat).not_to be_valid
      expect(hat.errors.full_messages).to include("Type can't change once the item is made. Make a new item of the other type instead.")
    end
  end

  describe "an absolute stock save" do
    it "needs expected_updated_at whenever the stock changes (422), and says so in plain words" do
      expect { patch_item(hat, stock_qty: 9) }.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "expected_updated_at_required")
      expect(response.parsed_body["message"]).to start_with("Reload the item and try again")
      expect(hat.reload.stock_qty).to eq(4)

      patch_item(hat, stock_qty: 9, expected_updated_at: version(hat))
      expect(response).to have_http_status(:ok), response.body
      expect(hat.reload.stock_qty).to eq(9)
    end

    it "doesn't need it when the stock is sent unchanged or left out" do
      patch_item(hat, stock_qty: 4, title: "Same stock")
      expect(response).to have_http_status(:ok), response.body
      patch_item(hat, points_cost: 35)
      expect(response).to have_http_status(:ok), response.body
      expect(hat.reload).to have_attributes(stock_qty: 4, points_cost: 35)
    end

    it "is refused with 409 when a booking landed after the form opened" do
      opened = version(hat)
      store = shop_store!(slug: "spec-integrity-store")
      member = create_active_member!(demo_phone(52))
      grant_points!(member, 100)
      RewardRedemptionCreator.call(account: member, item_ref: hat.slug, pickup_store_ref: store.slug,
                                   pickup_date: next_pickup_date(store).iso8601, pickup_window: "am")
      expect(hat.reload.stock_qty).to eq(3)

      patch_item(hat, stock_qty: 10, expected_updated_at: opened)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("stale_item")
      expect(response.parsed_body.dig("reward_item", "stock_qty")).to eq(3)
      expect(hat.reload.stock_qty).to eq(3)
    end
  end

  describe "a drawing's draw date" do
    let(:payload) do
      { slug: "spec-integrity-new-drawing", title: "Spec Drawing", short_name: "drawing", kind: "raffle",
        category: "raffle", points_cost: 20, stock_qty: 1, active: true }
    end

    it "is needed to make a drawing" do
      post "/api/v1/admin/reward_items", params: { reward_item: payload }.to_json, headers: h
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Draw date is needed for a prize drawing: pick the day the winners are drawn")
      expect(RewardItem.where(slug: payload[:slug])).to be_empty

      post "/api/v1/admin/reward_items", params: { reward_item: payload.merge(draw_at: 7.days.from_now.iso8601) }.to_json, headers: h
      expect(response).to have_http_status(:created), response.body
    end

    it "can't be cleared from a drawing" do
      patch_item(drawing, draw_at: nil)
      expect(response).to have_http_status(:unprocessable_content)
      expect(drawing.reload.draw_at).to be_present
    end

    context "on a drawing saved before the rule, with no date" do
      before { drawing.update_columns(draw_at: nil) }

      it "keeps preview's demo entries working and asks for the date only on a staff edit" do
        member = create_active_member!(demo_phone(53))
        grant_points!(member, 100)
        result = RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 1)
        expect(result.redemption.status).to eq("entered")

        patch_item(drawing, title: "Renamed drawing")
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body.dig("details", "draw_at")).to be_present

        patch_item(drawing, title: "Renamed drawing", draw_at: 5.days.from_now.iso8601)
        expect(response).to have_http_status(:ok), response.body
      end

      it "never opens entries in production, even with its rules and free entry set" do
        drawing.update_columns(official_rules_url: "https://example.test/rules", sase_amoe_instructions: "Mail a card.")
        expect(drawing.reload.raffle_entries_open?(mode: "production")).to be(false)
        expect(drawing.raffle_entries_closed_reason(mode: "production")).to eq("rules_required")
        drawing.update_columns(draw_at: 3.days.from_now)
        expect(drawing.reload.raffle_entries_open?(mode: "production")).to be(true)
      end

      it "refuses a member's entry in production, spends nothing, and takes it once the date is set" do
        drawing.update_columns(official_rules_url: "https://example.test/rules", sase_amoe_instructions: "Mail a card.")
        member = create_active_member!(demo_phone(54))
        grant_points!(member, 100)
        allow(PlatformMode).to receive(:current).and_return("production")

        expect { RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 1) }
          .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("raffle_rules_required") }
        expect(RewardRedemption.where(reward_item: drawing)).to be_empty
        expect(RewardLedgerEntry.balance_for(member.id)).to eq(100)

        drawing.update_columns(draw_at: 3.days.from_now)
        result = RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 1)
        expect(result.redemption.status).to eq("entered")
      end
    end
  end

  describe "a restock's reason" do
    it "is required, from the fixed list, and the list comes with the items" do
      get "/api/v1/admin/reward_items", headers: h
      expect(response.parsed_body["restock_reasons"].map { |r| r["label"] }).to eq(
        [ "Shipment received", "Damaged", "Event giveaway", "Inventory count fix", "Other" ]
      )

      [ nil, "", "stolen", 3 ].each do |reason|
        expect { restock(hat, change: 2, reason: reason) }.not_to change(AuditLog, :count)
        expect(response).to have_http_status(:unprocessable_content), reason.inspect
        expect(response.parsed_body).to include("code" => "reason_required", "message" => "Pick why the stock is changing.")
      end
      expect(hat.reload.stock_qty).to eq(4)
    end

    it "needs a note for Other, caps the note, and keeps both in the activity log" do
      restock(hat, change: -1, reason: "other")
      expect(response.parsed_body).to include("code" => "note_required", "message" => "Add a short note to say why.")
      restock(hat, change: -1, reason: "other", note: "x" * 201)
      expect(response.parsed_body["code"]).to eq("note_too_long")
      expect(hat.reload.stock_qty).to eq(4)

      restock(hat, change: -1, reason: "other", note: "  Sample   for the sales team ")
      expect(response).to have_http_status(:ok), response.body
      entry = AuditLog.where(action: "reward_item.restocked").order(:id).last
      expect(entry.metadata_json).to include("reason" => "other", "note" => "Sample for the sales team", "change" => -1)
      expect(last_restock_sentence).to eq(
        "#{marketer.full_name} took 1 off the stock of the Rewards shop item “Spec Integrity Hat” (now 3). " \
        "Reason: Other (“Sample for the sales team”)"
      )

      restock(hat, change: -2, reason: "damaged")
      expect(last_restock_sentence).to end_with("took 2 off the stock of the Rewards shop item “Spec Integrity Hat” (now 1). Reason: Damaged")
    end

    it "replays a request key only for the same reason and note; anything else is 409 request_key_reused" do
      body = { change: 2, reason: "damaged", note: "Box crushed", request_key: "reason-key-001" }
      restock(hat, body)
      expect(response).to have_http_status(:ok)
      restock(hat, body.merge(note: "  Box   crushed "))
      expect(response.parsed_body["replayed"]).to be(true)

      [ { reason: "count_fix" }, { note: "Another note" }, { note: nil } ].each do |different|
        restock(hat, body.merge(different).compact)
        expect(response).to have_http_status(:conflict), different.inspect
        expect(response.parsed_body["code"]).to eq("request_key_reused")
      end
      expect(hat.reload.stock_qty).to eq(6)

      # A note AuditLog redacts (it looks like an email) is compared as it was stored.
      email_note = { change: 1, reason: "other", note: "someone@example.test", request_key: "reason-key-002" }
      restock(hat, email_note)
      expect(AuditLog.where(action: "reward_item.restocked").order(:id).last.metadata_json["note"]).to eq("[redacted]")
      restock(hat, email_note)
      expect(response.parsed_body["replayed"]).to be(true)
      expect(hat.reload.stock_qty).to eq(7)
    end

    it "reads an older restock with no reason the way it always did" do
      AuditLog.record!(actor: marketer, action: "reward_item.restocked", target_type: "RewardItem", target_id: hat.id,
                       metadata: { change: 5, stock_before: 4, stock_after: 9 })
      expect(last_restock_sentence).to eq(
        "#{marketer.full_name} added 5 to the stock of the Rewards shop item “Spec Integrity Hat” (now 9)"
      )
    end
  end

  describe "the item's brand" do
    it "says whether the brand is still active, and an inactive brand drops out of the choices" do
      brand = reward_brand(slug: "spec-integrity-brand")
      hat.update!(brand: brand)
      brand.update_columns(active: false)

      get "/api/v1/admin/reward_items", headers: h
      row = response.parsed_body["reward_items"].find { |i| i["id"] == hat.id }
      expect(row["brand"]).to include("id" => brand.id, "active" => false)
      expect(response.parsed_body["eligible_brands"].map { |b| b["id"] }).not_to include(brand.id)

      # Saving the item with its own (now inactive) brand still works.
      patch_item(hat, brand_id: brand.id, title: "Kept brand")
      expect(response).to have_http_status(:ok), response.body
      expect(hat.reload.brand_id).to eq(brand.id)
    end
  end
end
