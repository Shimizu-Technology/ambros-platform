require "rails_helper"

# Slice W1: the content lists show a thumbnail without opening Edit, and deleting a brand that
# something else uses is a plain 422 whichever of the three tables won the race.
RSpec.describe "Admin content lists (W1)", type: :request do
  let!(:owner) { staff_with_roles!("owner") }

  before { configure_test_clerk_jwks! }

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  def open_photo(key, **overrides)
    MediaAsset.create!({
      object_key: "media/2026/spec-w1-#{key}-large.webp",
      alt_text: "Synthetic #{key} photo",
      license_status: "ambros_official",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      variants: { "thumb" => "media/2026/spec-w1-#{key}-thumb.webp" }
    }.merge(overrides))
  end

  around do |example|
    previous = ENV["MEDIA_CDN_BASE_URL"]
    ENV["MEDIA_CDN_BASE_URL"] = "https://cdn.example.test"
    example.run
  ensure
    ENV["MEDIA_CDN_BASE_URL"] = previous
  end

  describe "thumbnails in the list payloads" do
    let(:photo) { open_photo("event") }

    it "gives each event and community program its photo's thumbnail, and null without one" do
      CuratedEvent.create!(slug: "spec-w1-derby", title: "Spec Derby", site_scope: "ambros", timezone: "Pacific/Guam",
                           starts_at: 10.days.from_now, summary: "Synthetic.", media: photo)
      CuratedEvent.create!(slug: "spec-w1-plain", title: "Spec Plain", site_scope: "ambros", timezone: "Pacific/Guam",
                           starts_at: 11.days.from_now, summary: "Synthetic.")
      CommunityInitiative.create!(slug: "spec-w1-reef", title: "Spec Reef", body: "Synthetic.", media: photo)

      get "/api/v1/admin/curated_events", headers: h(owner)
      expect(response).to have_http_status(:ok)
      events = response.parsed_body["curated_events"].index_by { |event| event["slug"] }
      expect(events["spec-w1-derby"]["media"]).to eq(
        "id" => photo.id,
        "url" => "https://cdn.example.test/media/2026/spec-w1-event-large.webp",
        "thumb_url" => "https://cdn.example.test/media/2026/spec-w1-event-thumb.webp",
        "alt_text" => "Synthetic event photo"
      )
      expect(events["spec-w1-plain"]["media"]).to be_nil

      get "/api/v1/admin/community_initiatives", headers: h(owner)
      initiative = response.parsed_body["community_initiatives"].find { |row| row["slug"] == "spec-w1-reef" }
      expect(initiative.dig("media", "thumb_url")).to eq("https://cdn.example.test/media/2026/spec-w1-event-thumb.webp")
    end

    it "gives no thumbnail for a photo that isn't finished" do
      processing = open_photo("processing", status: "processing")
      expect(processing.list_thumb_payload).to include(url: nil, thumb_url: nil)
    end

    it "adds thumb_url to brand logos and promotion photos" do
      logo = open_photo("logo")
      brand = reward_brand(slug: "spec-w1-water", category_slug: "non-alcoholic", name: "Spec Water")
      brand.update!(logo_media_asset: logo)

      get "/api/v1/admin/brands", headers: h(owner)
      row = response.parsed_body["brands"].find { |b| b["id"] == brand.id }
      expect(row.dig("logo_media", "thumb_url")).to eq("https://cdn.example.test/media/2026/spec-w1-logo-thumb.webp")

      hero = open_photo("promo", usage_scope: "current_guam", license_status: "licensed")
      create_promotion!(brands: [ promo_brand("spec-w1-light") ], slug: "spec-w1-promo", hero_media: hero)
      get "/api/v1/admin/promotions", headers: h(owner)
      promo = response.parsed_body["promotions"].find { |p| p["slug"] == "spec-w1-promo" }
      expect(promo.dig("hero_media", "thumb_url")).to eq("https://cdn.example.test/media/2026/spec-w1-promo-thumb.webp")
    end
  end

  describe "deleting a brand that is in use" do
    let(:brand) { promo_brand("spec-w1-lager", name: "Spec W1 Lager") }

    it "names a promotion in the 422" do
      create_promotion!(brands: [ brand ], slug: "spec-w1-in-use")
      delete "/api/v1/admin/brands/#{brand.id}", headers: h(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include(
        "code" => "brand_in_use",
        "message" => "This brand is used on promotions, so it can't be deleted. Hide it instead."
      )
    end

    # The row commits between the restrict check and the DELETE: the raw DELETE trips the
    # database foreign key, which must read as "in use", not a 500.
    {
      "a promotion" => [ "promotions", ->(b) { create_promotion!(brands: [ b ], slug: "spec-w1-race") } ],
      "a Rewards shop item" => [ "Rewards shop items", ->(b) { shop_item!(slug: "spec-w1-cap", brand: b) } ],
      "a Rewards QR batch" => [ "Rewards QR batches", ->(b) { create_qr_batch!(brand: b) } ]
    }.each do |label, (words, attach)|
      it "maps #{label} that appears mid-delete to brand_in_use" do
        instance_exec(brand, &attach)
        allow_any_instance_of(Brand).to receive(:destroy!) { |b| Brand.where(id: b.id).delete_all }

        delete "/api/v1/admin/brands/#{brand.id}", headers: h(owner)
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("brand_in_use")
        expect(response.parsed_body["message"]).to include(words)
        expect(Brand.exists?(brand.id)).to be(true)
        expect(AuditLog.where(action: "brand.deleted", target_id: brand.id.to_s)).to be_empty
      end
    end

    it "still re-raises a foreign-key failure from any other table" do
      allow_any_instance_of(Brand).to receive(:destroy!)
        .and_raise(ActiveRecord::InvalidForeignKey, 'violates foreign key constraint "fk_other" on table "some_other_table"')

      expect { delete "/api/v1/admin/brands/#{brand.id}", headers: h(owner) }
        .to raise_error(ActiveRecord::InvalidForeignKey, /some_other_table/)
    end
  end
end
