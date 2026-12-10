require "rails_helper"

# The media library endpoints (slice M1): list and search, the per-slot picker, editing answers,
# "Where it's used" and archive, with the media.rights rule and plain-language errors.
RSpec.describe "Admin media library", type: :request do
  let!(:guam) { Branch.create!(slug: "spec-lib-guam", name: "Synthetic Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "spec-lib-saipan", name: "Synthetic Saipan", territory_code: "MP", timezone: "Pacific/Saipan") }
  let(:owner) { staff_with_roles!("owner") }
  let(:site_editor) { staff_with_roles!("ambros-site-editor") }
  let(:marketing) { staff_with_roles!("current-guam-marketing") }
  let(:island_manager) { staff_with_roles!([ "island-manager", { branch: guam } ]) }
  let(:hr) { staff_with_roles!("hr") }

  let!(:harbor) { photo("harbor", alt_text: "Synthetic harbor at dawn", credit: "Synthetic Studio") }
  let!(:crate) { photo("crate", alt_text: "Synthetic supplier crate", needs_supplier_clearance: true, license_status: "needs_rights") }
  let!(:lager_shot) { photo("lager-shot", alt_text: "Synthetic lager pour", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true) }
  let!(:pending_photo) { photo("pending", alt_text: "Synthetic still processing", status: "processing") }
  let!(:old_photo) { photo("old", alt_text: "Synthetic archived", status: "archived") }

  before { configure_test_clerk_jwks! }

  def photo(key, **attrs)
    MediaAsset.create!({ object_key: "media/2026/spec-lib-#{key}-large.webp", license_status: "licensed", usage_scope: "open_corporate",
                         variants: { "thumb" => "media/2026/spec-lib-#{key}-thumb.webp" } }.merge(attrs))
  end

  def ids
    response.parsed_body["media_assets"].map { |asset| asset["id"] }
  end

  describe "GET index (library list and search)" do
    it "lists finished photos by default, newest first, with search, filters and other statuses on request" do
      get "/api/v1/admin/media_assets", headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)
      expect(ids).to eq([ lager_shot, crate, harbor ].map(&:id))
      expect(response.parsed_body["meta"]).to eq("page" => 1, "per_page" => 3, "total" => 3)
      get "/api/v1/admin/media_assets", params: { status: "processing" }, headers: staff_headers(site_editor)
      expect(ids).to eq([ pending_photo.id ])
      get "/api/v1/admin/media_assets", params: { status: "all" }, headers: staff_headers(site_editor)
      expect(ids).to eq([ old_photo, pending_photo, lager_shot, crate, harbor ].map(&:id))

      get "/api/v1/admin/media_assets", params: { q: "studio" }, headers: staff_headers(site_editor)
      expect(ids).to eq([ harbor.id ])
      get "/api/v1/admin/media_assets", params: { waiting_on_supplier: true }, headers: staff_headers(site_editor)
      expect(ids).to eq([ crate.id ])
      get "/api/v1/admin/media_assets", params: { not_cleared: true }, headers: staff_headers(site_editor)
      expect(ids).to eq([ crate.id ])
      get "/api/v1/admin/media_assets", params: { status: "archived" }, headers: staff_headers(site_editor)
      expect(ids).to eq([ old_photo.id ])
      get "/api/v1/admin/media_assets", params: { per_page: 2, page: 2 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ harbor.id ])
    end

    it "caps the unpaged list, and says how many exist" do
      stub_const("Api::V1::Admin::MediaAssetsController::LIBRARY_UNPAGED_MAX", 2)
      get "/api/v1/admin/media_assets", headers: staff_headers(site_editor)
      expect(ids.size).to eq(2)
      expect(response.parsed_body["meta"]).to include("total" => 3, "per_page" => 2)
    end

    it "leaves photos that may show minors out of the open-corporate list" do
      minors = photo("minors", alt_text: "Synthetic school visit", shows_minors: true)
      expect(MediaAsset.open_corporate_eligible).not_to include(minors)
      get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }, headers: staff_headers(site_editor)
      expect(ids).not_to include(minors.id)
      expect(ids).to include(harbor.id)
    end

    it "keeps the existing screens' eligible_for lists to finished photos" do
      get "/api/v1/admin/media_assets", params: { eligible_for: "open_page" }, headers: staff_headers(site_editor)
      expect(ids).to contain_exactly(harbor.id)
      get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }, headers: staff_headers(site_editor)
      expect(ids).to contain_exactly(harbor.id, crate.id)
    end

    it "is for people with the media library permission" do
      get "/api/v1/admin/media_assets", headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to eq("You don't have access to the media library.")
    end
  end

  describe "GET picker (one slot's photos, for anyone who manages that section)" do
    around do |example|
      previous = ENV["MEDIA_CDN_BASE_URL"]
      ENV["MEDIA_CDN_BASE_URL"] = "https://media.example.test"
      example.run
    ensure
      ENV["MEDIA_CDN_BASE_URL"] = previous
    end

    it "gives an island manager their island crest's photos with thumbnails, eligible first, the rest with reasons" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "island_crest", branch_id: guam.id }, headers: staff_headers(island_manager)

      expect(response).to have_http_status(:ok)
      options = response.parsed_body["options"]
      # Outside the library, the photos that don't fit are limited to ones this slot could ever
      # take: no alcohol-brand or Current Guam creative.
      expect(options.map { |o| o["id"] }).to eq([ harbor.id, crate.id ])
      expect(options.first).to include("eligible" => true, "reasons" => [], "thumb_url" => "https://media.example.test/media/2026/spec-lib-harbor-thumb.webp")
      expect(options.find { |o| o["id"] == crate.id }["reasons"]).to eq([ "It's waiting on supplier approval." ])
    end

    it "shows a library viewer every finished photo, with reasons for the ones that don't fit" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "island_crest", branch_id: guam.id }, headers: staff_headers(site_editor)
      options = response.parsed_body["options"]
      expect(options.map { |o| o["id"] }).to eq([ harbor.id, lager_shot.id, crate.id ])
      expect(options.find { |o| o["id"] == lager_shot.id }["reasons"])
        .to eq([ "It's marked for alcohol brand photos, not open pages.", "It shows alcohol or tobacco." ])
    end

    it "shows staff outside the library their own uploads even when they don't fit" do
      own = photo("own-gated", alt_text: "Synthetic own upload", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true,
                               uploaded_by_staff_user: island_manager)
      get "/api/v1/admin/media_assets/picker", params: { slot: "island_crest", branch_id: guam.id }, headers: staff_headers(island_manager)
      expect(response.parsed_body["options"].map { |o| o["id"] }).to include(own.id)
      expect(response.parsed_body["options"].map { |o| o["id"] }).not_to include(lager_shot.id)
    end

    it "lists eligible photos first even when the limit is smaller than the library" do
      stub_const("Api::V1::Admin::MediaAssetsController::PICKER_LIMIT", 2)
      stub_const("Api::V1::Admin::MediaAssetsController::PICKER_INELIGIBLE_LIMIT", 0)
      3.times { |n| photo("crowd-#{n}", alt_text: "Synthetic crowd #{n}", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true) }
      get "/api/v1/admin/media_assets/picker", params: { slot: "island_crest", branch_id: guam.id }, headers: staff_headers(site_editor)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).to eq([ harbor.id ])
    end

    it "keeps island managers to their own island and their own sections" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "island_hero", branch_id: saipan.id }, headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to eq("You can't choose photos for island main photos.")
      get "/api/v1/admin/media_assets/picker", params: { slot: "homepage" }, headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)
    end

    it "keeps read-only staff out, and serves open and 21+ event pickers to events staff" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "homepage" }, headers: staff_headers(staff_with_roles!("read-only"))
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to eq("You can't choose photos for the homepage.")

      events = staff_with_roles!(custom_role!("Spec events picker", "current.events" => "manage"))
      get "/api/v1/admin/media_assets/picker", params: { slot: "event" }, headers: staff_headers(events)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).to contain_exactly(harbor.id, crate.id)
      get "/api/v1/admin/media_assets/picker", params: { slot: "event_21" }, headers: staff_headers(events)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).to contain_exactly(harbor.id, crate.id, lager_shot.id)
    end

    it "keeps HR out, and follows a custom role" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "reward_item" }, headers: staff_headers(hr)
      expect(response).to have_http_status(:forbidden)

      shop = staff_with_roles!(custom_role!("Spec shop editor", "current.rewards_catalog" => "manage"))
      get "/api/v1/admin/media_assets/picker", params: { slot: "reward_item" }, headers: staff_headers(shop)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).to contain_exactly(harbor.id, crate.id, lager_shot.id)
    end

    it "uses the brand's own rule and needs the brand" do
      lager = reward_brand(slug: "spec-lib-lager", category_slug: "beer")
      get "/api/v1/admin/media_assets/picker", params: { slot: "brand", brand_id: lager.id }, headers: staff_headers(owner)
      eligible = response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }
      expect(eligible).to include(lager_shot.id, harbor.id)

      get "/api/v1/admin/media_assets/picker", params: { slot: "brand" }, headers: staff_headers(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Choose the brand first.")
      get "/api/v1/admin/media_assets/picker", params: { slot: "everywhere" }, headers: staff_headers(owner)
      expect(response.parsed_body["message"]).to eq("That photo spot doesn't exist.")
    end
  end

  describe "PATCH update (alt text, answers, focal point)" do
    it "saves alt text, focal point and credit, and records it" do
      patch "/api/v1/admin/media_assets/#{harbor.id}", params: { alt_text: "Synthetic harbor, wider", focal_point: "30% 70%", credit: "Synthetic Co" },
                                                       as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)
      expect(harbor.reload).to have_attributes(alt_text: "Synthetic harbor, wider", focal_point: "30% 70%", credit: "Synthetic Co")
      expect(AuditLog.where(action: "media_asset.updated").last.metadata_json["updated_fields"]).to eq(%w[alt_text credit focal_point])

      patch "/api/v1/admin/media_assets/#{harbor.id}", params: { focal_point: "middle" }, as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Set the focus point as two percentages, like \"50% 40%\".")
    end

    it "lets only the Owner and marketing leads clear a photo for the live site" do
      patch "/api/v1/admin/media_assets/#{crate.id}", params: { license_status: "licensed" }, as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("media_rights_required")
      patch "/api/v1/admin/media_assets/#{crate.id}", params: { needs_supplier_clearance: false }, as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(crate.reload).to have_attributes(license_status: "needs_rights", needs_supplier_clearance: true)

      # Anyone with the library can make a photo less cleared.
      patch "/api/v1/admin/media_assets/#{harbor.id}", params: { needs_supplier_clearance: true }, as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)

      patch "/api/v1/admin/media_assets/#{crate.id}", params: { license_status: "licensed", needs_supplier_clearance: false },
                                                      as: :json, headers: staff_headers(marketing)
      expect(response).to have_http_status(:ok)
      patch "/api/v1/admin/media_assets/#{harbor.id}", params: { needs_supplier_clearance: false }, as: :json, headers: staff_headers(owner)
      expect(response).to have_http_status(:ok)
    end

    it "doesn't let trailing spaces slip a cleared license past the rights check" do
      patch "/api/v1/admin/media_assets/#{crate.id}", params: { license_status: "licensed " }, as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(crate.reload.license_status).to eq("needs_rights")

      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-sneaky.jpg", alt_text: "Synthetic", license_status: " ambros_official" },
                                         as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(MediaAsset.where(object_key: "media/2026/spec-lib-sneaky.jpg")).to be_empty
    end

    it "applies the same rule to the developer create path" do
      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-new.jpg", alt_text: "Synthetic", license_status: "ambros_official" },
                                         as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-new.jpg", alt_text: "Synthetic", license_status: "placeholder" },
                                         as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:created)
    end
  end

  describe "the public homepage then/now photos" do
    around do |example|
      previous = ENV["MEDIA_CDN_BASE_URL"]
      ENV["MEDIA_CDN_BASE_URL"] = "https://media.example.test"
      example.run
    ensure
      ENV["MEDIA_CDN_BASE_URL"] = previous
    end

    it "serves them by the homepage's open-page rule, so a supplier-pending photo stays off" do
      SiteSetting.current.update!(hero_then_media: harbor)
      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "hero_then_media", "id")).to eq(harbor.id)

      harbor.update_columns(needs_supplier_clearance: true) # flagged behind the model
      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "hero_then_media")).to be_nil
    end
  end

  describe "usages and archive" do
    before do
      SiteSetting.current.update!(team_media: harbor)
      guam.update!(hero_media: harbor)
    end

    it "says where a photo is used, in words" do
      get "/api/v1/admin/media_assets/#{harbor.id}/usages", headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["usages"]).to contain_exactly(
        include("label" => "Homepage: team photo", "section" => "homepage", "slot" => "homepage", "allowed" => true),
        include("label" => "Island: Synthetic Guam (main photo)", "section" => "branches", "record_id" => guam.id, "allowed" => true)
      )
      get "/api/v1/admin/media_assets/#{harbor.id}", headers: staff_headers(site_editor)
      expect(response.parsed_body["usages"].size).to eq(2)
      expect(response.parsed_body.dig("media_asset", "credit")).to eq("Synthetic Studio")
    end

    it "refuses to archive a photo in use and names the places, then archives an unused one" do
      post "/api/v1/admin/media_assets/#{harbor.id}/archive", headers: staff_headers(site_editor)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["message"]).to eq(
        "This photo is still used in 2 places: Homepage: team photo; Island: Synthetic Guam (main photo). " \
        "Choose a different photo there first, then archive it."
      )
      expect(harbor.reload.status).to eq("ready")

      post "/api/v1/admin/media_assets/#{crate.id}/archive", headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)
      expect(crate.reload).to have_attributes(status: "archived", archived_at: be_present)
      expect(AuditLog.where(action: "media_asset.archived").last.target_id).to eq(crate.id.to_s)

      get "/api/v1/admin/media_assets/picker", params: { slot: "homepage" }, headers: staff_headers(site_editor)
      expect(response.parsed_body["options"].map { |o| o["id"] }).not_to include(crate.id)
      post "/api/v1/admin/media_assets/#{crate.id}/archive", headers: staff_headers(site_editor)
      expect(response.parsed_body["message"]).to eq("This photo is already archived.")
    end

    it "keeps usages and archive to the library permission" do
      get "/api/v1/admin/media_assets/#{harbor.id}/usages", headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)
      read_only = staff_with_roles!("read-only")
      get "/api/v1/admin/media_assets/#{harbor.id}/usages", headers: staff_headers(read_only)
      expect(response).to have_http_status(:ok)
      post "/api/v1/admin/media_assets/#{crate.id}/archive", headers: staff_headers(read_only)
      expect(response).to have_http_status(:forbidden)
    end
  end
end
