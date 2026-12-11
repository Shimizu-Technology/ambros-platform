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

    it "is for people with the media library permission, or a photo spot to upload into" do
      get "/api/v1/admin/media_assets", headers: staff_headers(hr)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to eq("You don't have access to the media library.")
    end

    # Slice M2: the Photos screen's filters and what it may offer.
    it "filters by where a photo can be used, alcohol, supplier, rights and uploader" do
      mine = photo("mine", alt_text: "Synthetic my upload", uploaded_by_staff_user: site_editor)
      get "/api/v1/admin/media_assets", params: { place: "homepage", page: 1 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ mine.id, harbor.id ])
      get "/api/v1/admin/media_assets", params: { place: "brand_alcohol", page: 1 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ mine.id, lager_shot.id, crate.id, harbor.id ])
      get "/api/v1/admin/media_assets", params: { shows_alcohol: true, page: 1 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ lager_shot.id ])
      get "/api/v1/admin/media_assets", params: { mine: true, page: 1 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ mine.id ])
      get "/api/v1/admin/media_assets", params: { status: "current", page: 1 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ mine, pending_photo, lager_shot, crate, harbor ].map(&:id))

      # Not cleared for the live site: rights not cleared, or still waiting on the supplier.
      harbor.update!(needs_supplier_clearance: true)
      get "/api/v1/admin/media_assets", params: { not_cleared: true, page: 1 }, headers: staff_headers(site_editor)
      expect(ids).to eq([ crate.id, harbor.id ])
      expect(response.parsed_body["media_assets"].map { |a| a["cleared_for_live"] }).to eq([ false, false ])
    end

    it "says what the screen may offer: library, management, clearing and upload spots" do
      get "/api/v1/admin/media_assets", params: { page: 1 }, headers: staff_headers(site_editor)
      expect(response.parsed_body["access"]).to include(
        "view_library" => true, "manage_library" => true, "clear_rights" => false, "can_upload" => true, "upload_slots" => []
      )
      expect(response.parsed_body.dig("access", "places").map { |p| p["label"] })
        .to include("Homepage", "Beer, wine and liquor brand pages", "Other brand pages", "Rewards item")

      get "/api/v1/admin/media_assets", params: { page: 1 }, headers: staff_headers(marketing)
      expect(response.parsed_body["access"]).to include("manage_library" => true, "clear_rights" => true)

      get "/api/v1/admin/media_assets", params: { page: 1 }, headers: staff_headers(staff_with_roles!("read-only"))
      expect(response.parsed_body["access"]).to include("view_library" => true, "manage_library" => false, "can_upload" => false)
    end

    it "shows staff outside the library only their own uploads, with the spots they can upload into" do
      own = photo("island-own", alt_text: "Synthetic island upload", uploaded_by_staff_user: island_manager)
      get "/api/v1/admin/media_assets", params: { status: "all", page: 1 }, headers: staff_headers(island_manager)
      expect(response).to have_http_status(:ok)
      expect(ids).to eq([ own.id ])
      expect(response.parsed_body["access"]).to include("view_library" => false, "manage_library" => false, "can_upload" => true)
      expect(response.parsed_body.dig("access", "upload_slots")).to eq([
        { "key" => "island_hero", "label" => "Island main photo", "branches" => [ { "id" => guam.id, "name" => "Synthetic Guam" } ] },
        { "key" => "island_crest", "label" => "Island crest", "branches" => [ { "id" => guam.id, "name" => "Synthetic Guam" } ] }
      ])

      # The existing screens' eligible_for lists (everyone's photos) stay with the library.
      get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }, headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/admin/media_assets/#{own.id}", headers: staff_headers(island_manager)
      expect(response).to have_http_status(:ok)
      get "/api/v1/admin/media_assets/#{harbor.id}", headers: staff_headers(island_manager)
      expect(response).to have_http_status(:not_found)
      expect(response.parsed_body["message"]).to eq("That photo doesn't exist.")
      patch "/api/v1/admin/media_assets/#{own.id}", params: { alt_text: "Synthetic edit" }, as: :json, headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)
      post "/api/v1/admin/media_assets/#{own.id}/archive", headers: staff_headers(island_manager)
      expect(response).to have_http_status(:forbidden)
    end

    it "keeps an island manager to their own uploads through every filter, search and page" do
      own_clear = photo("island-clear", alt_text: "Synthetic island dock", uploaded_by_staff_user: island_manager)
      own_pending = photo("island-pending", alt_text: "Synthetic island supplier box", needs_supplier_clearance: true,
                                            uploaded_by_staff_user: island_manager)
      others = [ harbor, crate, lager_shot ].map(&:id)
      headers = staff_headers(island_manager)

      get "/api/v1/admin/media_assets", params: { not_cleared: true, page: 1 }, headers: headers
      expect(ids).to eq([ own_pending.id ]) # crate is not cleared too, but someone else's
      get "/api/v1/admin/media_assets", params: { place: "homepage", page: 1 }, headers: headers
      expect(ids).to eq([ own_clear.id ]) # harbor fits the homepage, but isn't theirs
      get "/api/v1/admin/media_assets", params: { q: "synthetic", page: 1 }, headers: headers
      expect(ids).to eq([ own_pending.id, own_clear.id ])
      get "/api/v1/admin/media_assets", params: { q: "harbor", page: 1 }, headers: headers
      expect(ids).to eq([])
      get "/api/v1/admin/media_assets", params: { mine: false, status: "all", per_page: 1, page: 2 }, headers: headers
      expect(ids).to eq([ own_clear.id ])
      expect(response.parsed_body["meta"]).to include("total" => 2)
      expect(ids & others).to be_empty

      get "/api/v1/admin/media_assets", params: { eligible_for: "open_page" }, headers: headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to eq("You don't have access to the media library.")

      guam.update!(hero_media: own_clear)
      get "/api/v1/admin/media_assets/#{own_clear.id}/usages", headers: headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["usages"].map { |u| u["label"] }).to eq([ "Island: Synthetic Guam (main photo)" ])
      get "/api/v1/admin/media_assets/#{crate.id}/usages", headers: headers
      expect(response).to have_http_status(:not_found)
    end

    it "opens the Photos screen for library staff and slot uploaders only" do
      get "/api/v1/admin/me", headers: staff_headers(island_manager)
      expect(response.parsed_body["permitted_sections"]).to include("media")
      get "/api/v1/admin/me", headers: staff_headers(staff_with_roles!("read-only"))
      expect(response.parsed_body["permitted_sections"]).to include("media")
      get "/api/v1/admin/me", headers: staff_headers(hr)
      expect(response.parsed_body["permitted_sections"]).not_to include("media")
    end
  end

  describe "GET show (Can be used on)" do
    it "lists every place, with a tick or the plain reasons" do
      get "/api/v1/admin/media_assets/#{lager_shot.id}", headers: staff_headers(site_editor)
      places = response.parsed_body["can_be_used_on"].index_by { |p| p["key"] }
      expect(places["homepage"]).to include("label" => "Homepage", "allowed" => false,
                                            "reasons" => [ "It's marked for alcohol brand photos, not open pages.", "It shows alcohol or tobacco." ])
      expect(places["brand_alcohol"]).to include("allowed" => true, "reasons" => [])
      expect(places["brand_other"]).to include("allowed" => false)
      expect(places["promotion_hero"]).to include("allowed" => true)
      expect(places.keys).not_to include("brand")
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

  describe "GET picker for the PhotoPicker (slice M3)" do
    it "says what the picker may offer: managing the library (focus point) and clearing rights" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "homepage" }, headers: staff_headers(owner)
      expect(response.parsed_body["access"]).to eq("manage_library" => true, "clear_rights" => true)

      get "/api/v1/admin/media_assets/picker", params: { slot: "island_crest", branch_id: guam.id }, headers: staff_headers(island_manager)
      expect(response.parsed_body["access"]).to eq("manage_library" => false, "clear_rights" => false)
    end

    it "includes the photo a form already shows only when the person could already see it" do
      gated = ->(key) { photo(key, alt_text: "Synthetic #{key}", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true) }
      own_island = gated.call("own-island")
      other_island = gated.call("other-island")
      homepage_only = gated.call("homepage-only")
      promo_creative = photo("promo-creative", alt_text: "Synthetic promo creative", usage_scope: "current_guam")
      # Attached behind the model's checks, as a photo flagged after it was attached would be.
      guam.update_columns(crest_media_id: own_island.id)
      saipan.update_columns(hero_media_id: other_island.id)
      SiteSetting.current.update_columns(team_media_id: homepage_only.id)
      params = { slot: "island_crest", branch_id: guam.id }
      included = lambda do |asset, who = island_manager|
        get "/api/v1/admin/media_assets/picker", params: params.merge(include_id: asset.id), headers: staff_headers(who)
        expect(response).to have_http_status(:ok)
        response.parsed_body["options"].find { |o| o["id"] == asset.id }
      end

      # Allowed: the crest on their own island, shown with why it no longer fits.
      expect(included.call(own_island)).to include("eligible" => false, "alt_text" => "Synthetic own-island")
      expect(included.call(own_island)["reasons"]).to include("It shows alcohol or tobacco.")

      # Denied: another island's photo, a homepage photo and a Current Guam photo they can't manage
      # or see anywhere, so the id never reveals the thumbnail, link or description.
      [ other_island, homepage_only, promo_creative ].each do |asset|
        expect(included.call(asset)).to be_nil
      end
      get "/api/v1/admin/media_assets/picker", params: params.merge(include_id: "#{own_island.id}abc"), headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)

      # A library viewer sees any photo by id, archived ones with the reason.
      expect(included.call(old_photo, site_editor)["reasons"]).to eq([ "It's archived." ])
      # The homepage team photo for someone who manages the homepage (site editor without the
      # library would need ambros.homepage; the owner has it).
      expect(included.call(homepage_only, owner)).to be_present
    end

    it "lets events staff see an event's photo only for the events they manage" do
      lager = photo("event-lager", alt_text: "Synthetic event lager", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      event = CuratedEvent.new(slug: "spec-lib-event", title: "Synthetic event", site_scope: "ambros", timezone: "Pacific/Guam",
                               starts_at: 2.days.from_now, summary: "Synthetic.", source_kind: "curated", age_gate_21: true)
      event.save!(validate: false)
      event.update_columns(media_id: lager.id)
      ambros_events = staff_with_roles!(custom_role!("Spec ambros events", "ambros.events" => "manage"))
      current_events = staff_with_roles!(custom_role!("Spec current events", "current.events" => "manage"))

      get "/api/v1/admin/media_assets/picker", params: { slot: "event", include_id: lager.id }, headers: staff_headers(ambros_events)
      expect(response.parsed_body["options"].map { |o| o["id"] }).to include(lager.id)
      get "/api/v1/admin/media_assets/picker", params: { slot: "event", include_id: lager.id }, headers: staff_headers(current_events)
      expect(response.parsed_body["options"].map { |o| o["id"] }).not_to include(lager.id)
    end

    it "treats a brand moved out of tobacco as an ordinary brand of its new kind" do
      tobacco = reward_brand(slug: "spec-lib-smoke", category_slug: "tobacco")
      beer = reward_category("beer")
      get "/api/v1/admin/media_assets/picker", params: { slot: "brand", brand_id: tobacco.id, brand_category_id: beer.id },
                                               headers: staff_headers(owner)
      eligible = response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }
      expect(eligible).to include(harbor.id, lager_shot.id)
    end

    it "uses the chosen kind of brand while staff create a brand or change its kind" do
      soda = reward_brand(slug: "spec-lib-soda", category_slug: "non-alcoholic")
      beer = reward_category("beer")
      get "/api/v1/admin/media_assets/picker", params: { slot: "brand", brand_id: soda.id }, headers: staff_headers(owner)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).not_to include(lager_shot.id)

      get "/api/v1/admin/media_assets/picker", params: { slot: "brand", brand_id: soda.id, brand_category_id: beer.id }, headers: staff_headers(owner)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).to include(lager_shot.id)

      get "/api/v1/admin/media_assets/picker", params: { slot: "brand", brand_category_id: beer.id }, headers: staff_headers(owner)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["options"].select { |o| o["eligible"] }.map { |o| o["id"] }).to include(lager_shot.id, harbor.id)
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

      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-sneaky.jpg", alt_text: "Synthetic", license_status: " licensed" },
                                         as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(MediaAsset.where(object_key: "media/2026/spec-lib-sneaky.jpg")).to be_empty
    end

    it "applies the same rule to the developer create path" do
      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-new.jpg", alt_text: "Synthetic", license_status: "licensed" },
                                         as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-new.jpg", alt_text: "Synthetic", license_status: "placeholder" },
                                         as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:created)
    end

    # Slice M-Rights (PLAN decision 2): trusted editors mark Ambros's own photos themselves.
    it "lets editors without media.rights mark a photo as Ambros's own" do
      patch "/api/v1/admin/media_assets/#{crate.id}", params: { license_status: "ambros_official" }, as: :json,
                                                      headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)
      expect(crate.reload.license_status).to eq("ambros_official")
      post "/api/v1/admin/media_assets", params: { object_key: "media/2026/spec-lib-ours.jpg", alt_text: "Synthetic", license_status: "ambros_official" },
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
      expect(response).to have_http_status(:not_found)
      get "/api/v1/admin/media_assets/#{harbor.id}/usages", headers: staff_headers(hr)
      expect(response).to have_http_status(:forbidden)
      read_only = staff_with_roles!("read-only")
      get "/api/v1/admin/media_assets/#{harbor.id}/usages", headers: staff_headers(read_only)
      expect(response).to have_http_status(:ok)
      post "/api/v1/admin/media_assets/#{crate.id}/archive", headers: staff_headers(read_only)
      expect(response).to have_http_status(:forbidden)
    end
  end
end
