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
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_marketing",
      email: "brands-marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    LegacyStaffRoles.assign!(user, "marketing")
    user
  end

  let!(:global_hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_hr_global",
      email: "brands-hr-global@example.test",
      full_name: "Synthetic Global HR"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch_id: nil)
    user
  end

  let!(:branch_hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_hr_branch",
      email: "brands-hr-branch@example.test",
      full_name: "Synthetic Branch HR"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch: guam)
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_branch",
      email: "brands-branch@example.test",
      full_name: "Synthetic Branch Manager"
    )
    LegacyStaffRoles.assign!(user, "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_brands_rewards",
      email: "brands-rewards@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    LegacyStaffRoles.assign!(user, "rewards_ops", pickup_store: store)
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

  describe "No 21+ toggle in admin (spec v8 §4.0: age_gate_21 is data only)" do
    it "lets marketing create and edit beer and non-alcoholic brands without any 21+ override, and never exposes age_gate_21" do
      get "/api/v1/admin/brands", headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).not_to have_key("can_override_age_gate")

      # A stale client still sending age_gate_21 / an override reason is ignored, not refused.
      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: beer_cat.id,
               slug: "synthetic-open-lager",
               name: "Synthetic Open Lager",
               age_gate_21: false
             },
             age_gate_override_reason: "Stale client field that is now ignored"
           },
           headers: marketing_headers,
           as: :json
      expect(response).to have_http_status(:created)
      beer_id = response.parsed_body.dig("brand", "id")
      expect(response.parsed_body["brand"]).not_to have_key("age_gate_21")
      expect(response.parsed_body.dig("brand", "alcohol_brand")).to be(true)
      # The database still requires the flag on regulated categories; the model keeps it in step.
      expect(Brand.find(beer_id).age_gate_21).to be(true)
      created_audit = AuditLog.where(action: "brand.created", target_id: beer_id.to_s).order(:id).last
      expect(created_audit.metadata_json).not_to have_key("age_gate_override_reason")
      expect(created_audit.metadata_json).not_to have_key("age_gate_21")

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: na_cat.id,
               slug: "synthetic-zero-na-default",
               name: "Synthetic Zero NA Default"
             }
           },
           headers: marketing_headers,
           as: :json
      expect(response).to have_http_status(:created)
      na_id = response.parsed_body.dig("brand", "id")
      expect(response.parsed_body.dig("brand", "alcohol_brand")).to be(false)

      # Moving a non-alcoholic brand into a regulated division needs no special role either.
      patch "/api/v1/admin/brands/#{na_id}",
            params: { brand: { brand_category_id: wine_cat.id } },
            headers: marketing_headers,
            as: :json
      expect(response).to have_http_status(:ok)
      expect(Brand.find(na_id).age_gate_21).to be(true)
    end

    it "moves a pre-existing open non-regulated brand into wine and keeps the data-only flag true" do
      open_snack = Brand.create!(
        brand_category: snacks_cat,
        slug: "open-snack-into-wine",
        name: "Open Snack Into Wine",
        age_gate_21: false
      )
      expect(open_snack.reload.age_gate_21).to be(false)

      patch "/api/v1/admin/brands/#{open_snack.id}",
            params: { brand: { brand_category_id: wine_cat.id } },
            headers: marketing_headers,
            as: :json
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("brand", "category_slug")).to eq("wine")
      expect(open_snack.reload.age_gate_21).to be(true)
    end

    it "rejects all 7 reserved division slugs on brands.slug (422)" do
      BrandCategory::SLUGS.each do |reserved_slug|
        post "/api/v1/admin/brands",
             params: {
               brand: {
                 brand_category_id: snacks_cat.id,
                 slug: reserved_slug,
                 name: "Reserved #{reserved_slug}"
               }
             },
             headers: sa_headers,
             as: :json
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body.dig("details", "slug")).to be_present
      end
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
        name: "Spec Tobacco Product Name That Must Not Leak",
        supplier_name: "Spec Tobacco Corporate Group",
        summary: "Internal note that must never serialize publicly.",
        new_until: Date.new(2026, 12, 31),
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

    it "enforces brands_tobacco_corporate_compliance, brand_categories CHECK, and enforce_brand_category_compliance trigger at the PostgreSQL layer" do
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
      end.to raise_error(ActiveRecord::StatementInvalid)

      beer_brand = Brand.create!(
        brand_category: beer_cat,
        slug: "db-trigger-beer-brand",
        name: "DB Trigger Beer Brand",
        age_gate_21: true
      )

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          beer_brand.update_columns(age_gate_21: false)
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /regulated category \(beer\) must have age_gate_21 = true/)

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          tobacco_brand.update_columns(is_tobacco_corporate_only: false)
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /tobacco brands must have is_tobacco_corporate_only = true/)

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          beer_cat.update_columns(regulated_category: false)
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /brand_categories_regulated_slugs_locked/)

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          na_cat.update_columns(regulated_category: true)
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /brand_categories_regulated_slugs_locked/)

      # The model keeps the data-only flag in step with the category before the trigger sees it.
      beer_brand.age_gate_21 = false
      expect(beer_brand.save).to be(true)
      expect(beer_brand.reload.age_gate_21).to be(true)
    end

    it "excludes tobacco brands from public search (?q=...) even when include_tobacco=true, while serving corporate-name-only rows on ?category=tobacco and /brands/:slug" do
      get "/api/v1/public/brands", params: { q: "Spec Tobacco", include_tobacco: "true" }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["brands"]).to eq([])

      get "/api/v1/public/brands", params: { category: "tobacco" }
      expect(response).to have_http_status(:ok)
      items = response.parsed_body["brands"]
      corp = items.find { |b| b["id"] == tobacco_brand.id }
      expect(corp).to be_present
      expect(corp["corporate_name"]).to eq("Spec Tobacco Corporate Group")
      expect(corp["name"]).to eq("Spec Tobacco Corporate Group")
      expect(corp["slug"]).to be_nil
      expect(corp["is_tobacco_corporate_only"]).to be(true)
      expect(corp["is_new_arrival"]).to be(false)
      expect(corp).not_to have_key("logo_media")
      expect(corp).not_to have_key("hero_media")
      expect(corp).not_to have_key("summary")
      expect(corp).not_to have_key("tasting_notes")
      expect(corp).not_to have_key("external_url")
      expect(corp).not_to have_key("new_until")
      expect(corp["statutory_notice"]).to include("11 GCA Ch. 6")

      get "/api/v1/public/brands/spec-tobacco-corp-01"
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body.dig("brand", "corporate_name")).to eq("Spec Tobacco Corporate Group")
      expect(body.dig("brand", "name")).to eq("Spec Tobacco Corporate Group")
      expect(body.dig("brand", "slug")).to be_nil
      expect(body.dig("brand", "is_tobacco_corporate_only")).to be(true)
      expect(body.dig("brand", "is_new_arrival")).to be(false)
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

    it "serves alcohol brands as ordinary open listings (logo, summary, detail) with no 21+ fields, while the OG image keeps the open rule" do
      get "/api/v1/public/brands", params: { q: "Spec" }
      expect(response).to have_http_status(:ok)
      brands = response.parsed_body["brands"]

      beer = brands.find { |b| b["slug"] == "spec-gated-beer" }
      expect(beer).to be_present
      expect(beer).not_to have_key("age_gate_21")
      expect(beer.dig("logo_media", "url")).to eq(gated_alcohol_media.public_url)
      expect(beer.dig("hero_media", "url")).to eq(gated_alcohol_media.public_url)
      expect(beer["summary"]).to include("Confidential gated beer summary")
      expect(beer["tasting_notes"]).to eq("Confidential tasting notes.")
      expect(beer["external_url"]).to eq("https://media.shimizu-technology.com/brands/spec-lager")

      open = brands.find { |b| b["slug"] == "spec-open-tea" }
      expect(open).not_to have_key("age_gate_21")
      expect(open["summary"]).to eq("Open refreshment tea for all ages.")
      expect(open.dig("logo_media", "url")).to eq(open_licensed_media.public_url)

      # Search matches an alcohol brand's summary like any other brand's.
      get "/api/v1/public/brands", params: { q: "gated beer summary" }
      expect(response.parsed_body["brands"].map { |b| b["slug"] }).to eq([ "spec-gated-beer" ])

      get "/api/v1/public/brands/spec-gated-beer"
      expect(response).to have_http_status(:ok)
      detail = response.parsed_body
      expect(detail["brand"]).not_to have_key("age_gate_21")
      expect(detail.dig("brand", "summary")).to include("Confidential gated beer summary")
      expect(detail.dig("brand", "logo_media", "url")).to eq(gated_alcohol_media.public_url)
      expect(detail.dig("brand", "hero_media", "url")).to eq(gated_alcohol_media.public_url)
      expect(detail.dig("og", "description")).to eq("Confidential gated beer summary that must not leak on open list.")
      expect(detail.dig("og", "age_restricted")).to be(false)
      # Social unfurls travel beyond the brand pages: no alcohol imagery as og:image.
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

    it "rejects invalid foreign keys, bad URLs and unknown territories with 422 (never 500)" do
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
               external_url: "javascript:alert(1)"
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      details = response.parsed_body["details"]
      expect(details).to include("logo_media_asset", "territory_slugs", "service_market_ids", "external_url")

      post "/api/v1/admin/brands",
           params: {
             brand: {
               brand_category_id: snacks_cat.id,
               slug: "http-url-rejected",
               name: "HTTP URL Rejected",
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
               logo_media_asset_id: placeholder_open_media.id
             }
           },
           headers: sa_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "Public brand detail: division facts and related brands" do
    def beer_brand(slug, name, **attrs)
      Brand.create!(brand_category: beer_cat, slug: slug, name: name, age_gate_21: true, **attrs)
    end

    it "returns the division and up to six related brands from the same division, closest first" do
      # CI's db:prepare seeds the database, seeded beer brands included (one of them featured).
      # Retire every beer brand this example didn't create, inside its transaction, so the
      # ranking is checked against known rows only.
      Brand.where(brand_category_id: beer_cat.id).update_all(active: false)

      lager = beer_brand("spec-rel-lager", "Spec Rel Lager", supplier_name: "Spec Brewing",
                         brand_family_id: "spec-rel", logo_media_asset: gated_alcohol_media,
                         territory_slugs: [ "guam-hq" ])
      # Each tier outranks the next: family, then supplier, then featured, then A to Z, then id.
      family = beer_brand("spec-rel-lager-lime", "Spec Rel Zesty Lime", supplier_name: "Other Brewing",
                          brand_family_id: "spec-rel")
      same_supplier = beer_brand("spec-rel-stout", "Spec Rel Zulu Stout", supplier_name: " spec brewing ")
      # Featured, with the name that sorts last of all, so only the featured tier can put it first.
      featured = beer_brand("spec-rel-featured", "Spec Rel Zzz Featured", supplier_name: "Elsewhere Brewing",
                            featured: true)
      alphabetical = beer_brand("spec-rel-alpha", "Spec Rel Alpha", supplier_name: "Elsewhere Brewing")
      # Same name, so only the id separates them: the earlier row comes first.
      twins = Array.new(3) do |i|
        beer_brand("spec-rel-twin-#{i}", "Spec Rel Twin", supplier_name: "Elsewhere Brewing")
      end
      inactive = beer_brand("spec-rel-inactive", "Spec Rel Retired", active: false)
      other_division = Brand.create!(brand_category: wine_cat, slug: "spec-rel-wine", name: "Spec Rel Wine",
                                     supplier_name: "Spec Brewing", brand_family_id: "spec-rel", age_gate_21: true)

      get "/api/v1/public/brands/#{lager.slug}"
      expect(response).to have_http_status(:ok)
      body = response.parsed_body

      expect(body["division"]).to include(
        "slug" => "beer",
        "name" => beer_cat.name,
        "brand_count" => 8
      )
      expect(body["division"]).to have_key("description")

      related = body["related_brands"]
      expect(related.map { |b| b["slug"] }).to eq([
        family.slug, same_supplier.slug, featured.slug, alphabetical.slug, twins[0].slug, twins[1].slug
      ])
      slugs = related.map { |b| b["slug"] }
      unfeatured = [ alphabetical.slug, twins[0].slug, twins[1].slug ]
      expect(Brand.where(slug: unfeatured).pluck(:name)).to all(be < featured.name)
      expect(unfeatured.map { |slug| slugs.index(slug) }).to all(be > slugs.index(featured.slug))
      expect(related.map { |b| b["slug"] }).not_to include(lager.slug, inactive.slug, other_division.slug, twins[2].slug)
      expect(related.map { |b| b["category_slug"] }.uniq).to eq([ "beer" ])
      expect(related.first.keys).to contain_exactly(
        "id", "slug", "name", "supplier_name", "brand_family_id", "category_slug", "category_name",
        "logo_media", "is_new_arrival"
      )

      # The same request again gives the same order.
      get "/api/v1/public/brands/#{lager.slug}"
      expect(response.parsed_body["related_brands"]).to eq(related)
    end

    it "gives a tobacco listing no related brands and never lists tobacco as related" do
      tobacco = Brand.create!(brand_category: tobacco_cat, slug: "spec-rel-tobacco", name: "Spec Rel Leaf",
                              supplier_name: "Spec Rel Tobacco Group", age_gate_21: true,
                              is_tobacco_corporate_only: true)
      beer = beer_brand("spec-rel-solo", "Spec Rel Solo")

      get "/api/v1/public/brands/#{tobacco.slug}"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["related_brands"]).to eq([])
      expect(response.parsed_body.dig("division", "slug")).to eq("tobacco")

      get "/api/v1/public/brands/#{beer.slug}"
      expect(response.parsed_body["related_brands"].map { |b| b["category_slug"] }).not_to include("tobacco")
    end
  end
end
