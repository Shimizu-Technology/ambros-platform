require "rails_helper"

# Slice C1-Shop: staff manage the Rewards shop's categories (the "Shop all" rows on Current Guam)
# with the catalog's permission, and the public catalog sends them in their order.
RSpec.describe "Admin Rewards shop categories", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }
  let(:hats) { RewardCategory.find_by!(slug: "hats") }
  let(:holiday) { RewardCategory.find_by!(slug: "holiday") }
  let(:drawings) { RewardCategory.find_by!(slug: "raffle") }

  before { configure_test_clerk_jwks! }

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")
  def body = response.parsed_body

  def list_ids(user = marketer)
    get "/api/v1/admin/reward_categories", headers: h(user)
    body["reward_categories"].map { |c| c["id"] }
  end

  def add!(name, user: marketer, active: true)
    post "/api/v1/admin/reward_categories", params: { reward_category: { name: name, active: active } }.to_json,
                                            headers: h(user)
    expect(response).to have_http_status(:created), response.body
    body["reward_category"]
  end

  describe "add, rename, reorder and hide" do
    it "adds a category at the end with a web address made from its name, kept on rename" do
      created = add!("Beach Gear")
      expect(created).to include("slug" => "beach-gear", "name" => "Beach Gear", "active" => true, "system" => false,
                                 "item_count" => 0, "in_use" => false)
      expect(list_ids.last).to eq(created["id"])
      expect(AuditLog.where(action: "reward_category.created", target_id: created["id"].to_s)).to exist

      patch "/api/v1/admin/reward_categories/#{created['id']}",
            params: { reward_category: { name: "Beach & Pool", slug: "hacked", system: true } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:ok), response.body
      expect(body["reward_category"]).to include("name" => "Beach & Pool", "slug" => "beach-gear", "system" => false)
    end

    it "makes a free web address, never a reserved one" do
      expect(add!("New")["slug"]).to eq("new-2")
      expect(add!("All")["slug"]).to eq("all-2")
      expect(add!("Raffle")["slug"]).to eq("raffle-2")
      expect(add!("★★")["slug"]).to eq("category-1")
    end

    it "refuses a blank or repeated name in plain words" do
      post "/api/v1/admin/reward_categories", params: { reward_category: { name: "  " } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["message"]).to include("Name can't be blank")

      post "/api/v1/admin/reward_categories", params: { reward_category: { name: "hats" } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["details"]["name"]).to include("is already used by another category")
    end

    it "reorders the whole list, and refuses a stale order with 409 list_changed" do
      before_ids = list_ids
      after_ids = [ before_ids.last, *before_ids[0...-1] ]
      patch "/api/v1/admin/reward_categories/reorder", params: { ids: after_ids, expected_ids: before_ids }.to_json,
                                                       headers: h(marketer)
      expect(response).to have_http_status(:ok), response.body
      expect(body["reward_categories"].map { |c| c["id"] }).to eq(after_ids)
      expect(AuditLog.where(action: "reward_category.reordered")).to exist

      patch "/api/v1/admin/reward_categories/reorder", params: { ids: before_ids, expected_ids: before_ids }.to_json,
                                                       headers: h(marketer)
      expect(response).to have_http_status(:conflict)
      expect(body["code"]).to eq("list_changed")
    end

    it "hides and shows a category" do
      patch "/api/v1/admin/reward_categories/#{holiday.id}", params: { reward_category: { active: false } }.to_json,
                                                              headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(holiday.reload.active).to be(false)
    end
  end

  describe "delete" do
    it "deletes a category nothing uses" do
      created = add!("Spec Empty")
      delete "/api/v1/admin/reward_categories/#{created['id']}", headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(RewardCategory.exists?(created["id"])).to be(false)
      expect(AuditLog.where(action: "reward_category.deleted", target_id: created["id"].to_s)).to exist
    end

    # The spec's own categories, so seeded demo items in the starting five never change the counts.
    it "refuses while an item uses it, as its category or under Also show it under, and suggests Hide" do
      mugs = RewardCategory.find(add!("Spec Mugs")["id"])
      extras = RewardCategory.find(add!("Spec Extras")["id"])
      shop_item!(slug: "spec-cat-mug", category: nil, category_id: mugs.id)
      shop_item!(slug: "spec-cat-tee", category: "shirts", also_in_ids: [ extras.id ])

      get "/api/v1/admin/reward_categories", headers: h(marketer)
      rows = body["reward_categories"].index_by { |c| c["id"] }
      expect(rows[mugs.id]).to include("item_count" => 1, "in_use" => true)
      expect(rows[extras.id]).to include("item_count" => 1, "in_use" => true)

      [ mugs, extras ].each do |category|
        delete "/api/v1/admin/reward_categories/#{category.id}", headers: h(marketer)
        expect(response).to have_http_status(:unprocessable_content)
        expect(body["code"]).to eq("category_in_use")
        expect(body["message"]).to include("1 item uses this category").and include("Hide it instead")
        expect(RewardCategory.exists?(category.id)).to be(true)
      end
    end
  end

  describe "Prize drawings, the built-in category" do
    it "can be renamed or hidden but never deleted, and keeps its web address" do
      delete "/api/v1/admin/reward_categories/#{drawings.id}", headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["code"]).to eq("category_built_in")
      expect(body["message"]).to include("can't be deleted")

      patch "/api/v1/admin/reward_categories/#{drawings.id}", params: { reward_category: { name: "Win a prize" } }.to_json,
                                                               headers: h(owner)
      expect(response).to have_http_status(:ok)
      expect(drawings.reload).to have_attributes(name: "Win a prize", slug: "raffle", system: true)
    end

    it "takes prize drawings only, and every prize drawing" do
      post "/api/v1/admin/reward_items", params: { reward_item: {
        slug: "spec-cat-merch", title: "Spec", short_name: "spec", kind: "merch", category_id: drawings.id,
        points_cost: 10, stock_qty: 1
      } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["message"]).to include("can't be Prize drawings for merch")

      post "/api/v1/admin/reward_items", params: { reward_item: {
        slug: "spec-cat-draw", title: "Spec", short_name: "spec", kind: "raffle", category_id: hats.id,
        points_cost: 10, stock_qty: 1, draw_at: 3.days.from_now.iso8601
      } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["message"]).to include("must be Prize drawings for a prize drawing")

      post "/api/v1/admin/reward_items", params: { reward_item: {
        slug: "spec-cat-tee", title: "Spec", short_name: "spec", kind: "merch", category_id: hats.id,
        also_in_ids: [ drawings.id ], points_cost: 10, stock_qty: 1
      } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["message"]).to include("can't include Prize drawings")
    end
  end

  describe "items in staff-made categories" do
    it "saves an item's category and extra categories by id, and keeps the old string in step" do
      beach = add!("Beach Gear")
      post "/api/v1/admin/reward_items", params: { reward_item: {
        slug: "spec-cat-towel", title: "Spec Towel", short_name: "towel", kind: "merch", category_id: beach["id"],
        also_in_ids: [ holiday.id, beach["id"] ], points_cost: 40, stock_qty: 3
      } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:created), response.body
      saved = body["reward_item"]
      expect(saved).to include("category" => "beach-gear", "category_id" => beach["id"], "also_in" => %w[holiday],
                               "also_in_ids" => [ holiday.id ])
      expect(RewardItem.find(saved["id"]).read_attribute(:category)).to eq("beach-gear")

      patch "/api/v1/admin/reward_items/#{saved['id']}", params: { reward_item: { category_id: hats.id, also_in_ids: [] } }.to_json,
                                                          headers: h(marketer)
      expect(response).to have_http_status(:ok), response.body
      expect(body["reward_item"]).to include("category" => "hats", "also_in" => [])
      entry = AuditLog.where(action: "reward_item.updated", target_id: saved["id"].to_s).last
      expect(entry.metadata_json["updated_fields"]).to include("category_id", "also_in_categories")
    end

    it "lists every category for the editor, hidden ones too, with whether Brands can be opened" do
      holiday.update!(active: false)
      get "/api/v1/admin/reward_items", headers: h(marketer)
      expect(body["categories"].map { |c| c["slug"] }).to eq(%w[hats shirts outdoor holiday raffle])
      expect(body["categories"].find { |c| c["slug"] == "holiday" }).to include("active" => false, "name" => "Holiday")
      expect(body["categories"].find { |c| c["slug"] == "raffle" }).to include("system" => true)
      expect(body["can_manage_brands"]).to be(false)

      get "/api/v1/admin/reward_items", headers: h(owner)
      expect(body["can_manage_brands"]).to be(true)
    end
  end

  describe "changing only the main category" do
    it "takes the new main category out of the extras, so nothing is counted twice" do
      tee = shop_item!(slug: "spec-cat-switch", category: "hats", also_in_categories: %w[shirts holiday])
      shirts = RewardCategory.find_by!(slug: "shirts")
      shirts_before = RewardCategory.item_counts([ shirts.id ])[shirts.id]
      patch "/api/v1/admin/reward_items/#{tee.id}", params: { reward_item: { category_id: RewardCategory.find_by!(slug: "shirts").id } }.to_json,
                                                    headers: h(marketer)
      expect(response).to have_http_status(:ok), response.body
      expect(body["reward_item"]).to include("category" => "shirts", "also_in" => %w[holiday])
      expect(tee.reload.also_in_categories).to eq(%w[holiday])
      expect(RewardItemCategory.where(reward_item_id: tee.id).pluck(:reward_category_id)).to eq([ holiday.id ])
      # Moved from an extra to the main category: still one item, counted once.
      expect(RewardCategory.item_counts([ shirts.id ])[shirts.id]).to eq(shirts_before)
    end

    it "counts an item once even if it were listed twice for one category" do
      item = shop_item!(slug: "spec-cat-once", category: "outdoor")
      outdoor = RewardCategory.find_by!(slug: "outdoor")
      before = RewardCategory.item_counts([ outdoor.id ])[outdoor.id]
      # Written straight to the table, past the model (a row the old release could leave).
      RewardItemCategory.insert_all!([ { reward_item_id: item.id, reward_category_id: outdoor.id } ])
      expect(RewardCategory.item_counts([ outdoor.id ])[outdoor.id]).to eq(before)
    end
  end

  describe "the database's own rules" do
    def savepoint(&) = ActiveRecord::Base.transaction(requires_new: true, &)

    it "never deletes Prize drawings or changes any category's slug or built-in flag" do
      expect { savepoint { drawings.delete } }.to raise_error(ActiveRecord::StatementInvalid, /cannot be deleted/)
      expect(drawings.destroy).to be(false)
      expect(drawings.errors[:base].join).to include("can't be deleted")
      sql = ->(statement) { savepoint { ActiveRecord::Base.connection.execute(statement) } }
      expect { sql.call("UPDATE reward_categories SET slug = 'caps' WHERE id = #{hats.id}") }
        .to raise_error(ActiveRecord::StatementInvalid, /never change/)
      expect { sql.call("UPDATE reward_categories SET system = TRUE WHERE id = #{hats.id}") }
        .to raise_error(ActiveRecord::StatementInvalid)
      expect do
        savepoint { RewardCategory.insert_all!([ { slug: "trophies", name: "Trophies", system: true } ]) }
      end.to raise_error(ActiveRecord::StatementInvalid, /system_slug/)
      expect do
        savepoint { RewardCategory.insert_all!([ { slug: "drop", name: "Drop" } ]) }
      end.to raise_error(ActiveRecord::StatementInvalid, /reserved_slugs/)
    end

    it "keeps Prize drawings, and every prize drawing, out of the extra categories" do
      hat = shop_item!(slug: "spec-cat-db-hat")
      draw = shop_item!(slug: "spec-cat-db-draw", kind: "raffle", draw_at: 3.days.from_now)
      expect do
        savepoint { RewardItemCategory.insert_all!([ { reward_item_id: hat.id, reward_category_id: drawings.id } ]) }
      end.to raise_error(ActiveRecord::StatementInvalid, /never an extra category/)
      expect do
        savepoint { RewardItemCategory.insert_all!([ { reward_item_id: draw.id, reward_category_id: holiday.id } ]) }
      end.to raise_error(ActiveRecord::StatementInvalid, /no extra categories/)
    end

    it "gives a plain answer when something other than a category disappears mid-save" do
      lager = reward_brand(slug: "spec-cat-lager")
      item = shop_item!(slug: "spec-cat-fk")
      allow(RewardItem).to receive(:staff_save!).and_raise(
        ActiveRecord::InvalidForeignKey, "PG::ForeignKeyViolation: ERROR: insert or update violates foreign key constraint \"fk_rails_brand\""
      )
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { brand_id: lager.id } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(body["code"]).to eq("reference_gone")

      allow(RewardItem).to receive(:staff_save!).and_raise(
        ActiveRecord::InvalidForeignKey, "violates foreign key constraint \"fk_reward_items_category\""
      )
      patch "/api/v1/admin/reward_items/#{item.id}", params: { reward_item: { title: "x" } }.to_json, headers: h(marketer)
      expect(body["code"]).to eq("category_gone")
    end
  end

  describe "starting categories" do
    it "never crashes on a reused name, and doesn't bring back a starting category staff deleted" do
      RewardItem.where(category_id: hats.id).update_all(category_id: RewardCategory.find_by!(slug: "outdoor").id)
      RewardItemCategory.where(reward_category_id: hats.id).delete_all
      hats.destroy!
      RewardCategory.find_by!(slug: "shirts").update!(name: "Hats")
      expect { RewardCategory.ensure_defaults! }.not_to raise_error
      expect(RewardCategory.exists?(slug: "hats")).to be(false)
      expect(RewardCategory.find_by!(slug: "shirts").name).to eq("Hats")
      expect(RewardCategory.where(system: true).count).to eq(1)
    end
  end

  describe "permissions" do
    it "lets view-only staff read the list but not change it, and 403s staff without the catalog" do
      viewer = staff_with_roles!(custom_role!("Shop viewer", "current.rewards_catalog" => "view"))
      get "/api/v1/admin/reward_categories", headers: h(viewer)
      expect(response).to have_http_status(:ok)
      expect(body["can_manage"]).to be(false)
      post "/api/v1/admin/reward_categories", params: { reward_category: { name: "Nope" } }.to_json, headers: h(viewer)
      expect(response).to have_http_status(:forbidden)
      patch "/api/v1/admin/reward_categories/#{hats.id}", params: { reward_category: { name: "Nope" } }.to_json, headers: h(viewer)
      expect(response).to have_http_status(:forbidden)
      patch "/api/v1/admin/reward_categories/reorder", params: { ids: [], expected_ids: [] }.to_json, headers: h(viewer)
      expect(response).to have_http_status(:forbidden)
      delete "/api/v1/admin/reward_categories/#{hats.id}", headers: h(viewer)
      expect(response).to have_http_status(:forbidden)

      outsider = staff_with_roles!("ambros-site-editor")
      get "/api/v1/admin/reward_categories", headers: h(outsider)
      expect(response).to have_http_status(:forbidden)
      expect(hats.reload.name).to eq("Hats")
    end
  end

  describe "the public catalog" do
    it "sends New, the shown categories in staff order, then All; a hidden category's items stay in the list" do
      beach = add!("Beach Gear")
      shop_item!(slug: "spec-cat-umbrella", category_id: beach["id"], category: nil)
      shop_item!(slug: "spec-cat-stein", category: "holiday")
      ids = list_ids
      moved = [ beach["id"], *(ids - [ beach["id"] ]) ]
      patch "/api/v1/admin/reward_categories/reorder", params: { ids: moved, expected_ids: ids }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:ok)
      holiday.update!(active: false)

      get "/api/v1/public/rewards_catalog"
      expect(response).to have_http_status(:ok)
      expect(body["categories"].map { |c| c["id"] }).to eq(%w[new beach-gear hats shirts outdoor raffle all])
      expect(body["categories"]).to include({ "id" => "beach-gear", "label" => "Beach Gear" })
      items = body["items"].index_by { |i| i["id"] }
      expect(items["spec-cat-umbrella"]["category"]).to eq("beach-gear")
      # Hidden row, item still sent: Current shows it under All.
      expect(items["spec-cat-stein"]["category"]).to eq("holiday")
    end
  end
end
