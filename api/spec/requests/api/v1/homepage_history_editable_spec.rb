require "rails_helper"

# Slices W2 and W3: the homepage words, the four company cards, the founder story photos, the live
# brand count and the HQ address and phone come from data; each history stop says where it is on
# the map and which big number it shows; a new stop's era slug is made for staff.
RSpec.describe "Homepage and History from data (W2/W3)", type: :request do
  before { configure_test_clerk_jwks! }

  let!(:guam) do
    # A seeded database (CI's db:prepare) already has the Guam island; the transaction rolls this back.
    Branch.find_or_initialize_by(slug: "guam-hq").tap do |branch|
      branch.update!(name: "Synthetic Guam HQ", territory_code: "GU", timezone: "Pacific/Guam",
                     address: "Sample address, Harmon\nTamuning, Guam", phone: "(671) 000-0100")
    end
  end

  let(:homepage_editor) { staff_with_roles!(custom_role!("Homepage editor", { "ambros.homepage" => "manage" })) }
  let(:homepage_viewer) { staff_with_roles!(custom_role!("Homepage viewer", { "ambros.homepage" => "view" })) }
  let(:legal_editor) { staff_with_roles!(custom_role!("Legal editor", { "admin.site_settings" => "manage" })) }
  let(:history_editor) { staff_with_roles!(custom_role!("History editor", { "ambros.history" => "manage" })) }
  let(:history_viewer) { staff_with_roles!(custom_role!("History viewer", { "ambros.history" => "view" })) }

  def photo(key, **attrs)
    MediaAsset.create!({ object_key: "media/2026/spec-w2-#{key}-large.webp", alt_text: "Synthetic #{key}",
                         license_status: "licensed", usage_scope: "archival_corporate" }.merge(attrs))
  end

  def cards_with(name_for_guam)
    SiteSetting::DEFAULT_ATTRIBUTES[:company_cards].map do |card|
      card["branch_slug"] == "guam-hq" ? card.merge("name" => name_for_guam) : card
    end
  end

  describe "PATCH /api/v1/admin/homepage" do
    it "saves the Then and now words, the company cards and the founder photos, with an audit entry" do
      portrait = photo("portrait")
      family = photo("family", usage_scope: "open_corporate")

      expect do
        patch "/api/v1/admin/homepage",
              params: { homepage: { then_now_heading: "  Two homes, one family.  ", now_caption_text: "Synthetic now caption.",
                                    company_cards: cards_with("Ambros Guam"), founder_media_id: portrait.id,
                                    founder_family_media_id: family.id } },
              as: :json, headers: staff_headers(homepage_editor)
      end.to change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:ok)
      body = response.parsed_body["homepage"]
      expect(body).to include("then_now_heading" => "Two homes, one family.", "now_caption_text" => "Synthetic now caption.",
                              "founder_media_id" => portrait.id, "founder_family_media_id" => family.id)
      expect(body["company_cards"].map { |c| c["branch_slug"] }).to eq(SiteSetting::COMPANY_CARD_SLUGS)
      expect(body["company_cards"].first["name"]).to eq("Ambros Guam")
      expect(body).not_to have_key("current_guam_bridge_copy")
      expect(AuditLog.order(:id).last.metadata_json["updated_fields"])
        .to include("then_now_heading", "now_caption_text", "company_cards", "founder_media_id", "founder_family_media_id")
    end

    it "refuses an empty heading, a missing company card and an over-long line in plain words" do
      patch "/api/v1/admin/homepage", params: { homepage: { then_now_heading: "" } }, as: :json,
                                      headers: staff_headers(homepage_editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]).to have_key("then_now_heading")

      patch "/api/v1/admin/homepage", params: { homepage: { company_cards: cards_with("X").first(3) } }, as: :json,
                                      headers: staff_headers(homepage_editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("one card for each of the four island companies")

      patch "/api/v1/admin/homepage", params: { homepage: { company_cards: cards_with("X" * 61) } }, as: :json,
                                      headers: staff_headers(homepage_editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("Island company cards need a company name of 60 characters or fewer")

      patch "/api/v1/admin/homepage", params: { homepage: { company_cards: "not a list" } }, as: :json,
                                      headers: staff_headers(homepage_editor)
      expect(response).to have_http_status(:unprocessable_content)

      patch "/api/v1/admin/homepage", params: { homepage: { company_cards: nil } }, as: :json,
                                      headers: staff_headers(homepage_editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("Island company cards must list the four island companies")
      expect(SiteSetting.current.ordered_company_cards.first["name"]).to eq("Ambros Inc.")
    end

    it "refuses a founder photo that breaks the open-corporate rule" do
      patch "/api/v1/admin/homepage",
            params: { homepage: { founder_media_id: photo("minors", shows_minors: true).id } },
            as: :json, headers: staff_headers(homepage_editor)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("may show someone under 21")
    end

    it "lets a viewer read the new fields but not change them, and keeps them off the legal pages screen" do
      get "/api/v1/admin/homepage", headers: staff_headers(homepage_viewer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["homepage"]["then_now_heading"]).to eq("Same family. New address.")

      patch "/api/v1/admin/homepage", params: { homepage: { then_now_heading: "Viewer edit" } }, as: :json,
                                      headers: staff_headers(homepage_viewer)
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/site_settings", params: { site_settings: { then_now_heading: "Legal edit" } }, as: :json,
                                           headers: staff_headers(legal_editor)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")

      patch "/api/v1/admin/homepage", params: { homepage: { then_now_heading: "History edit" } }, as: :json,
                                      headers: staff_headers(history_editor)
      expect(response).to have_http_status(:forbidden)
      expect(SiteSetting.current.then_now_heading).to eq("Same family. New address.")
    end
  end

  describe "GET /api/v1/public/site_settings" do
    it "names only listed non-tobacco brands, in homepage order" do
      reward_brand(slug: "ziploc", name: "Ziploc")
      reward_brand(slug: "budweiser", name: "Budweiser")
      reward_brand(slug: "bacardi").update!(active: false)
      reward_brand(slug: "huggies", category_slug: "tobacco")
      reward_brand(slug: "other")

      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "home_brand_names")).to eq(%w[Budweiser Ziploc])
    end

    it "serves the homepage words, the cards, the HQ contact from the Guam island and the live brand count" do
      SiteSetting.current.update!(then_caption_title: "Then · Synthetic Road")
      lager = reward_brand(slug: "spec-w2-lager")
      reward_brand(slug: "spec-corporate", category_slug: "tobacco")
      reward_brand(slug: "spec-w2-hidden").update!(active: false)

      get "/api/v1/public/site_settings"

      settings = response.parsed_body["site_settings"]
      expect(settings).to include("then_now_heading" => "Same family. New address.", "then_caption_title" => "Then · Synthetic Road",
                                  "brand_count" => Brand.publicly_visible.non_tobacco.count)
      expect(Brand.publicly_visible).to include(lager)
      expect(settings["company_cards"].map { |c| c["name"] }).to eq([ "Ambros Inc.", "MarPac", "Shimbros", "SoPac" ])
      expect(settings["headquarters"]).to include("address" => "Sample address, Harmon\nTamuning, Guam", "phone" => "(671) 000-0100")
      expect(settings).not_to have_key("current_guam_bridge_copy")

      # Staff edit the address on the Islands screen; its lines are kept as typed.
      island_editor = staff_with_roles!(custom_role!("Island editor", { "ambros.branches" => "manage" }))
      patch "/api/v1/admin/branches/#{guam.id}", params: { address: "  Line one\nLine two\nTamuning, Guam  " },
                                                 as: :json, headers: staff_headers(island_editor)
      expect(response).to have_http_status(:ok)
      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "headquarters", "address")).to eq("Line one\nLine two\nTamuning, Guam")

      guam.update!(active: false)
      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "headquarters")).to be_nil
    end

    it "serves the founder photos only while they still pass the open-corporate rule" do
      portrait = photo("public-portrait")
      SiteSetting.current.update!(founder_media: portrait)

      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "founder_media", "id")).to eq(portrait.id)
      expect(response.parsed_body.dig("site_settings", "founder_family_media")).to be_nil

      portrait.update_columns(usage_scope: "current_guam")
      get "/api/v1/public/site_settings"
      expect(response.parsed_body.dig("site_settings", "founder_media")).to be_nil
    end
  end

  describe "history stops: map place, big number and era slug" do
    let(:new_stop) do
      { year_label: "2027", title: "New Dededo warehouse", stop_location: "Dededo, Guam", body: "Synthetic body.",
        map_stop: "harmon", big_number: "2027", big_number_caption: "Synthetic caption" }
    end

    it "makes the era slug, saves the map place and big number, and serves them publicly" do
      post "/api/v1/admin/history_milestones", params: new_stop, as: :json, headers: staff_headers(history_editor)

      expect(response).to have_http_status(:created)
      created = response.parsed_body["history_milestone"]
      expect(created).to include("era_slug" => "2027-new-dededo-warehouse", "map_stop" => "harmon", "big_number" => "2027",
                                 "big_number_caption" => "Synthetic caption")
      expect(AuditLog.order(:id).last.metadata_json).to include("map_stop" => "harmon")

      post "/api/v1/admin/history_milestones", params: new_stop, as: :json, headers: staff_headers(history_editor)
      expect(response.parsed_body.dig("history_milestone", "era_slug")).to eq("2027-new-dededo-warehouse-2")

      patch "/api/v1/admin/history_milestones/#{created['id']}", params: { map_stop: nil, title: "Renamed stop",
                                                                           era_slug: "staff-typed-slug" },
                                                                as: :json, headers: staff_headers(history_editor)
      expect(response.parsed_body["history_milestone"]).to include("map_stop" => nil, "era_slug" => "2027-new-dededo-warehouse")

      get "/api/v1/public/history_milestones"
      public_stop = response.parsed_body["history_milestones"].find { |m| m["id"] == created["id"] }
      expect(public_stop).to include("map_stop" => nil, "big_number" => "2027", "big_number_caption" => "Synthetic caption")
    end

    it "refuses a place that isn't on the map and an over-long big number" do
      post "/api/v1/admin/history_milestones", params: new_stop.merge(map_stop: "dededo"), as: :json,
                                               headers: staff_headers(history_editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("isn't a place on the map")

      post "/api/v1/admin/history_milestones", params: new_stop.merge(big_number: "1" * 17), as: :json,
                                               headers: staff_headers(history_editor)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "lets a history viewer read but not change the new fields" do
      stop = HistoryMilestone.create!(new_stop.merge(sort_order: 1))

      get "/api/v1/admin/history_milestones", headers: staff_headers(history_viewer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["history_milestones"].first["map_stop"]).to eq("harmon")

      patch "/api/v1/admin/history_milestones/#{stop.id}", params: { map_stop: "palau" }, as: :json,
                                                           headers: staff_headers(history_viewer)
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/history_milestones/#{stop.id}", params: { map_stop: "palau" }, as: :json,
                                                           headers: staff_headers(homepage_editor)
      expect(response).to have_http_status(:forbidden)
      expect(stop.reload.map_stop).to eq("harmon")
    end
  end

  it "keeps the map places in step with the database CHECK and the migration" do
    require Rails.root.join("db/migrate/20261211200100_add_map_stop_and_big_number_to_history_milestones")
    expect(HistoryMilestone::MAP_STOPS).to eq(AddMapStopAndBigNumberToHistoryMilestones::MAP_STOPS)

    stop = HistoryMilestone.create!(year_label: "1950", title: "Synthetic", stop_location: "X", body: "X", sort_order: 1)
    expect { stop.update_columns(map_stop: "dededo") }.to raise_error(ActiveRecord::StatementInvalid, /history_milestones_map_stop_known/)
  end
end
