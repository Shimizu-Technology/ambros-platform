require "rails_helper"

# p2.03: Current Guam multi-brand promotions. Admin endpoints sit under `current.promotions`
# (view for reads, manage for writes); the public Drop-tab feed reads active, unfinished promos.
RSpec.describe "Current Guam promotions", type: :request do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end

  let(:lager) { promo_brand("spec-promo-lager", family: "spec-promo-lager-family", name: "Spec Lager") }
  let(:lager_zero) { promo_brand("spec-promo-lager-zero", category_slug: "non-alcoholic", family: "spec-promo-lager-family", name: "Spec Lager Zero") }
  let(:light) { promo_brand("spec-promo-light", name: "Spec Light") }
  let(:tobacco_brand) { promo_brand("spec-promo-tobacco-co", category_slug: "tobacco", name: "Spec Tobacco Co") }

  let!(:marketer) { staff_with_roles!("current-guam-marketing") }
  let!(:owner) { staff_with_roles!("owner") }

  before { configure_test_clerk_jwks! }

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  def payload(overrides = {})
    {
      promotion: {
        slug: "spec-watch-party",
        title: "Spec Watch Party Flyaway",
        summary: "Scan to enter the live drawing at Monday's watch party.",
        starts_at: 1.hour.ago.iso8601,
        ends_at: 14.days.from_now.iso8601,
        official_rules_markdown: "**NO PURCHASE NECESSARY TO ENTER OR WIN.** Synthetic rules.",
        sase_amoe_instructions: "Free entry by mail: a 3 x 5 card and a SASE to the synthetic address.",
        brand_ids: [ lager.id, light.id ],
        active: true
      }.merge(overrides)
    }
  end

  def create_promo(user, overrides = {})
    post "/api/v1/admin/promotions", params: payload(overrides).to_json, headers: h(user)
  end

  describe "publishing" do
    it "publishes a multi-brand promotion immediately: the Drop-tab feed lists it with the share advisory" do
      expect { create_promo(marketer) }.to change(Promotion, :count).by(1).and change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:created)
      body = response.parsed_body["promotion"]
      expect(body).to include("slug" => "spec-watch-party", "status" => "live", "kicker" => "Spec Lager × Spec Light",
                              "brand_ids" => [ lager.id, light.id ], "og_image_approved" => false)
      log = AuditLog.order(:id).last
      expect(log).to have_attributes(action: "promotion.created", target_type: "Promotion", actor_staff_user_id: marketer.id)
      expect(log.metadata_json).to include("brand_ids" => [ lager.id, light.id ])

      get "/api/v1/public/promotions"
      expect(response).to have_http_status(:ok)
      promo = response.parsed_body["promotions"].find { |p| p["slug"] == "spec-watch-party" }
      expect(promo).to include(
        "title" => "Spec Watch Party Flyaway",
        "brands" => [ { "name" => "Spec Lager", "slug" => "spec-promo-lager" }, { "name" => "Spec Light", "slug" => "spec-promo-light" } ],
        "share_advisory" => "Please don't share with anyone under 21",
        "eligibility_note" => "Rewards are for Guam residents 21 and older."
      )
      expect(promo["official_rules_markdown"]).to include("NO PURCHASE NECESSARY")
      expect(promo["sase_amoe_instructions"]).to include("SASE")
    end

    it "keeps inactive and ended promotions off the public feed and 404s an inactive one by slug" do
      create_promotion!(brands: [ lager ], slug: "spec-ended", starts_at: 10.days.ago, ends_at: 1.day.ago)
      create_promotion!(brands: [ lager ], slug: "spec-hidden", active: false)

      get "/api/v1/public/promotions"
      slugs = response.parsed_body["promotions"].map { |p| p["slug"] }
      expect(slugs).not_to include("spec-ended", "spec-hidden")

      get "/api/v1/public/promotions/spec-hidden"
      expect(response).to have_http_status(:not_found)

      # Slice W4: an ended promotion's link says when it ended, without its rules.
      get "/api/v1/public/promotions/spec-ended"
      expect(response).to have_http_status(:ok)
      ended = response.parsed_body["promotion"]
      expect(ended).to include("slug" => "spec-ended", "ended" => true)
      expect(ended["ends_at"]).to be_present
      expect(ended).not_to have_key("official_rules_markdown")
      expect(ended).not_to have_key("sase_amoe_instructions")

      # Ended still means public first: a hidden one, or a sample in production, stays not found.
      create_promotion!(brands: [ lager ], slug: "spec-ended-hidden", starts_at: 10.days.ago, ends_at: 1.day.ago, active: false)
      create_promotion!(brands: [ lager ], slug: "spec-ended-sample", starts_at: 10.days.ago, ends_at: 1.day.ago, is_sample: true)
      get "/api/v1/public/promotions/spec-ended-hidden"
      expect(response).to have_http_status(:not_found)
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/promotions/spec-ended-sample"
      expect(response).to have_http_status(:not_found)
    end

    it "lists a running promotion even when more scheduled ones than the feed limit start later" do
      stub_const("Api::V1::Public::PromotionsController::LIMIT", 3)
      4.times { |i| create_promotion!(brands: [ lager ], slug: "spec-scheduled-#{i}", starts_at: (i + 2).days.from_now, ends_at: 40.days.from_now) }
      create_promotion!(brands: [ lager ], slug: "spec-running-now", starts_at: 2.days.ago, ends_at: 5.days.from_now)

      get "/api/v1/public/promotions"
      slugs = response.parsed_body["promotions"].map { |p| p["slug"] }
      expect(slugs.size).to eq(3)
      expect(slugs.first).to eq("spec-running-now")
      expect(slugs.drop(1)).to eq(%w[spec-scheduled-0 spec-scheduled-1])
    end

    it "offers an eligible hero photo even behind more ineligible older photos than the list limit" do
      now = Time.current
      rows = Array.new(305) do |i|
        # Alcohol imagery in an archival scope: never a promotion hero.
        { object_key: "spec/archival-#{i}.jpg", alt_text: "Synthetic archival #{i}", license_status: "licensed",
          usage_scope: "archival_corporate", depicts_alcohol_or_tobacco: true, created_at: now, updated_at: now }
      end
      MediaAsset.insert_all!(rows)
      # Created after the 305 ineligible photos, so it sorts after all of them by id.
      eligible = MediaAsset.create!(object_key: "spec/eligible-hero.jpg", alt_text: "Synthetic eligible hero",
                                    license_status: "licensed", usage_scope: "current_guam")

      get "/api/v1/admin/promotions", headers: h(marketer)
      ids = response.parsed_body["hero_media_options"].map { |m| m["id"] }
      expect(ids).to include(eligible.id)
      expect(MediaAsset.where(id: ids, usage_scope: "archival_corporate", depicts_alcohol_or_tobacco: true)).to be_empty
    end

    it "offers an older eligible hero photo behind more newer photos than the limit that production can't serve" do
      allow(PlatformMode).to receive(:current).and_return("production")
      # Created first, so every ineligible photo below is newer and sorts ahead of it by id desc.
      eligible = MediaAsset.create!(object_key: "spec/old-eligible-hero.jpg", alt_text: "Synthetic cleared hero",
                                    license_status: "licensed", usage_scope: "current_guam")
      now = Time.current
      rows = Array.new(305) do |i|
        # Production-only refusals: an unlicensed photo, or one still waiting on supplier clearance.
        unlicensed = i.even?
        { object_key: "spec/prod-blocked-#{i}.jpg", alt_text: "Synthetic blocked #{i}",
          license_status: unlicensed ? %w[placeholder needs_rights][i % 4 / 2] : "licensed",
          needs_supplier_clearance: !unlicensed, usage_scope: "current_guam", created_at: now, updated_at: now }
      end
      MediaAsset.insert_all!(rows)
      expect(MediaAsset.where("object_key LIKE 'spec/prod-blocked-%'").none?(&:serveable_in_production?)).to be(true)

      get "/api/v1/admin/promotions", headers: h(marketer)
      ids = response.parsed_body["hero_media_options"].map { |m| m["id"] }
      expect(ids).to include(eligible.id)
      expect(MediaAsset.where(id: ids).where("object_key LIKE 'spec/prod-blocked-%'")).to be_empty
    end

    it "replaces the brand set on update, in the order given, and records it" do
      create_promo(marketer)
      id = response.parsed_body.dig("promotion", "id")

      patch "/api/v1/admin/promotions/#{id}", params: { promotion: { brand_ids: [ light.id ], title: "Renamed" } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["promotion"]).to include("brand_ids" => [ light.id ], "title" => "Renamed")
      expect(AuditLog.order(:id).last.metadata_json["updated_fields"]).to include("brand_ids", "title")

      patch "/api/v1/admin/promotions/#{id}", params: { promotion: { summary: "New line." } }.to_json, headers: h(marketer)
      expect(response.parsed_body["promotion"]["brand_ids"]).to eq([ light.id ])
    end
  end

  describe "compliance refusals" do
    it "refuses attaching a tobacco brand (422) and saves nothing" do
      expect { create_promo(marketer, brand_ids: [ lager.id, tobacco_brand.id ]) }.not_to change(Promotion, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "brand_ids").join).to include("tobacco")
      expect(PromotionBrand.where(brand_id: tobacco_brand.id)).to be_empty
    end

    it "refuses adding a tobacco brand to an existing promotion (422) and keeps the old set" do
      promotion = create_promotion!(brands: [ lager ])
      patch "/api/v1/admin/promotions/#{promotion.id}", params: { promotion: { brand_ids: [ lager.id, tobacco_brand.id ] } }.to_json,
                                                        headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(promotion.promotion_brands.reload.map(&:brand_id)).to eq([ lager.id ])
    end

    it "answers 422 when the database trigger refuses a brand that turned tobacco mid-request" do
      allow_any_instance_of(Brand).to receive(:tobacco_listing?).and_return(false)
      create_promo(marketer, brand_ids: [ tobacco_brand.id ])
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("tobacco_brand_refused")
      expect(Promotion.count).to eq(0)
    end

    it "refuses pairing a beer-branded NA line with its alcohol variant in one promotion (422)" do
      expect { create_promo(marketer, brand_ids: [ lager.id, lager_zero.id ]) }.not_to change(Promotion, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("non-alcoholic line with its alcohol variant")
    end

    it "refuses reclassifying a promoted brand to tobacco through the brands admin (422)" do
      create_promotion!(brands: [ light ])
      editor = staff_with_roles!("ambros-site-editor")
      tobacco = reward_category("tobacco")
      patch "/api/v1/admin/brands/#{light.id}", params: { brand_category_id: tobacco.id, is_tobacco_corporate_only: true }.to_json,
                                                headers: h(editor)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).to include("Current Guam promotion")
      expect(light.reload.brand_category.slug).to eq("beer")
    end

    it "requires the official rules and the SASE/AMOE instructions" do
      create_promo(marketer, official_rules_markdown: "", sase_amoe_instructions: " ")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"].keys).to include("official_rules_markdown", "sase_amoe_instructions")
      expect(response.parsed_body["message"]).to include("Official rules can't be blank")
    end

    it "refuses raw HTML in the rules and free entry text with a plain sentence (admin UX 1b)" do
      create_promo(marketer, official_rules_markdown: "**Rules** <a href=\"javascript:alert(1)\">x</a>")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq(
        "Official rules has formatting pasted as code (text between < and >). Use the formatting buttons instead."
      )

      create_promo(marketer, sase_amoe_instructions: "Mail a card.<br>")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to start_with("Free mail-in entry has formatting pasted as code")
      expect(Promotion.count).to eq(0)

      create_promo(marketer, official_rules_markdown: "# Rules\n\n- one\n- [Full rules](https://example.com)")
      expect(response).to have_http_status(:created)
    end
  end

  describe "social card" do
    let(:hero) do
      MediaAsset.create!(object_key: "current/spec-promo-hero.jpg", public_url: "https://media.shimizu-technology.com/current/spec-promo-hero.jpg",
                         alt_text: "Synthetic promo hero", license_status: "licensed", usage_scope: "current_guam",
                         depicts_alcohol_or_tobacco: true)
    end

    it "uses the default 21+ card until the hero is approved for sharing" do
      create_promotion!(brands: [ lager ], slug: "spec-card-default", hero_media: hero)
      get "/api/v1/public/promotions/spec-card-default"
      og = response.parsed_body.dig("promotion", "og")
      expect(og).to include("default_card" => true, "image_url" => nil, "description" => "21+ · Enjoy responsibly.")
      expect(response.parsed_body.dig("promotion", "hero", "url")).to eq(hero.public_url)
    end

    it "sends each stored size of an uploaded hero, and none for a photo with one file" do
      previous = ENV["MEDIA_CDN_BASE_URL"]
      ENV["MEDIA_CDN_BASE_URL"] = "https://media.shimizu-technology.com"
      uploaded = MediaAsset.create!(
        object_key: "media/2026/spec-large.webp", alt_text: "Synthetic uploaded hero", license_status: "licensed",
        usage_scope: "current_guam", width: 2400, height: 1601,
        variants: %w[thumb medium large].index_with { |name| "media/2026/spec-#{name}.webp" }
      )
      create_promotion!(brands: [ lager ], slug: "spec-hero-sizes", hero_media: uploaded)
      create_promotion!(brands: [ lager ], slug: "spec-hero-one-file", hero_media: hero)

      get "/api/v1/public/promotions"
      heroes = response.parsed_body["promotions"].to_h { |row| [ row["slug"], row["hero"] ] }
      expect(heroes["spec-hero-sizes"]["url"]).to eq("https://media.shimizu-technology.com/media/2026/spec-large.webp")
      expect(heroes["spec-hero-sizes"]["sizes"]).to eq([
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-thumb.webp", "width" => 480, "height" => 320 },
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-medium.webp", "width" => 1200, "height" => 801 },
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-large.webp", "width" => 2400, "height" => 1601 }
      ])
      expect(heroes["spec-hero-one-file"]).to eq("url" => hero.public_url, "alt_text" => hero.alt_text, "sizes" => [])

      # A small original's sizes are never enlarged, so equal ones are listed once: the large file,
      # packed at quality 80, not the medium one at 60.
      uploaded.update!(width: 900, height: 600)
      get "/api/v1/public/promotions/spec-hero-sizes"
      expect(response.parsed_body.dig("promotion", "hero", "sizes")).to eq([
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-thumb.webp", "width" => 480, "height" => 320 },
        { "url" => "https://media.shimizu-technology.com/media/2026/spec-large.webp", "width" => 900, "height" => 600 }
      ])
    ensure
      ENV["MEDIA_CDN_BASE_URL"] = previous
    end

    it "answers JSON to the browser's early request, which accepts anything" do
      get "/api/v1/public/promotions", headers: { "Accept" => "*/*" }
      expect(response.media_type).to eq("application/json")
      expect(response.parsed_body).to have_key("promotions")
    end

    it "uses the approved hero as og:image" do
      create_promotion!(brands: [ lager ], slug: "spec-card-approved", hero_media: hero, og_image_approved: true)
      get "/api/v1/public/promotions/spec-card-approved"
      expect(response.parsed_body.dig("promotion", "og")).to include("default_card" => false, "image_url" => hero.public_url)
    end

    it "falls back to the default card for an approved hero still waiting on supplier clearance, or none" do
      hero.update!(needs_supplier_clearance: true)
      create_promotion!(brands: [ lager ], slug: "spec-card-clearance", hero_media: hero, og_image_approved: true)
      create_promotion!(brands: [ lager ], slug: "spec-card-none", og_image_approved: true)
      %w[spec-card-clearance spec-card-none].each do |slug|
        get "/api/v1/public/promotions/#{slug}"
        expect(response.parsed_body.dig("promotion", "og")).to include("default_card" => true, "image_url" => nil)
      end
    end
  end

  describe "role matrix" do
    let!(:existing) { create_promotion!(brands: [ lager ], slug: "spec-existing") }

    it "lets Owner and Current Guam marketing create, update and delete" do
      [ owner, marketer ].each_with_index do |user, i|
        create_promo(user, slug: "spec-role-#{i}")
        expect(response).to have_http_status(:created), "#{user.primary_role}: #{response.body}"
        id = response.parsed_body.dig("promotion", "id")
        patch "/api/v1/admin/promotions/#{id}", params: { promotion: { title: "Edited" } }.to_json, headers: h(user)
        expect(response).to have_http_status(:ok)
        delete "/api/v1/admin/promotions/#{id}", headers: h(user)
        expect(response).to have_http_status(:ok)
      end
    end

    it "lets view-only staff read the list (without manage) and 403s their writes" do
      viewers = [ staff_with_roles!("read-only"), staff_with_roles!(custom_role!("Promo viewer", "current.promotions" => "view")) ]
      viewers.each do |user|
        get "/api/v1/admin/promotions", headers: h(user)
        expect(response).to have_http_status(:ok)
        body = response.parsed_body
        expect(body["can_manage"]).to be(false)
        expect(body["promotions"].map { |p| p["slug"] }).to include("spec-existing")
        expect(body["eligible_brands"].map { |b| b["slug"] }).not_to include("spec-promo-tobacco-co")
        expect(body["compliance_template"]["official_rules_markdown"]).to include("NO PURCHASE NECESSARY")

        create_promo(user)
        expect(response).to have_http_status(:forbidden)
        patch "/api/v1/admin/promotions/#{existing.id}", params: { promotion: { title: "x" } }.to_json, headers: h(user)
        expect(response).to have_http_status(:forbidden)
        delete "/api/v1/admin/promotions/#{existing.id}", headers: h(user)
        expect(response).to have_http_status(:forbidden)
      end
      expect(existing.reload.title).to eq("Spec Watch Party")
    end

    # The ticket's hr_manager, branch_manager and rewards_ops map to today's built-in HR, Island
    # manager and Pickup staff roles; none of them, nor any other role without
    # current.promotions, reaches these endpoints.
    it "403s every role without current.promotions, scoped or not, and changes nothing" do
      users = [
        staff_with_roles!("hr"),
        staff_with_roles!([ "hr", { branch: guam } ]),
        staff_with_roles!([ "island-manager", { branch: guam } ]),
        staff_with_roles!("island-manager"),
        staff_with_roles!([ "pickup-staff", { store: store } ]),
        staff_with_roles!("pickup-staff"),
        staff_with_roles!("inquiries-desk"),
        staff_with_roles!("ambros-site-editor"),
        staff_with_roles!(custom_role!("Events only", "current.events" => "manage")),
        staff_with_roles!(custom_role!("QR only", "current.qr_batches" => "manage", "ambros.brands" => "manage"))
      ]
      users.each do |user|
        get "/api/v1/admin/promotions", headers: h(user)
        expect(response).to have_http_status(:forbidden), "#{user.primary_role} index got #{response.status}"
        expect(response.parsed_body["code"]).to eq("insufficient_permission")
        create_promo(user, slug: "spec-denied")
        expect(response).to have_http_status(:forbidden)
        patch "/api/v1/admin/promotions/#{existing.id}", params: { promotion: { title: "x" } }.to_json, headers: h(user)
        expect(response).to have_http_status(:forbidden)
        delete "/api/v1/admin/promotions/#{existing.id}", headers: h(user)
        expect(response).to have_http_status(:forbidden)
      end
      expect(Promotion.pluck(:slug)).to eq([ "spec-existing" ])
      expect(existing.reload.title).to eq("Spec Watch Party")
    end

    it "refuses unauthenticated requests and consumer tokens (401)" do
      post "/api/v1/admin/promotions", params: payload.to_json, headers: { "Content-Type" => "application/json" }
      expect(response).to have_http_status(:unauthorized)

      consumer = create_active_member!(demo_phone(1))
      post "/api/v1/admin/promotions", params: payload.to_json,
                                       headers: bearer(member_access_token(consumer)).merge("Content-Type" => "application/json")
      expect(response).to have_http_status(:unauthorized)
      expect(Promotion.count).to eq(1)
    end
  end
end
