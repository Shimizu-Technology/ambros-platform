require "rails_helper"

# p1.13 rework: every photo or crest the homepage owns (mosaic tiles, hero photo, brands door,
# team band, company crests) goes through MediaAsset#open_page_safe?. Writes are refused, the
# public payloads filter at read time, and only the hero target enters the static build.
RSpec.describe "Open-page media slots (open-safe rule)", type: :request do
  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_open_page_super_admin",
      email: "open-page-super-admin@example.test",
      full_name: "Synthetic Open Page Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end
  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_open_page_marketing",
      email: "open-page-marketing@example.test",
      full_name: "Synthetic Open Page Marketing"
    )
    LegacyStaffRoles.assign!(user, "marketing")
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }

  def create_media(key, **attrs)
    MediaAsset.create!(
      {
        object_key: "poc-v1/open-page-spec/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/poc-v1/open-page-spec/#{key}.jpg",
        alt_text: "Synthetic #{key} photo",
        license_status: "licensed",
        usage_scope: "open_corporate"
      }.merge(attrs)
    )
  end

  let!(:racks) { create_media("racks") }
  let!(:team) { create_media("team") }
  let!(:founder) { create_media("founder", usage_scope: "archival_corporate") }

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

  def public_settings
    get "/api/v1/public/site_settings"
    expect(response).to have_http_status(:ok)
    response.parsed_body["site_settings"]
  end

  describe "brands door and team photo slots" do
    it "saves safe photos and serves them publicly" do
      patch "/api/v1/admin/homepage",
            params: { brands_door_media_id: racks.id, team_media_id: team.id },
            as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["homepage"]
      expect(body["brands_door_media_id"]).to eq(racks.id)
      expect(body.dig("team_media", "open_page_safe")).to be(true)

      settings = public_settings
      expect(settings.dig("brands_door_media", "object_key")).to eq(racks.object_key)
      expect(settings.dig("team_media", "object_key")).to eq(team.object_key)
    end

    %w[brands_door_media_id team_media_id].each do |slot|
      it "returns 422 for every unsafe flag on #{slot}" do
        unsafe_variants.each do |label, attrs|
          unsafe = create_media("unsafe-#{slot}-#{label.parameterize}", **attrs)
          patch "/api/v1/admin/homepage", params: { slot => unsafe.id }, as: :json, headers: sa_headers
          expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{slot} #{label}"
          expect(SiteSetting.current.public_send(slot)).to be_nil
        end
      end
    end

    it "drops a slot photo at read time once it is flagged, and unrelated saves still succeed" do
      patch "/api/v1/admin/homepage",
            params: { brands_door_media_id: racks.id, team_media_id: team.id },
            as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)

      # The attachment guard refuses flagging an attached photo through the admin...
      patch "/api/v1/admin/media_assets/#{team.id}", params: { shows_minors: true }, as: :json, headers: marketing_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("Homepage: team photo uses this photo, and it may show someone under 21")
      # ...and the read-time filter still hides one flagged behind the model's back.
      team.update_columns(shows_minors: true)

      settings = public_settings
      expect(settings["team_media"]).to be_nil
      expect(settings.dig("brands_door_media", "object_key")).to eq(racks.object_key)

      # Editing the footer must not fail because an attached photo was flagged later.
      patch "/api/v1/admin/homepage", params: { footer_greeting: "Håfa adai, Guam." }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(SiteSetting.current.team_media_id).to eq(team.id)
    end
  end

  describe "hero target" do
    it "returns target null (never a built-in fallback) when the target is flagged and there are no tiles" do
      patch "/api/v1/admin/homepage",
            params: { hero_mosaic_target_media_id: racks.id, hero_mosaic_tiles: [] },
            as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
      # The attachment guard refuses this edit now; write behind it to test the read-time filter.
      racks.update_columns(needs_supplier_clearance: true)

      mosaic = public_settings["hero_mosaic"]
      expect(mosaic).to eq("target" => nil, "tiles" => [])
    end
  end

  describe "company crests on /api/v1/public/branches" do
    it "serves a crest only while it passes the open-page rule" do
      branch = Branch.find_or_create_by!(slug: "saipan-marpac") do |b|
        b.name = "MarPac Inc. · Saipan"
        b.territory_code = "MP"
        b.timezone = "Pacific/Guam"
      end
      crest = create_media("marpac-crest")
      branch.update!(crest_media: crest)

      get "/api/v1/public/branches"
      row = response.parsed_body["branches"].find { |b| b["slug"] == "saipan-marpac" }
      expect(row.dig("crest_media", "object_key")).to eq(crest.object_key)

      # The attachment guard refuses this edit now; write behind it to test the read-time filter.
      crest.update_columns(needs_supplier_clearance: true)
      get "/api/v1/public/branches"
      row = response.parsed_body["branches"].find { |b| b["slug"] == "saipan-marpac" }
      expect(row["crest_media"]).to be_nil
    end
  end

  describe "company crest writes (admin PATCH /admin/branches/:id)" do
    let!(:branch) do
      Branch.find_or_create_by!(slug: "palau-shimbros") do |b|
        b.name = "Shimbros International · Palau"
        b.territory_code = "PW"
        b.timezone = "Pacific/Palau"
      end
    end

    it "returns 422 for every unsafe flag and keeps a safe crest" do
      safe = create_media("shimbros-crest")
      patch "/api/v1/admin/branches/#{branch.id}", params: { crest_media_id: safe.id }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)

      unsafe_variants.each do |label, attrs|
        unsafe = create_media("unsafe-crest-#{label.parameterize}", **attrs)
        patch "/api/v1/admin/branches/#{branch.id}", params: { crest_media_id: unsafe.id }, as: :json, headers: sa_headers
        expect(response).to have_http_status(:unprocessable_content), "expected 422 for crest #{label}"
        expect(branch.reload.crest_media_id).to eq(safe.id)
      end
    end

    it "still lets an unrelated branch edit save after the attached crest is flagged" do
      crest = create_media("palau-crest")
      branch.update!(crest_media: crest)
      # The attachment guard refuses this edit now; write behind it to test the read-time filter.
      crest.update_columns(shows_minors: true)

      patch "/api/v1/admin/branches/#{branch.id}", params: { phone: "+1 680-000-0000" }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)

      get "/api/v1/public/branches"
      row = response.parsed_body["branches"].find { |b| b["slug"] == "palau-shimbros" }
      expect(row["crest_media"]).to be_nil
    end
  end

  describe "malformed mosaic payloads" do
    before do
      patch "/api/v1/admin/homepage",
            params: { hero_mosaic_tiles: [ { media_asset_id: founder.id } ] },
            as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
    end

    [ false, "founder", [ "founder" ], [ 1 ], { media_asset_id: 1 } ].each do |bad|
      it "returns 422 and keeps the saved tiles for #{bad.inspect}" do
        patch "/api/v1/admin/homepage", params: { hero_mosaic_tiles: bad }, as: :json, headers: sa_headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(HeroMosaicTile.pluck(:media_asset_id)).to eq([ founder.id ])
      end
    end

    it "clears the list with an explicit empty array" do
      patch "/api/v1/admin/homepage", params: { hero_mosaic_tiles: [] }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(HeroMosaicTile.count).to eq(0)
    end

    it "locks the singleton row for the whole replacement" do
      expect_any_instance_of(SiteSetting).to receive(:lock!).and_call_original
      patch "/api/v1/admin/homepage",
            params: { hero_mosaic_tiles: [ { media_asset_id: racks.id } ] },
            as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
    end
  end

  describe "static rebuild (prerendered hero) on open-page changes" do
    before { allow(NetlifyRebuildHookService).to receive(:trigger_debounced) }

    it "rebuilds for hero selection, URL, alt text and removal, including a foreign-key clear" do
      SiteSetting.current.update!(hero_mosaic_target_media: racks)
      expect(NetlifyRebuildHookService).to have_received(:trigger_debounced).with(reason: "SiteSetting").once
      racks.update!(alt_text: "New synthetic hero")
      racks.update!(public_url: racks.public_url.sub("racks.jpg", "racks-2.jpg"))
      racks.destroy!
      expect(SiteSetting.current.hero_mosaic_target_media_id).to be_nil
      expect(NetlifyRebuildHookService).to have_received(:trigger_debounced).with(reason: "MediaAsset").exactly(3).times
    end

    it "ignores unrelated photos and edits that leave the selected photo unchanged" do
      SiteSetting.current.update!(hero_mosaic_target_media: racks)
      team.update!(shows_minors: true, alt_text: "New team photo")
      team.destroy!
      racks.update!(credit: "Synthetic credit", usage_scope: "archival_corporate", license_status: "ambros_official")
      expect(NetlifyRebuildHookService).not_to have_received(:trigger_debounced).with(reason: "MediaAsset")
    end

    it "rebuilds when the target becomes eligible after its public payload was withheld" do
      SiteSetting.current.update!(hero_mosaic_target_media: racks)
      racks.update_column(:shows_minors, true)
      racks.update!(shows_minors: false)
      expect(NetlifyRebuildHookService).to have_received(:trigger_debounced).with(reason: "MediaAsset").once
    end

    context "with production hero media" do
      before do
        allow(ENV).to receive(:[]).and_call_original
        allow(ENV).to receive(:[]).with("PLATFORM_MODE").and_return("production")
        allow(ENV).to receive(:[]).with("MEDIA_CDN_BASE_URL").and_return("https://media.example.test")
        racks.update!(public_url: nil)
        SiteSetting.current.update!(hero_mosaic_target_media: racks)
      end

      it "rebuilds for an object-key replacement when the CDN supplies the URL" do
        racks.update!(object_key: "poc-v1/open-page-spec/replacement.jpg")
        expect(racks.open_page_payload[:url]).to eq("https://media.example.test/poc-v1/open-page-spec/replacement.jpg")
        expect(NetlifyRebuildHookService).to have_received(:trigger_debounced).with(reason: "MediaAsset").once
      end

      it "rebuilds when a placeholder becomes licensed but not for another cleared license" do
        racks.update_column(:license_status, "placeholder")
        expect(racks.open_page_payload).to be_nil
        racks.update!(license_status: "licensed")
        expect(NetlifyRebuildHookService).to have_received(:trigger_debounced).with(reason: "MediaAsset").once
        racks.update!(license_status: "ambros_official")
        expect(NetlifyRebuildHookService).to have_received(:trigger_debounced).with(reason: "MediaAsset").once
      end

      it "does not rebuild when a withheld target is destroyed" do
        racks.update_column(:license_status, "placeholder")
        racks.destroy!
        expect(NetlifyRebuildHookService).not_to have_received(:trigger_debounced).with(reason: "MediaAsset")
      end
    end

    it "never enqueues a mosaic rebuild for a save that rolls back" do
      unsafe = create_media("rollback-kids", shows_minors: true)
      patch "/api/v1/admin/homepage",
            params: { hero_mosaic_tiles: [ { media_asset_id: founder.id }, { media_asset_id: unsafe.id } ] },
            as: :json, headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(NetlifyRebuildHookService).not_to have_received(:trigger_debounced).with(reason: "HeroMosaicTile")
    end

    it "does not rebuild for adding or clearing live mosaic tiles" do
      HeroMosaicTile.replace_all!([ { media_asset: founder } ])
      patch "/api/v1/admin/homepage", params: { hero_mosaic_tiles: [] }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(NetlifyRebuildHookService).not_to have_received(:trigger_debounced)
    end
  end
end
