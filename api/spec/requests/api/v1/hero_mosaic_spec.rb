require "rails_helper"

# p1.13 open-safe mosaic invariant: the public homepage mosaic never includes media that
# depicts alcohol or tobacco, needs supplier clearance, shows minors, or sits outside the
# open_corporate / archival_corporate scopes. Writes are refused (422) and the public
# endpoint filters again at read time.
RSpec.describe "Hero mosaic API (open-safe invariant)", type: :request do
  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_mosaic_super_admin",
      email: "mosaic-super-admin@example.test",
      full_name: "Synthetic Mosaic Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_mosaic_marketing",
      email: "mosaic-marketing@example.test",
      full_name: "Synthetic Mosaic Marketing"
    )
    LegacyStaffRoles.assign_role!(user, "current-guam-marketing")
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }

  def create_media(key, **attrs)
    MediaAsset.create!(
      {
        object_key: "poc-v1/mosaic-spec/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/poc-v1/mosaic-spec/#{key}.jpg",
        alt_text: "Synthetic #{key} photo",
        license_status: "licensed",
        usage_scope: "archival_corporate"
      }.merge(attrs)
    )
  end

  let!(:harmon) { create_media("harmon-hq", usage_scope: "open_corporate") }
  let!(:founder) { create_media("founder-portrait") }
  let!(:warehouse) { create_media("warehouse-racks", usage_scope: "open_corporate") }

  let(:unsafe_variants) do
    {
      "depicts_alcohol_or_tobacco" => { depicts_alcohol_or_tobacco: true, usage_scope: "archival_corporate" },
      "needs_supplier_clearance" => { needs_supplier_clearance: true },
      "shows_minors" => { shows_minors: true },
      "usage_scope gated_alcohol" => { usage_scope: "gated_alcohol" },
      "usage_scope current_guam" => { usage_scope: "current_guam" }
    }
  end

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  def patch_mosaic(tiles:, target_id: harmon.id, headers: sa_headers)
    patch "/api/v1/admin/homepage",
          params: { hero_mosaic_target_media_id: target_id, hero_mosaic_tiles: tiles },
          as: :json,
          headers: headers
  end

  def public_mosaic
    get "/api/v1/public/site_settings"
    expect(response).to have_http_status(:ok)
    response.parsed_body.dig("site_settings", "hero_mosaic")
  end

  describe "admin writes" do
    it "lets super_admin save an ordered mosaic and target photo, audits it, and serves it publicly" do
      expect do
        patch_mosaic(tiles: [
          { media_asset_id: warehouse.id, focal_point: "50% 40%" },
          { media_asset_id: founder.id }
        ])
      end.to change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:ok)
      body = response.parsed_body["homepage"]
      expect(body["hero_mosaic_target_media_id"]).to eq(harmon.id)
      expect(body["hero_mosaic_tiles"].map { |t| t["media_asset_id"] }).to eq([ warehouse.id, founder.id ])
      expect(body["hero_mosaic_tiles"].first["media_asset"]["mosaic_safe"]).to be(true)
      expect(AuditLog.order(:id).last.metadata_json["updated_fields"]).to include("hero_mosaic_tiles")

      mosaic = public_mosaic
      expect(mosaic["target"]["object_key"]).to eq(harmon.object_key)
      expect(mosaic["tiles"].map { |t| t["object_key"] }).to eq([ warehouse.object_key, founder.object_key ])
      expect(mosaic["tiles"].first["focal_point"]).to eq("50% 40%")
      expect(mosaic["tiles"].first.keys).to contain_exactly("id", "object_key", "url", "alt_text", "focal_point")
    end

    it "refuses staff without ambros.homepage (Current Guam marketing only)" do
      patch_mosaic(tiles: [ { media_asset_id: founder.id } ], headers: marketing_headers)
      expect(response).to have_http_status(:forbidden)
      expect(HeroMosaicTile.count).to eq(0)
    end

    it "returns 422 and changes nothing when any tile breaks the invariant (each flag)" do
      patch_mosaic(tiles: [ { media_asset_id: founder.id } ])
      expect(response).to have_http_status(:ok)

      unsafe_variants.each do |label, attrs|
        unsafe = create_media("unsafe-tile-#{label.parameterize}", **attrs)

        patch_mosaic(tiles: [ { media_asset_id: warehouse.id }, { media_asset_id: unsafe.id } ])

        expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{label}"
        expect(response.parsed_body["error"]).to eq("validation_failed")
        expect(HeroMosaicTile.pluck(:media_asset_id)).to eq([ founder.id ]), "mosaic changed for #{label}"
      end
    end

    it "returns 422 when the hero target photo breaks the invariant (each flag)" do
      unsafe_variants.each do |label, attrs|
        unsafe = create_media("unsafe-target-#{label.parameterize}", **attrs)

        patch_mosaic(tiles: [ { media_asset_id: founder.id } ], target_id: unsafe.id)

        expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{label}"
        expect(response.parsed_body["details"].keys).to include("hero_mosaic_target_media")
        expect(SiteSetting.current.hero_mosaic_target_media_id).to be_nil
        expect(HeroMosaicTile.count).to eq(0)
      end
    end

    it "returns 422 for duplicate, missing, or malformed tiles" do
      patch_mosaic(tiles: [ { media_asset_id: founder.id }, { media_asset_id: founder.id } ])
      expect(response).to have_http_status(:unprocessable_content)

      patch_mosaic(tiles: [ { media_asset_id: 999_999 } ])
      expect(response).to have_http_status(:unprocessable_content)

      patch_mosaic(tiles: [ { media_asset_id: founder.id, focal_point: "left top" } ])
      expect(response).to have_http_status(:unprocessable_content)

      expect(HeroMosaicTile.count).to eq(0)
    end

    it "lets marketing add shows_minors when creating media, and filters the mosaic picker" do
      post "/api/v1/admin/media_assets",
           params: {
             object_key: "poc-v1/mosaic-spec/school-visit.jpg",
             alt_text: "Synthetic school visit",
             license_status: "licensed",
             usage_scope: "open_corporate",
             shows_minors: true
           },
           as: :json,
           headers: marketing_headers
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("media_asset", "shows_minors")).to be(true)
      expect(response.parsed_body.dig("media_asset", "mosaic_safe")).to be(false)

      get "/api/v1/admin/media_assets", params: { eligible_for: "mosaic" }, headers: marketing_headers
      keys = response.parsed_body["media_assets"].map { |m| m["object_key"] }
      expect(keys).to include(founder.object_key, warehouse.object_key)
      expect(keys).not_to include("poc-v1/mosaic-spec/school-visit.jpg")
    end
  end

  describe "read-time filter on GET /api/v1/public/site_settings" do
    before do
      patch_mosaic(tiles: [ { media_asset_id: warehouse.id }, { media_asset_id: founder.id } ])
      expect(response).to have_http_status(:ok)
    end

    {
      "depicts_alcohol_or_tobacco" => { depicts_alcohol_or_tobacco: true },
      "needs_supplier_clearance" => { needs_supplier_clearance: true },
      "shows_minors" => { shows_minors: true },
      "usage_scope gated_alcohol" => { usage_scope: "gated_alcohol" },
      "usage_scope current_guam" => { usage_scope: "current_guam" }
    }.each do |label, attrs|
      it "refuses flagging an attached tile #{label}, and drops one flagged behind the model's back" do
        expect(public_mosaic["tiles"].map { |t| t["id"] }).to eq([ warehouse.id, founder.id ])

        patch "/api/v1/admin/media_assets/#{founder.id}", params: attrs, as: :json, headers: marketing_headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["message"]).to include("Homepage: mosaic tile uses this photo")
        expect(public_mosaic["tiles"].map { |t| t["id"] }).to eq([ warehouse.id, founder.id ])

        founder.update_columns(attrs)

        expect(public_mosaic["tiles"].map { |t| t["id"] }).to eq([ warehouse.id ])
        # The tile row stays, so clearing the flag brings the photo back without re-editing the list.
        expect(HeroMosaicTile.pluck(:media_asset_id)).to include(founder.id)
      end
    end

    it "drops the target photo at read time when it is flagged later" do
      harmon.update_columns(shows_minors: true)
      expect(public_mosaic["target"]).to be_nil
      expect(public_mosaic["tiles"].size).to eq(2)
    end

    it "filters even rows written behind the model's back (raw SQL)" do
      HeroMosaicTile.where(media_asset_id: warehouse.id).update_all(updated_at: Time.current)
      MediaAsset.where(id: warehouse.id).update_all(needs_supplier_clearance: true)
      expect(public_mosaic["tiles"].map { |t| t["id"] }).to eq([ founder.id ])
    end

    it "drops unlicensed photos in production mode" do
      founder.update_columns(license_status: "needs_rights")
      allow(PlatformMode).to receive(:current).and_return("production")
      expect(public_mosaic["tiles"].map { |t| t["id"] }).to eq([ warehouse.id ])
    end
  end
end
