require "rails_helper"

RSpec.describe "Site Settings & Media Assets API", type: :request do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:saipan) do
    Branch.find_or_create_by!(slug: "saipan-marpac") do |b|
      b.name = "Saipan Branch"
      b.territory_code = "MP"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end

  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_settings_super_admin",
      email: "settings-super-admin@example.test",
      full_name: "Synthetic Super Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end

  let!(:hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_settings_hr",
      email: "settings-hr@example.test",
      full_name: "Synthetic HR Manager"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch: guam)
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_settings_marketing",
      email: "settings-marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    LegacyStaffRoles.assign!(user, "marketing")
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_settings_branch",
      email: "settings-branch@example.test",
      full_name: "Synthetic Branch Manager"
    )
    LegacyStaffRoles.assign!(user, "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_settings_rewards",
      email: "settings-rewards@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    LegacyStaffRoles.assign!(user, "rewards_ops", pickup_store: store)
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:hr_headers) { auth_headers(build_staff_jwt(sub: hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }
  let(:branch_headers) { auth_headers(build_staff_jwt(sub: branch_manager.clerk_user_id)) }
  let(:rewards_headers) { auth_headers(build_staff_jwt(sub: rewards_ops_user.clerk_user_id)) }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  describe "admin site_settings and homepage RBAC and auditing (spec §3a split)" do
    it "lets an Owner read and update legal copy on /site_settings and records an audit log" do
      get "/api/v1/admin/site_settings", headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["site_settings"].keys).to include("terms_markdown", "age_gate_copy_version")
      expect(response.parsed_body["site_settings"].keys).not_to include("hero_headline", "footer_greeting")

      expect do
        patch "/api/v1/admin/site_settings",
              params: {
                age_gate_copy_version: 2,
                responsible_drinking_notice: "21+ · Enjoy responsibly across Oceania"
              },
              as: :json,
              headers: sa_headers
      end.to change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:ok)
      body = response.parsed_body["site_settings"]
      expect(body["age_gate_copy_version"]).to eq(2)
      expect(body["updated_by_staff_user_id"]).to eq(super_admin.id)

      audit = AuditLog.order(id: :desc).first
      expect(audit.action).to eq("site_settings.updated")
      expect(audit.target_type).to eq("SiteSetting")
      expect(audit.metadata_json["age_gate_copy_version_changed"]).to be(true)
      expect(audit.metadata_json["previous_age_gate_copy_version"]).to eq(1)
      expect(audit.metadata_json["new_age_gate_copy_version"]).to eq(2)
      expect(audit.metadata_json["updated_fields"]).to include("age_gate_copy_version", "responsible_drinking_notice")
    end

    it "lets an Owner and migrated marketing (Ambros site editor) edit the homepage, audited as homepage.updated" do
      [ [ sa_headers, "Håfa Adai Oceania!" ], [ marketing_headers, "Håfa adai from marketing" ] ].each do |headers, greeting|
        get "/api/v1/admin/homepage", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["homepage"].keys).to include("hero_headline", "footer_greeting", "hero_mosaic_tiles")
        expect(response.parsed_body["homepage"].keys).not_to include("terms_markdown", "age_gate_copy_version")

        patch "/api/v1/admin/homepage",
              params: { hero_headline: "77 years strong. All of Oceania today.", footer_greeting: greeting },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("homepage", "footer_greeting")).to eq(greeting)
        expect(AuditLog.order(id: :desc).first.action).to eq("homepage.updated")
      end
    end

    it "returns 403 when a request names a column that belongs to the other endpoint" do
      patch "/api/v1/admin/site_settings", params: { terms_markdown: "# Terms", hero_headline: "Sneaky" }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")

      patch "/api/v1/admin/homepage", params: { homepage: { hero_headline: "Ok", terms_markdown: "# Sneaky" } }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")

      patch "/api/v1/admin/homepage", params: { age_gate_copy_version: 9 }, as: :json, headers: marketing_headers
      expect(response).to have_http_status(:forbidden)
      expect(SiteSetting.current.reload.age_gate_copy_version).to eq(1)
      expect(SiteSetting.current.hero_headline).not_to eq("Ok")
    end

    it "returns 403 for hr_manager, marketing, branch_manager, and rewards_ops on /site_settings" do
      [ hr_headers, marketing_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/site_settings", headers: headers
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("insufficient_permission")

        patch "/api/v1/admin/site_settings",
              params: { terms_markdown: "Unauthorized change" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("insufficient_permission")
      end
    end

    it "returns 403 for hr_manager, branch_manager, and rewards_ops on /homepage" do
      [ hr_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/homepage", headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/homepage", params: { hero_headline: "Unauthorized" }, as: :json, headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end

    it "returns 401 when unauthenticated" do
      get "/api/v1/admin/site_settings"
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/homepage", params: { hero_headline: "Nope" }, as: :json
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "public GET /api/v1/public/site_settings" do
    it "returns 200 without auth with updated values and the adult audience notice" do
      SiteSetting.delete_all
      SiteSetting.ensure_defaults!
      patch "/api/v1/admin/homepage",
            params: { hero_headline: "500 cases in 1949. Live updated Oceania." },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:ok)
      patch "/api/v1/admin/site_settings",
            params: {
              age_gate_copy_version: 3
            },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:ok)

      get "/api/v1/public/site_settings"
      expect(response).to have_http_status(:ok)
      settings = response.parsed_body["site_settings"]
      expect(settings["hero_headline"]).to eq("500 cases in 1949. Live updated Oceania.")
      expect(settings["age_gate_copy_version"]).to eq(3)
      expect(settings["terms_markdown"]).to include("adults aged 21")
      expect(settings["terms_markdown"]).not_to match(/DISCUS|Beer Institute|IARD/)
      expect(settings["terms_markdown"]).not_to include("ICAP")
      expect(settings["footer_greeting"]).to eq("Håfa Adai!")
    end

    it "does not overwrite customized rows when SiteSetting.ensure_defaults! runs again" do
      SiteSetting.current.update!(hero_headline: "Custom Headline Preserved")
      SiteSetting.ensure_defaults!

      expect(SiteSetting.count).to eq(1)
      expect(SiteSetting.current.hero_headline).to eq("Custom Headline Preserved")
    end

    it "enforces singleton_guard at the database level" do
      expect do
        SiteSetting.insert!({
          singleton_guard: true,
          age_gate_copy_version: 1,
          hero_eyebrow: "Dup",
          hero_headline: "Dup",
          hero_subheadline: "Dup",
          hero_then_label: "Then",
          hero_now_label: "Now",
          responsible_drinking_notice: "21+",
          current_guam_bridge_copy: "Bridge",
          terms_markdown: "Terms",
          privacy_markdown: "Privacy",
          applicant_privacy_notice: "Notice",
          footer_greeting: "Hi",
          created_at: Time.current,
          updated_at: Time.current
        })
      end.to raise_error(ActiveRecord::RecordNotUnique)
    end
  end

  describe "media_assets compliance guards and RBAC" do
    it "allows super_admin and marketing to manage media_assets and records audit logs" do
      [ sa_headers, marketing_headers ].each_with_index do |headers, idx|
        expect do
          post "/api/v1/admin/media_assets",
               params: {
                 object_key: "corporate/hero-plate-#{idx}.webp",
                 alt_text: "Ambros Harmon headquarters architectural facade",
                 license_status: "ambros_official",
                 usage_scope: "open_corporate",
                 depicts_alcohol_or_tobacco: false,
                 needs_supplier_clearance: false
               },
               as: :json,
               headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:created)
        asset_id = response.parsed_body.dig("media_asset", "id")

        get "/api/v1/admin/media_assets", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["media_assets"].map { |a| a["id"] }).to include(asset_id)

        expect do
          patch "/api/v1/admin/media_assets/#{asset_id}",
                params: { alt_text: "Updated architectural facade alt text #{idx}" },
                as: :json,
                headers: headers
        end.to change(AuditLog, :count).by(1)
        expect(response).to have_http_status(:ok)
      end
    end

    it "returns 403 for hr_manager, branch_manager, and rewards_ops on media_assets endpoints" do
      asset = MediaAsset.create!(
        object_key: "corporate/existing.webp",
        alt_text: "Existing facade",
        license_status: "ambros_official",
        usage_scope: "open_corporate"
      )

      [ hr_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/media_assets", headers: headers
        if headers.equal?(branch_headers)
          # Slice M2: an island manager can upload island photos, so lists their own uploads only.
          expect(response).to have_http_status(:ok)
          expect(response.parsed_body["media_assets"]).to eq([])
        else
          expect(response).to have_http_status(:forbidden)
        end

        post "/api/v1/admin/media_assets",
             params: {
               object_key: "corporate/forbidden-#{SecureRandom.hex(4)}.webp",
               alt_text: "Blocked upload"
             },
             as: :json,
             headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/media_assets/#{asset.id}",
              params: { alt_text: "Blocked edit" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end

    it "refuses saving depicts_alcohol_or_tobacco=true in open_corporate scope (422)" do
      post "/api/v1/admin/media_assets",
           params: {
             object_key: "corporate/alcohol-shot.webp",
             alt_text: "Product shot",
             license_status: "licensed",
             usage_scope: "open_corporate",
             depicts_alcohol_or_tobacco: true
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to start_with("A photo that shows alcohol or tobacco can't be marked for open Ambros pages.")
    end

    it "refuses attaching depicts_alcohol_or_tobacco=true media to site_settings hero slots (422)" do
      alcohol_asset = MediaAsset.create!(
        object_key: "gated/product-beauty-shot.webp",
        alt_text: "Gated beverage product shot",
        license_status: "licensed",
        usage_scope: "gated_alcohol",
        depicts_alcohol_or_tobacco: true,
        needs_supplier_clearance: false
      )

      patch "/api/v1/admin/homepage",
            params: { hero_then_media_id: alcohol_asset.id },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("alcohol or tobacco")

      patch "/api/v1/admin/homepage",
            params: { hero_now_media_id: alcohol_asset.id },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("alcohol or tobacco")
    end

    it "enforces PLATFORM_MODE=production refusal on placeholder, needs_rights, and needs_supplier_clearance media" do
      placeholder_asset = MediaAsset.create!(
        object_key: "corporate/placeholder-hq.webp",
        alt_text: "Placeholder HQ",
        license_status: "placeholder",
        usage_scope: "open_corporate",
        needs_supplier_clearance: false
      )
      needs_rights_asset = MediaAsset.create!(
        object_key: "corporate/needs-rights-hq.webp",
        alt_text: "Needs rights archival photo",
        license_status: "needs_rights",
        usage_scope: "archival_corporate",
        needs_supplier_clearance: false
      )
      clearance_asset = MediaAsset.create!(
        object_key: "corporate/pending-clearance-1960s.webp",
        alt_text: "1960s warehouse pending supplier clearance",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        needs_supplier_clearance: true
      )
      cleared_asset = MediaAsset.create!(
        object_key: "corporate/cleared-harmon-hq.webp",
        alt_text: "Cleared Harmon HQ facade",
        license_status: "ambros_official",
        usage_scope: "open_corporate",
        needs_supplier_clearance: false
      )

      # Then/now are homepage slots (slice M1c): a photo waiting on supplier approval is refused
      # even in preview, like every other homepage photo...
      patch "/api/v1/admin/homepage", params: { hero_then_media_id: clearance_asset.id }, as: :json, headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("it's waiting on supplier approval")

      # ...while uncleared rights are fine until production.
      patch "/api/v1/admin/homepage",
            params: { hero_then_media_id: needs_rights_asset.id, hero_now_media_id: cleared_asset.id },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:ok)

      # Switch to PLATFORM_MODE=production
      allow(PlatformMode).to receive(:current).and_return("production")
      allow(ENV).to receive(:[]).with("MEDIA_CDN_BASE_URL").and_return("https://media.ambros.example.test")

      # Public endpoint MUST exclude unserveable hero_then_media while serving cleared hero_now_media
      get "/api/v1/public/site_settings"
      expect(response).to have_http_status(:ok)
      public_settings = response.parsed_body["site_settings"]
      expect(public_settings["hero_then_media"]).to be_nil
      expect(public_settings.dig("hero_now_media", "id")).to eq(cleared_asset.id)
      expect(public_settings.dig("hero_now_media", "url")).to eq("https://media.ambros.example.test/corporate/cleared-harmon-hq.webp")

      # Attempting to attach placeholder, needs_rights, or needs_supplier_clearance media in production MUST return 422
      # (Empty the slot first: an unchanged photo isn't re-checked on save.)
      SiteSetting.current.update_columns(hero_then_media_id: nil)
      [ placeholder_asset, needs_rights_asset, clearance_asset ].each do |blocked_asset|
        patch "/api/v1/admin/homepage",
              params: { hero_then_media_id: blocked_asset.id },
              as: :json,
              headers: sa_headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["message"]).to match(/its rights aren't cleared for the live site yet|it's waiting on supplier approval/)
      end

      # Downgrading an attached cleared asset in production MUST return 422
      patch "/api/v1/admin/media_assets/#{cleared_asset.id}",
            params: { needs_supplier_clearance: true },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)

      # Attaching cleared media in production succeeds
      patch "/api/v1/admin/homepage",
            params: { hero_then_media_id: cleared_asset.id },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:ok)
    end

    it "validates public_url to require https:// and an allowed media host (422 on invalid or untrusted URLs)" do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with("MEDIA_CDN_BASE_URL").and_return("https://media.ambrosguam.com")
      allow(ENV).to receive(:[]).with("AWS_S3_MEDIA_BUCKET").and_return(nil)

      [
        "http://media.ambrosguam.com/corporate/insecure.webp",
        "javascript:alert(1)",
        "data:image/svg+xml,<svg/>",
        "not a valid url",
        "https://untrusted.example.com/pixel.png"
      ].each_with_index do |bad_url, idx|
        post "/api/v1/admin/media_assets",
             params: {
               object_key: "corporate/bad-url-#{idx}.webp",
               public_url: bad_url,
               alt_text: "Invalid URL asset",
               license_status: "ambros_official",
               usage_scope: "open_corporate"
             },
             as: :json,
             headers: sa_headers

        expect(response).to have_http_status(:unprocessable_content)
      end

      post "/api/v1/admin/media_assets",
           params: {
             object_key: "corporate/valid-url.webp",
             public_url: "https://media.ambrosguam.com/corporate/valid-url.webp",
             alt_text: "Valid CDN URL asset",
             license_status: "ambros_official",
             usage_scope: "open_corporate"
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("media_asset", "public_url")).to eq("https://media.ambrosguam.com/corporate/valid-url.webp")
    end

    it "refuses attaching gated_alcohol or current_guam assets to hero slots and strips out-of-band alcohol/gated writes from public settings" do
      gated_asset = MediaAsset.create!(
        object_key: "gated/non-alcohol-gated.webp",
        alt_text: "Gated scope asset",
        license_status: "ambros_official",
        usage_scope: "gated_alcohol",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )
      current_guam_asset = MediaAsset.create!(
        object_key: "cg/event-banner.webp",
        alt_text: "Current Guam event banner",
        license_status: "ambros_official",
        usage_scope: "current_guam",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )

      [ gated_asset, current_guam_asset ].each do |blocked_scope_asset|
        patch "/api/v1/admin/homepage",
              params: { hero_then_media_id: blocked_scope_asset.id },
              as: :json,
              headers: sa_headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["message"]).to match(/it's marked for (alcohol brand photos|Current Guam), not open pages/)
      end

      clean_hero_asset = MediaAsset.create!(
        object_key: "corporate/clean-hero-defense.webp",
        alt_text: "Clean corporate warehouse",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )

      patch "/api/v1/admin/homepage",
            params: { hero_then_media_id: clean_hero_asset.id },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:ok)

      # Simulate an out-of-band DB write bypassing ActiveRecord validations
      clean_hero_asset.update_column(:depicts_alcohol_or_tobacco, true)

      get "/api/v1/public/site_settings"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("site_settings", "hero_then_media")).to be_nil
    end

    it "refuses flipping an already-attached archival_corporate hero asset to depicts_alcohol_or_tobacco=true (422)" do
      archival_asset = MediaAsset.create!(
        object_key: "corporate/archival-1960s-clean.webp",
        alt_text: "1960s Tamuning warehouse exterior",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )

      patch "/api/v1/admin/homepage",
            params: { hero_then_media_id: archival_asset.id },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:ok)

      patch "/api/v1/admin/media_assets/#{archival_asset.id}",
            params: { depicts_alcohol_or_tobacco: true },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("Homepage: then photo uses this photo, and it shows alcohol or tobacco")
    end
  end
end
