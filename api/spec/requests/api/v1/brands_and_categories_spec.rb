require "rails_helper"

RSpec.describe "Brand Categories & Brands API", type: :request do
  include ActiveSupport::Testing::TimeHelpers
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
      b.active = true
    end
  end

  let!(:saipan) do
    Branch.find_or_create_by!(slug: "saipan-marpac") do |b|
      b.name = "Saipan Branch"
      b.territory_code = "MP"
      b.timezone = "Pacific/Saipan"
      b.active = true
    end
  end

  let!(:yap_market) do
    ServiceMarket.find_or_create_by!(slug: "fsm-yap") do |m|
      m.name = "Yap"
      m.region_group = "fsm"
      m.serving_branch = guam
      m.sort_order = 1
      m.active = true
    end
  end

  let!(:store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end

  let!(:beer_cat) do
    BrandCategory.find_or_create_by!(slug: "beer") do |c|
      c.name = "Beer & Malt Beverages"
      c.regulated_category = true
      c.sort_order = 10
    end
  end

  let!(:wine_cat) do
    BrandCategory.find_or_create_by!(slug: "wine") do |c|
      c.name = "Wine & Champagne"
      c.regulated_category = true
      c.sort_order = 20
    end
  end

  let!(:liquor_cat) do
    BrandCategory.find_or_create_by!(slug: "liquor") do |c|
      c.name = "Spirits & Liquor"
      c.regulated_category = true
      c.sort_order = 30
    end
  end

  let!(:na_cat) do
    BrandCategory.find_or_create_by!(slug: "non-alcoholic") do |c|
      c.name = "Non-Alcoholic Beverages"
      c.regulated_category = false
      c.sort_order = 40
    end
  end

  let!(:snacks_cat) do
    BrandCategory.find_or_create_by!(slug: "sweets-snacks") do |c|
      c.name = "Sweets & Snacks"
      c.regulated_category = false
      c.sort_order = 50
    end
  end

  let!(:tobacco_cat) do
    BrandCategory.find_or_create_by!(slug: "tobacco") do |c|
      c.name = "Tobacco (Corporate 21+)"
      c.regulated_category = true
      c.sort_order = 60
    end
  end

  let!(:specialty_cat) do
    BrandCategory.find_or_create_by!(slug: "specialty-other") do |c|
      c.name = "Specialty, Household & Industrial"
      c.regulated_category = false
      c.sort_order = 70
    end
  end

  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_super_admin",
      email: "brands-super-admin@example.test",
      full_name: "Synthetic Super Admin"
    )
    user.staff_role_assignments.create!(role: "super_admin")
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_marketing",
      email: "brands-marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    user.staff_role_assignments.create!(role: "marketing")
    user
  end

  let!(:global_hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_hr_global",
      email: "brands-hr-global@example.test",
      full_name: "Synthetic Global HR"
    )
    user.staff_role_assignments.create!(role: "hr_manager", branch_id: nil)
    user
  end

  let!(:branch_hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_hr_branch",
      email: "brands-hr-branch@example.test",
      full_name: "Synthetic Branch HR"
    )
    user.staff_role_assignments.create!(role: "hr_manager", branch: guam)
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_branch",
      email: "brands-branch@example.test",
      full_name: "Synthetic Branch Manager"
    )
    user.staff_role_assignments.create!(role: "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_rewards",
      email: "brands-rewards@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    user.staff_role_assignments.create!(role: "rewards_ops", pickup_store: store)
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }
  let(:global_hr_headers) { auth_headers(build_staff_jwt(sub: global_hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:branch_hr_headers) { auth_headers(build_staff_jwt(sub: branch_hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:branch_headers) { auth_headers(build_staff_jwt(sub: branch_manager.clerk_user_id)) }
  let(:rewards_headers) { auth_headers(build_staff_jwt(sub: rewards_ops_user.clerk_user_id)) }

  let!(:open_licensed_media) do
    MediaAsset.create!(
      object_key: "brands/open-tea-logo.jpg",
      public_url: "https://media.shimizu-technology.com/brands/open-tea-logo.jpg",
      alt_text: "Synthetic island tea mark",
      license_status: "ambros_official",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      usage_scope: "open_corporate"
    )
  end

  let!(:gated_alcohol_media) do
    MediaAsset.create!(
      object_key: "brands/gated-lager-logo.jpg",
      public_url: "https://media.shimizu-technology.com/brands/gated-lager-logo.jpg",
      alt_text: "Synthetic lager mark for adults 21+",
      license_status: "licensed",
      depicts_alcohol_or_tobacco: true,
      needs_supplier_clearance: false,
      usage_scope: "gated_alcohol"
    )
  end

  let!(:placeholder_open_media) do
    MediaAsset.create!(
      object_key: "brands/placeholder-snack.jpg",
      public_url: "https://media.shimizu-technology.com/brands/placeholder-snack.jpg",
      alt_text: "Placeholder snack image",
      license_status: "placeholder",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      usage_scope: "open_corporate"
    )
  end

  before do
    configure_test_clerk_jwks!
  end

  describe "5-role RBAC matrix & unauthenticated 401 checks" do
    let!(:existing_brand) do
      Brand.create!(
        brand_category: snacks_cat,
        slug: "rbac-check-snack",
        name: "RBAC Check Snack",
        age_gate_21: false,
        territory_slugs: [ "guam-hq" ]
      )
    end

    it "returns 401 on every admin brand and brand_category endpoint when unauthenticated" do
      get "/api/v1/admin/brand_categories"
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/brand_categories/#{beer_cat.id}", params: { name: "Blocked" }, as: :json
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/brands"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/brands/#{existing_brand.id}"
      expect(response).to have_http_status(:unauthorized)

      post "/api/v1/admin/brands",
           params: { brand_category_id: snacks_cat.id, slug: "unauth-brand", name: "Unauth" },
           as: :json
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/brands/#{existing_brand.id}", params: { name: "Blocked" }, as: :json
      expect(response).to have_http_status(:unauthorized)

      delete "/api/v1/admin/brands/#{existing_brand.id}"
      expect(response).to have_http_status(:unauthorized)
    end

    it "returns 403 for global hr_manager, branch hr_manager, branch_manager, and rewards_ops on all brand/category admin actions" do
      [ global_hr_headers, branch_hr_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/brand_categories", headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/brand_categories/#{beer_cat.id}",
              params: { name: "Blocked Update" },
              headers: headers,
              as: :json
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/brands", headers: headers
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/brands/#{existing_brand.id}", headers: headers
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/brands",
             params: { brand_category_id: snacks_cat.id, slug: "blocked-brand", name: "Blocked" },
             headers: headers,
             as: :json
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/brands/#{existing_brand.id}",
              params: { name: "Blocked Update" },
              headers: headers,
              as: :json
        expect(response).to have_http_status(:forbidden)

        delete "/api/v1/admin/brands/#{existing_brand.id}", headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end

    it "allows marketing to create, update, and delete brands and writes audit logs (skipping no-op updates)" do
      expect do
        post "/api/v1/admin/brands",
             params: {
               brand: {
                 brand_category_id: beer_cat.id,
                 slug: "marketing-test-lager",
                 name: "Marketing Test Lager",
                 supplier_name: "Synthetic Brewer",
                 age_gate_21: true,
                 logo_media_asset_id: gated_alcohol_media.id,
                 territory_slugs: [ "guam-hq", "saipan-marpac" ],
                 service_market_ids: [ yap_market.id ],
                 sort_order: 15
               }
             },
             headers: marketing_headers,
             as: :json
      end.to change { AuditLog.where(action: "brand.created").count }.by(1)

      expect(response).to have_http_status(:created)
      created_id = response.parsed_body.dig("brand", "id")

      # No-op PATCH does not create a redundant audit row
      expect do
        patch "/api/v1/admin/brands/#{created_id}",
              params: { brand: { name: "Marketing Test Lager" } },
              headers: marketing_headers,
              as: :json
      end.not_to change { AuditLog.where(action: "brand.updated").count }
      expect(response).to have_http_status(:ok)

      # Real PATCH creates an audit row
      expect do
        patch "/api/v1/admin/brands/#{created_id}",
              params: { brand: { summary: "Updated synthetic copy." } },
              headers: marketing_headers,
              as: :json
      end.to change { AuditLog.where(action: "brand.updated").count }.by(1)
      expect(response).to have_http_status(:ok)

      # DELETE creates an audit row
      expect do
        delete "/api/v1/admin/brands/#{created_id}", headers: marketing_headers
      end.to change { AuditLog.where(action: "brand.deleted").count }.by(1)
      expect(response).to have_http_status(:ok)
    end
  end

  describe "Regulated category unconditional 21+ lock & Non-Alcoholic unlock rules" do
    it "unconditionally refuses age_gate_21=false (422) for beer, wine, liquor, and tobacco even for super_admin with a reason" do
      [ beer_cat, wine_cat, liquor_cat, tobacco_cat ].each do |cat|
        post "/api/v1/admin/brands",
             params: {
               brand: {
                 brand_category_id: cat.id,
                 slug: "illegal-open-#{cat.slug}",
                 name: "Illegal Open #{cat.slug}",
                 age_gate_21: false,
                 is_tobacco_corporate_only: cat.tobacco?
               },
               age_gate_override_reason: "Super admin attempting to bypass regulated category lock"
             },
             headers: sa_headers,
             as: :json

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body.dig("details", "age_gate_21")).to be_present
      end
    end

    it "defaults new non-alcoholic brands to age_gate_21=true, returns 403 for marketing unlocking, 422 for super_admin without reason, and 200+audit for super_admin with reason" do
      # Default create by marketing -> age_gate_21 defaults to true
      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: na_cat.id,
               slug: "synthetic-zero-na-default",
               name: "Synthetic Zero NA Default",
               brand_family_id: "synthetic-lager"
             }
           },
           headers: marketing_headers,
           as: :json

      expect(response).to have_http_status(:created)
      na_id = response.parsed_body.dig("brand", "id")
      expect(response.parsed_body.dig("brand", "age_gate_21")).to be(true)

      # Marketing cannot create NA brand with age_gate_21: false -> 403
      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: na_cat.id,
               slug: "marketing-na-open-attempt",
               name: "Marketing NA Open Attempt",
               age_gate_21: false
             },
             age_gate_override_reason: "Marketing trying to unlock NA brand"
           },
           headers: marketing_headers,
           as: :json
      expect(response).to have_http_status(:forbidden)

      # Marketing cannot flip existing NA brand from true -> false -> 403
      patch "/api/v1/admin/brands/#{na_id}",
            params: {
              brand: { age_gate_21: false },
              age_gate_override_reason: "Marketing trying to flip NA brand"
            },
            headers: marketing_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      # Super admin cannot unlock without reason -> 422
      patch "/api/v1/admin/brands/#{na_id}",
            params: { brand: { age_gate_21: false } },
            headers: sa_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("age_gate_override_reason_required")

      # Super admin cannot unlock with too-short reason -> 422
      patch "/api/v1/admin/brands/#{na_id}",
            params: { brand: { age_gate_21: false }, age_gate_override_reason: "too short" },
            headers: sa_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      # Super admin WITH >= 10 char reason succeeds and records reason in audit_logs
      reason = "Confirmed standalone iced tea product with zero alcohol brand tie"
      patch "/api/v1/admin/brands/#{na_id}",
            params: { brand: { age_gate_21: false }, age_gate_override_reason: reason },
            headers: sa_headers,
            as: :json

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("brand", "age_gate_21")).to be(false)

      audit = AuditLog.where(action: "brand.updated", target_type: "Brand", target_id: na_id.to_s).order(:id).last
      expect(audit).to be_present
      expect(audit.metadata_json["age_gate_override_reason"]).to eq(reason)

      # Marketing can still edit non-gate fields on an already-open NA brand
      patch "/api/v1/admin/brands/#{na_id}",
            params: { brand: { summary: "Refreshing standalone tea." } },
            headers: marketing_headers,
            as: :json
      expect(response).to have_http_status(:ok)

      # Marketing cannot move an open sweets-snacks brand into non-alcoholic while keeping age_gate_21=false
      open_snack = Brand.create!(
        brand_category: snacks_cat,
        slug: "open-snack-move-test",
        name: "Open Snack Move Test",
        age_gate_21: false
      )
      patch "/api/v1/admin/brands/#{open_snack.id}",
            params: { brand: { brand_category_id: na_cat.id, age_gate_21: false } },
            headers: marketing_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "Admin brand_categories update & seed idempotency" do
    it "allows super_admin/marketing to update category metadata, skips no-op audits, and preserves edits across db:seed" do
      expect do
        patch "/api/v1/admin/brand_categories/#{snacks_cat.id}",
              params: { brand_category: { description: "Updated synthetic snacks description." } },
              headers: marketing_headers,
              as: :json
      end.to change { AuditLog.where(action: "brand_category.updated").count }.by(1)
      expect(response).to have_http_status(:ok)

      expect do
        patch "/api/v1/admin/brand_categories/#{snacks_cat.id}",
              params: { brand_category: { description: "Updated synthetic snacks description." } },
              headers: marketing_headers,
              as: :json
      end.not_to change { AuditLog.where(action: "brand_category.updated").count }

      Rails.application.load_seed
      expect(snacks_cat.reload.description).to eq("Updated synthetic snacks description.")
    end
  end

  describe "Tobacco corporate-only compliance, DB CHECK constraint & search exclusion" do
    let!(:tobacco_brand) do
      Brand.create!(
        brand_category: tobacco_cat,
        slug: "spec-tobacco-corp-01",
        name: "Spec Tobacco Corporate Group",
        supplier_name: "Spec Tobacco Corporate Group",
        age_gate_21: true,
        is_tobacco_corporate_only: true,
        territory_slugs: [ "guam-hq" ]
      )
    end

    it "rejects media assets or is_tobacco_corporate_only=false on tobacco brands (422)" do
      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: tobacco_cat.id,
               slug: "tobacco-with-logo",
               name: "Tobacco With Logo",
               age_gate_21: true,
               is_tobacco_corporate_only: true,
               logo_media_asset_id: gated_alcohol_media.id
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: tobacco_cat.id,
               slug: "tobacco-not-corp",
               name: "Tobacco Not Corp",
               age_gate_21: true,
               is_tobacco_corporate_only: false
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "enforces brands_tobacco_corporate_compliance CHECK constraint at the PostgreSQL layer" do
      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          ActiveRecord::Base.connection.execute(
            ActiveRecord::Base.sanitize_sql_array([
              "INSERT INTO brands (brand_category_id, slug, name, age_gate_21, is_tobacco_corporate_only, logo_media_asset_id, created_at, updated_at) " \
              "VALUES (?, ?, ?, true, true, ?, NOW(), NOW())",
              tobacco_cat.id, "raw-sql-tobacco-logo", "Raw SQL Tobacco", gated_alcohol_media.id
            ])
          )
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /brands_tobacco_corporate_compliance/)
    end

    it "excludes tobacco brands from public search (?q=...) even when include_tobacco=true, while serving corporate-only text on ?category=tobacco and /brands/:slug" do
      get "/api/v1/public/brands", params: { q: "Spec Tobacco", include_tobacco: "true" }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["brands"]).to eq([])

      get "/api/v1/public/brands", params: { category: "tobacco" }
      expect(response).to have_http_status(:ok)
      items = response.parsed_body["brands"]
      expect(items.map { |b| b["slug"] }).to include("spec-tobacco-corp-01")
      corp = items.find { |b| b["slug"] == "spec-tobacco-corp-01" }
      expect(corp["is_tobacco_corporate_only"]).to be(true)
      expect(corp).not_to have_key("logo_media")
      expect(corp).not_to have_key("hero_media")
      expect(corp["statutory_notice"]).to include("11 GCA Ch. 6")

      get "/api/v1/public/brands/spec-tobacco-corp-01"
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body.dig("brand", "is_tobacco_corporate_only")).to be(true)
      expect(body.dig("brand", "logo_media")).to be_nil
      expect(body.dig("brand", "hero_media")).to be_nil
      expect(body.dig("brand", "statutory_notice")).to include("11 GCA Ch. 6")
      expect(body.dig("og", "og_image")).to be_nil
      expect(body.dig("og", "og_description")).to end_with("21+ only.")
    end
  end

  describe "Public Q5 minimal teaser, OG metadata, Guam new_until boundary & defense-in-depth media" do
    let!(:gated_beer) do
      Brand.create!(
        brand_category: beer_cat,
        slug: "spec-gated-beer",
        name: "Spec Island Lager",
        supplier_name: "Spec Brewing",
        summary: "Confidential gated beer summary that must not leak on open list.",
        tasting_notes: "Confidential tasting notes.",
        external_url: "https://media.shimizu-technology.com/brands/spec-lager",
        age_gate_21: true,
        logo_media_asset: gated_alcohol_media,
        hero_media_asset: gated_alcohol_media,
        new_until: Date.new(2026, 12, 10),
        territory_slugs: [ "guam-hq", "saipan-marpac" ],
        service_market_ids: [ yap_market.id ]
      )
    end

    let!(:open_tea) do
      Brand.create!(
        brand_category: na_cat,
        slug: "spec-open-tea",
        name: "Spec Botanical Tea",
        supplier_name: "Spec Tea Co.",
        summary: "Open refreshment tea for all ages.",
        age_gate_21: false,
        logo_media_asset: open_licensed_media,
        new_until: Date.new(2026, 12, 9),
        territory_slugs: [ "guam-hq" ]
      )
    end

    it "omits media, summary, tasting_notes, and external_url for gated brands on public index while returning full OG + detail on show" do
      get "/api/v1/public/brands", params: { q: "Spec" }
      expect(response).to have_http_status(:ok)
      brands = response.parsed_body["brands"]

      gated = brands.find { |b| b["slug"] == "spec-gated-beer" }
      expect(gated).to be_present
      expect(gated["age_gate_21"]).to be(true)
      expect(gated).not_to have_key("logo_media")
      expect(gated).not_to have_key("hero_media")
      expect(gated).not_to have_key("summary")
      expect(gated).not_to have_key("tasting_notes")
      expect(gated).not_to have_key("external_url")

      open = brands.find { |b| b["slug"] == "spec-open-tea" }
      expect(open["age_gate_21"]).to be(false)
      expect(open["summary"]).to eq("Open refreshment tea for all ages.")
      expect(open.dig("logo_media", "url")).to eq(open_licensed_media.public_url)

      get "/api/v1/public/brands/spec-gated-beer"
      expect(response).to have_http_status(:ok)
      detail = response.parsed_body
      expect(detail.dig("brand", "summary")).to include("Confidential gated beer summary")
      expect(detail.dig("brand", "logo_media", "url")).to eq(gated_alcohol_media.public_url)
      expect(detail.dig("og", "description")).to include("21+ · Enjoy responsibly")
      expect(detail.dig("og", "description")).to end_with("21+ only.")
      expect(detail.dig("og", "og_image")).to be_nil
      expect(detail["territories"].map { |t| t["slug"] }).to contain_exactly("guam-hq", "saipan-marpac")
      expect(detail["service_markets"].map { |m| m["id"] }).to eq([ yap_market.id ])
    end

    it "evaluates new_until strictly in Pacific/Guam timezone" do
      # 2026-12-09 14:30 UTC == 2026-12-10 00:30 Pacific/Guam (+10)
      travel_to(Time.utc(2026, 12, 9, 14, 30, 0)) do
        get "/api/v1/public/brands", params: { new_arrivals: "true" }
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["guam_date"]).to eq("2026-12-10")

        slugs = response.parsed_body["brands"].map { |b| b["slug"] }
        expect(slugs).to include("spec-gated-beer")
        expect(slugs).not_to include("spec-open-tea")
      end
    end

    it "filters public brands by territory and service_market_id and counts active categories accurately" do
      get "/api/v1/public/brands", params: { territory: "saipan-marpac" }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["brands"].map { |b| b["slug"] }).to include("spec-gated-beer")
      expect(response.parsed_body["brands"].map { |b| b["slug"] }).not_to include("spec-open-tea")

      get "/api/v1/public/brands", params: { service_market_id: yap_market.id }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["brands"].map { |b| b["slug"] }).to include("spec-gated-beer")

      get "/api/v1/public/brand_categories"
      expect(response).to have_http_status(:ok)
      cats = response.parsed_body["brand_categories"]
      expect(cats.length).to eq(7)
      beer_entry = cats.find { |c| c["slug"] == "beer" }
      expect(beer_entry["brand_count"]).to be >= 1
    end

    it "blocks invalid MediaAsset updates while attached to an open brand AND strips media via defense-in-depth if flipped via update_columns" do
      # Model/API update guard on MediaAsset
      patch "/api/v1/admin/media_assets/#{open_licensed_media.id}",
            params: { media_asset: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true } },
            headers: sa_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      # Defense-in-depth read check if DB was mutated via update_columns
      open_licensed_media.update_columns(depicts_alcohol_or_tobacco: true, usage_scope: "gated_alcohol")

      get "/api/v1/public/brands", params: { q: "Spec Botanical Tea" }
      expect(response).to have_http_status(:ok)
      tea = response.parsed_body["brands"].find { |b| b["slug"] == "spec-open-tea" }
      expect(tea["logo_media"]).to be_nil

      get "/api/v1/public/brands/spec-open-tea"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("brand", "logo_media")).to be_nil
      expect(response.parsed_body.dig("og", "og_image")).to be_nil
    end

    it "rejects invalid foreign keys, bad URLs, out-of-range sort_order, and unknown territories with 422 (never 500)" do
      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: 999_999,
               slug: "bad-fk-brand",
               name: "Bad FK Brand"
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: beer_cat.id,
               slug: "bad-media-fk",
               name: "Bad Media FK",
               logo_media_asset_id: 999_999,
               territory_slugs: [ "nonexistent-island" ],
               service_market_ids: [ 999_999 ],
               external_url: "javascript:alert(1)",
               sort_order: -5
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      details = response.parsed_body["details"]
      expect(details).to include("logo_media_asset", "territory_slugs", "service_market_ids", "external_url", "sort_order")

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: snacks_cat.id,
               slug: "http-url-rejected",
               name: "HTTP URL Rejected",
               age_gate_21: false,
               external_url: "http://example.com"
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "external_url")).to be_present
    end

    it "refuses placeholder media and sample brands in production mode and hides sample brands from public endpoints" do
      sample_brand = Brand.create!(
        brand_category: snacks_cat,
        slug: "spec-sample-snack",
        name: "Spec Sample Snack",
        age_gate_21: false,
        is_sample: true
      )

      allow(PlatformMode).to receive(:current).and_return("production")

      get "/api/v1/public/brands"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["brands"].map { |b| b["slug"] }).not_to include(sample_brand.slug)

      get "/api/v1/public/brands/#{sample_brand.slug}"
      expect(response).to have_http_status(:not_found)

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: snacks_cat.id,
               slug: "prod-sample-blocked",
               name: "Prod Sample Blocked",
               age_gate_21: false,
               is_sample: true
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: snacks_cat.id,
               slug: "prod-placeholder-media-blocked",
               name: "Prod Placeholder Blocked",
               age_gate_21: false,
               logo_media_asset_id: placeholder_open_media.id
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end
  end
end
