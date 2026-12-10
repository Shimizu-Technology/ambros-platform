require "rails_helper"

# Spec v8 §4.0 media split (p1.17). The Ambros site has no age gate, so alcohol brand logos
# and product imagery may show on the brands directory and brand detail pages. Homepage-owned
# slots keep MediaAsset#open_page_safe?, and tobacco never carries imagery anywhere. One rule
# (MediaAsset#brand_page_refusal_reasons) backs brand writes, the attached-asset update guard
# and every public brand payload.
RSpec.describe "Brand page media slots (spec v8 §4.0 split)", type: :request do
  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_brand_page_super_admin",
      email: "brand-page-super-admin@example.test",
      full_name: "Synthetic Brand Page Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end
  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }

  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end

  def category(slug, regulated:, sort_order:)
    BrandCategory.find_or_create_by!(slug: slug) do |c|
      c.name = "Synthetic #{slug}"
      c.regulated_category = regulated
      c.sort_order = sort_order
    end
  end

  let!(:beer_cat) { category("beer", regulated: true, sort_order: 10) }
  let!(:na_cat) { category("non-alcoholic", regulated: false, sort_order: 40) }
  let!(:tobacco_cat) { category("tobacco", regulated: true, sort_order: 60) }

  def create_media(key, **attrs)
    MediaAsset.create!(
      {
        object_key: "poc-v1/brand-page-spec/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/poc-v1/brand-page-spec/#{key}.jpg",
        alt_text: "Synthetic #{key} image",
        license_status: "licensed",
        usage_scope: "open_corporate"
      }.merge(attrs)
    )
  end

  # Alcohol brand imagery: a bottle shot of a synthetic lager.
  let!(:lager_shot) { create_media("lager-shot", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true) }
  let!(:open_mark) { create_media("open-mark") }

  let!(:lager) do
    Brand.create!(brand_category: beer_cat, slug: "spec-split-lager", name: "Spec Split Lager",
                  summary: "Synthetic lager.", territory_slugs: [ "guam-hq" ])
  end
  let!(:juice) do
    Brand.create!(brand_category: na_cat, slug: "spec-split-juice", name: "Spec Split Juice",
                  territory_slugs: [ "guam-hq" ])
  end
  let!(:tobacco_brand) do
    Brand.create!(brand_category: tobacco_cat, slug: "spec-split-tobacco", name: "Spec Split Tobacco",
                  supplier_name: "Spec Tobacco Holdings", is_tobacco_corporate_only: true)
  end

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  def attach_logo(brand, media)
    patch "/api/v1/admin/brands/#{brand.id}",
          params: { brand: { logo_media_asset_id: media.id } }, as: :json, headers: sa_headers
  end

  def public_brand(slug)
    get "/api/v1/public/brands/#{slug}"
    expect(response).to have_http_status(:ok)
    response.parsed_body["brand"]
  end

  def public_list_item(slug)
    get "/api/v1/public/brands", params: { category: "beer" }
    expect(response).to have_http_status(:ok)
    response.parsed_body["brands"].find { |b| b["slug"] == slug }
  end

  describe "alcohol brand media on brand directory and detail slots" do
    it "accepts gated_alcohol imagery on a beer brand's logo and hero and serves it on the list and detail" do
      attach_logo(lager, lager_shot)
      expect(response).to have_http_status(:ok)
      patch "/api/v1/admin/brands/#{lager.id}",
            params: { brand: { hero_media_asset_id: lager_shot.id } }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:ok)

      item = public_list_item("spec-split-lager")
      expect(item.dig("logo_media", "url")).to eq(lager_shot.public_url)
      detail = public_brand("spec-split-lager")
      expect(detail.dig("logo_media", "url")).to eq(lager_shot.public_url)
      expect(detail.dig("hero_media", "url")).to eq(lager_shot.public_url)
    end

    it "refuses the same alcohol imagery on every homepage-owned slot" do
      %w[brands_door_media_id team_media_id hero_mosaic_target_media_id].each do |slot|
        patch "/api/v1/admin/homepage", params: { slot => lager_shot.id }, as: :json, headers: sa_headers
        expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{slot}"
      end
      patch "/api/v1/admin/homepage",
            params: { hero_mosaic_tiles: [ { media_asset_id: lager_shot.id } ] }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(HeroMosaicTile.where(media_asset_id: lager_shot.id)).to be_empty
    end

    it "refuses alcohol imagery on a non-alcohol brand" do
      attach_logo(juice, lager_shot)
      expect(response).to have_http_status(:unprocessable_content)
      expect(juice.reload.logo_media_asset_id).to be_nil
    end

    it "refuses minors on a brand slot, and supplier-clearance media only in production" do
      minors = create_media("minors-on-lager", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true, shows_minors: true)
      attach_logo(lager, minors)
      expect(response).to have_http_status(:unprocessable_content)

      clearance = create_media("clearance-lager", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true,
                                                  needs_supplier_clearance: true)
      attach_logo(lager, clearance)
      expect(response).to have_http_status(:ok)

      allow(PlatformMode).to receive(:current).and_return("production")
      expect(public_brand("spec-split-lager")["logo_media"]).to be_nil
    end

    it "refuses open or archival media flagged as alcohol-or-tobacco on a beer brand, since it could be tobacco" do
      unknown = create_media("flagged-archival", usage_scope: "archival_corporate", depicts_alcohol_or_tobacco: true)
      attach_logo(lager, unknown)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "logo_media_asset").join).to include("without being marked as an alcohol brand photo")

      current_guam = create_media("current-guam-only", usage_scope: "current_guam")
      attach_logo(lager, current_guam)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "blocks flipping attached brand media into an unsafe state, and drops it at read time if the row is forced" do
      attach_logo(lager, lager_shot)
      expect(response).to have_http_status(:ok)

      patch "/api/v1/admin/media_assets/#{lager_shot.id}", params: { shows_minors: true }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      patch "/api/v1/admin/media_assets/#{lager_shot.id}", params: { usage_scope: "archival_corporate" }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(lager_shot.reload.usage_scope).to eq("gated_alcohol")

      lager_shot.update_columns(shows_minors: true)
      expect(public_list_item("spec-split-lager")["logo_media"]).to be_nil
      expect(public_brand("spec-split-lager")["logo_media"]).to be_nil
    end
  end

  describe "an asset attached to an open slot and a brand at once" do
    it "still runs the brand check, and a license downgrade names each place it's used" do
      shared = create_media("shared-open-and-brand")
      CommunityInitiative.create!(slug: "spec-split-initiative", title: "Synthetic", metric_highlight: "1",
                                  body: "Synthetic.", media: shared)
      attach_logo(juice, shared)
      expect(response).to have_http_status(:ok)

      # The open-slot path alone allows minors; the brand rule refuses them.
      patch "/api/v1/admin/media_assets/#{shared.id}", params: { shows_minors: true }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("Brand: #{juice.name} (logo) uses this photo, and it may show someone under 21")
      expect(shared.reload.shows_minors).to be(false)

      # Preview serves uncleared photos, so a downgrade is fine there; production refuses it.
      expect(shared.update(license_status: "needs_rights")).to be(true)
      shared.update_columns(license_status: "licensed")
      allow(PlatformMode).to receive(:current).and_return("production")
      expect(shared.update(license_status: "placeholder")).to be(false)
      expect(shared.errors[:license_status].size).to eq(2)
      expect(shared.errors[:license_status]).to include(
        a_string_including("Community: Synthetic (photo) uses this photo, and its rights aren't cleared"),
        a_string_including("Brand: #{juice.name} (logo) uses this photo")
      )
    end
  end

  describe "tobacco imagery is refused everywhere" do
    it "refuses any media on a tobacco listing through the admin API and the database" do
      [ lager_shot, open_mark ].each do |media|
        attach_logo(tobacco_brand, media)
        expect(response).to have_http_status(:unprocessable_content)
        patch "/api/v1/admin/brands/#{tobacco_brand.id}",
              params: { brand: { hero_media_asset_id: media.id } }, as: :json, headers: sa_headers
        expect(response).to have_http_status(:unprocessable_content)
      end
      expect(tobacco_brand.reload.logo_media_asset_id).to be_nil

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          tobacco_brand.update_columns(logo_media_asset_id: open_mark.id)
        end
      end.to raise_error(ActiveRecord::StatementInvalid)
    end

    it "serves tobacco as plain corporate text with no image fields and no og:image, and keeps it out of search" do
      get "/api/v1/public/brands", params: { category: "tobacco" }
      row = response.parsed_body["brands"].find { |b| b["id"] == tobacco_brand.id }
      expect(row.keys.grep(/media|image|logo/)).to be_empty
      expect(row["statutory_notice"]).to include("11 GCA Ch. 6")

      get "/api/v1/public/brands/spec-split-tobacco"
      body = response.parsed_body
      expect(body.dig("brand", "logo_media")).to be_nil
      expect(body.dig("brand", "hero_media")).to be_nil
      expect(body.dig("og", "og_image")).to be_nil

      get "/api/v1/public/brands", params: { q: "Spec Split" }
      expect(response.parsed_body["brands"].map { |b| b["slug"] }).to contain_exactly("spec-split-lager", "spec-split-juice")
    end

    it "never returns a brand-page payload for a tobacco listing, whatever the asset" do
      expect(lager_shot.brand_page_payload(tobacco_brand)).to be_nil
      expect(open_mark.brand_page_payload(tobacco_brand)).to be_nil
      expect(lager_shot.brand_page_refusal_reasons(tobacco_brand)).to be_present
    end
  end
end
