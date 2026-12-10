require "rails_helper"

RSpec.describe "History Milestones API", type: :request do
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
      clerk_user_id: "user_history_super_admin",
      email: "history-super-admin@example.test",
      full_name: "Synthetic Super Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_history_marketing",
      email: "history-marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    LegacyStaffRoles.assign!(user, "marketing")
    user
  end

  let!(:hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_history_hr",
      email: "history-hr@example.test",
      full_name: "Synthetic HR Manager"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch: guam)
    user
  end

  let!(:global_hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_history_global_hr",
      email: "history-global-hr@example.test",
      full_name: "Synthetic Global HR Manager"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch_id: nil)
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_history_branch",
      email: "history-branch@example.test",
      full_name: "Synthetic Branch Manager"
    )
    LegacyStaffRoles.assign!(user, "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_history_rewards",
      email: "history-rewards@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    LegacyStaffRoles.assign!(user, "rewards_ops", pickup_store: store)
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }
  let(:hr_headers) { auth_headers(build_staff_jwt(sub: hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:global_hr_headers) { auth_headers(build_staff_jwt(sub: global_hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:branch_headers) { auth_headers(build_staff_jwt(sub: branch_manager.clerk_user_id)) }
  let(:rewards_headers) { auth_headers(build_staff_jwt(sub: rewards_ops_user.clerk_user_id)) }

  before do
    configure_test_clerk_jwks!
  end

  describe "5-role RBAC matrix and audit logs on /api/v1/admin/history_milestones" do
    it "allows super_admin and marketing full CRUD and records non-PII audit logs" do
      [ sa_headers, marketing_headers ].each_with_index do |headers, idx|
        slug = "test-stop-#{idx}-#{SecureRandom.hex(3)}"

        expect do
          post "/api/v1/admin/history_milestones",
               params: {
                 year_label: "1982",
                 era_slug: slug,
                 stop_location: "Tamuning, Guam",
                 title: "One Million Cases Milestone",
                 body: "Ambros surpasses one million cases distributed across the island.",
                 sort_order: 25 + idx,
                 active: true
               },
               as: :json,
               headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:created)
        milestone_id = response.parsed_body.dig("history_milestone", "id")
        expect(AuditLog.order(id: :desc).first.action).to eq("history_milestone.created")

        get "/api/v1/admin/history_milestones", headers: headers
        expect(response).to have_http_status(:ok)
        ids = response.parsed_body["history_milestones"].map { |m| m["id"] }
        expect(ids).to include(milestone_id)

        expect do
          patch "/api/v1/admin/history_milestones/#{milestone_id}",
                params: { title: "Updated 1M Cases Milestone", active: false },
                as: :json,
                headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("history_milestone", "title")).to eq("Updated 1M Cases Milestone")
        expect(response.parsed_body.dig("history_milestone", "active")).to be(false)
        update_audit = AuditLog.order(id: :desc).first
        expect(update_audit.action).to eq("history_milestone.updated")
        expect(update_audit.metadata_json["updated_fields"]).to include("title", "active")

        expect do
          delete "/api/v1/admin/history_milestones/#{milestone_id}", headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["deleted"]).to be(true)
        expect(AuditLog.order(id: :desc).first.action).to eq("history_milestone.deleted")
      end
    end

    it "returns 403 for hr_manager (branch and global), branch_manager, and rewards_ops on all CRUD actions" do
      existing = HistoryMilestone.find_or_create_by!(era_slug: "rbac-target-stop") do |m|
        m.year_label = "1950"
        m.stop_location = "Island Hub A"
        m.title = "Synthetic RBAC Target Stop"
        m.body = "Synthetic structural fixture for RBAC tests."
        m.sort_order = 15
      end

      [ hr_headers, global_hr_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/history_milestones", headers: headers
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("insufficient_permission")

        post "/api/v1/admin/history_milestones",
             params: {
               year_label: "1999",
               era_slug: "unauthorized-stop",
               stop_location: "Island Hub A",
               title: "Unauthorized",
               body: "Should fail."
             },
             as: :json,
             headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/history_milestones/#{existing.id}",
              params: { title: "Tampered" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden)

        delete "/api/v1/admin/history_milestones/#{existing.id}", headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end

    it "returns 401 when unauthenticated on GET, POST, PATCH, and DELETE" do
      existing = HistoryMilestone.find_or_create_by!(era_slug: "unauth-target-stop") do |m|
        m.year_label = "1955"
        m.stop_location = "Island Hub A"
        m.title = "Synthetic Unauth Target"
        m.body = "Synthetic structural fixture for 401 tests."
        m.sort_order = 12
      end

      get "/api/v1/admin/history_milestones"
      expect(response).to have_http_status(:unauthorized)

      post "/api/v1/admin/history_milestones",
           params: {
             year_label: "1960",
             era_slug: "unauth-create-stop",
             stop_location: "Island Hub A",
             title: "Unauth Create",
             body: "Should fail with 401."
           },
           as: :json
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/history_milestones/#{existing.id}",
            params: { title: "Unauth Update" },
            as: :json
      expect(response).to have_http_status(:unauthorized)

      delete "/api/v1/admin/history_milestones/#{existing.id}"
      expect(response).to have_http_status(:unauthorized)
    end

    # Staff never type an order (admin UX slice 1d): a sent sort_order is ignored, a new stop goes
    # to the end of the timeline, and an update can't move it.
    it "ignores a sent sort_order: new stops go to the end and updates keep their place" do
      last_order = HistoryMilestone.maximum(:sort_order) || 0
      [ 2**40, -1 ].each_with_index do |sent_order, idx|
        post "/api/v1/admin/history_milestones",
             params: {
               year_label: "1988",
               era_slug: "ignored-order-#{idx}-#{SecureRandom.hex(3)}",
               stop_location: "Island Hub A",
               title: "Sent Sort Order",
               body: "The server picks the place.",
               sort_order: sent_order
             },
             as: :json,
             headers: sa_headers

        expect(response).to have_http_status(:created)
        last_order += 10
        expect(response.parsed_body.dig("history_milestone", "sort_order")).to eq(last_order)

        patch "/api/v1/admin/history_milestones/#{response.parsed_body.dig('history_milestone', 'id')}",
              params: { sort_order: 1 }, as: :json, headers: sa_headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("history_milestone", "sort_order")).to eq(last_order)
      end
    end
  end

  describe "open-corporate media compliance guard" do
    let!(:alcohol_media) do
      MediaAsset.create!(
        object_key: "gated/history-alcohol-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/gated/beer.jpg",
        alt_text: "Regulated alcohol product shot",
        license_status: "licensed",
        usage_scope: "gated_alcohol",
        depicts_alcohol_or_tobacco: true,
        needs_supplier_clearance: false
      )
    end

    let!(:archival_alcohol_media) do
      MediaAsset.create!(
        object_key: "archival/history-alcohol-flag-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/archival/promo.jpg",
        alt_text: "Archival promo depicting alcohol",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: true,
        needs_supplier_clearance: false
      )
    end

    let!(:clean_archival_media) do
      MediaAsset.create!(
        object_key: "archival/history-clean-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/archival/tamuning-1965.jpg",
        alt_text: "1965 Tamuning warehouse exterior",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )
    end

    let!(:placeholder_media) do
      MediaAsset.create!(
        object_key: "open/history-placeholder-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/open/placeholder.jpg",
        alt_text: "Placeholder warehouse plate",
        license_status: "placeholder",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )
    end

    it "refuses (422) attaching media where depicts_alcohol_or_tobacco=true or non-open usage_scope" do
      [ alcohol_media, archival_alcohol_media ].each do |bad_media|
        post "/api/v1/admin/history_milestones",
             params: {
               year_label: "1986",
               era_slug: "bad-media-#{bad_media.id}",
               stop_location: "Tamuning, Guam",
               title: "Blocked Media Milestone",
               body: "Should be refused by compliance guard.",
               media_id: bad_media.id
             },
             as: :json,
             headers: marketing_headers

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["error"]).to eq("validation_failed")
      end
    end

    it "refuses (422) attaching unserveable media in production mode" do
      allow(PlatformMode).to receive(:current).and_return("production")

      post "/api/v1/admin/history_milestones",
           params: {
             year_label: "1965",
             era_slug: "prod-placeholder-blocked",
             stop_location: "Tamuning, Guam",
             title: "Blocked Placeholder",
             body: "Cannot attach placeholder in production.",
             media_id: placeholder_media.id
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "allows clean archival_corporate media and blocks MediaAsset from being flipped while attached" do
      post "/api/v1/admin/history_milestones",
           params: {
             year_label: "1965",
             era_slug: "clean-archival-stop-#{SecureRandom.hex(3)}",
             stop_location: "Tamuning, Guam",
             title: "Tamuning Archival Stop",
             body: "Clean corporate warehouse archival photo.",
             media_id: clean_archival_media.id
           },
           as: :json,
           headers: marketing_headers

      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("history_milestone", "media", "url")).to eq(
        "https://media.shimizu-technology.com/archival/tamuning-1965.jpg"
      )

      # Attempting to flip attached media to depicts_alcohol_or_tobacco=true must fail 422
      patch "/api/v1/admin/media_assets/#{clean_archival_media.id}",
            params: { depicts_alcohol_or_tobacco: true },
            as: :json,
            headers: marketing_headers

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("(main photo) uses this photo, and it shows alcohol or tobacco")

      # Attempting to move attached media to gated_alcohol must fail 422
      patch "/api/v1/admin/media_assets/#{clean_archival_media.id}",
            params: { usage_scope: "gated_alcohol" },
            as: :json,
            headers: marketing_headers

      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "public GET /api/v1/public/history_milestones" do
    it "returns active milestones ordered by sort_order ASC, id ASC without auth and excludes inactive" do
      HistoryMilestone.delete_all

      m_second = HistoryMilestone.create!(
        year_label: "1974",
        era_slug: "pub-1974-saipan",
        stop_location: "Saipan, CNMI",
        title: "Saipan Expansion",
        body: "MarPac opens in Saipan.",
        sort_order: 20,
        active: true
      )
      m_first = HistoryMilestone.create!(
        year_label: "1949",
        era_slug: "pub-1949-guam",
        stop_location: "East Hagåtña, Guam",
        title: "Guam Founding",
        body: "500 cases in 1949.",
        sort_order: 10,
        active: true
      )
      m_tie_later = HistoryMilestone.create!(
        year_label: "1990",
        era_slug: "pub-1990-palau",
        stop_location: "Koror, Palau",
        title: "Palau Expansion",
        body: "Shimbros opens in Palau.",
        sort_order: 20,
        active: true
      )
      HistoryMilestone.create!(
        year_label: "2099",
        era_slug: "pub-inactive-draft",
        stop_location: "Draft Island",
        title: "Hidden Draft",
        body: "Should not appear publicly.",
        sort_order: 1,
        active: false
      )

      get "/api/v1/public/history_milestones"
      expect(response).to have_http_status(:ok)

      slugs = response.parsed_body["history_milestones"].map { |m| m["era_slug"] }
      expect(slugs).to eq([ m_first.era_slug, m_second.era_slug, m_tie_later.era_slug ])
    end

    it "strips non-compliant media (alcohol flag, gated scope, or production placeholder) on public reads even after out-of-band DB mutation" do
      HistoryMilestone.delete_all

      attached_media = MediaAsset.create!(
        object_key: "archival/defense-in-depth-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/archival/defense-in-depth.jpg",
        alt_text: "Synthetic archival warehouse photo",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )

      milestone = HistoryMilestone.create!(
        year_label: "1975",
        era_slug: "defense-in-depth-stop",
        stop_location: "Island Hub B",
        title: "Defense In Depth Media Stop",
        body: "Verifies public serializer suppresses non-compliant media.",
        media: attached_media,
        sort_order: 10,
        active: true
      )

      # Compliant baseline returns media payload
      get "/api/v1/public/history_milestones"
      expect(response).to have_http_status(:ok)
      item = response.parsed_body["history_milestones"].find { |m| m["id"] == milestone.id }
      expect(item.dig("media", "id")).to eq(attached_media.id)

      # Out-of-band DB mutation: depicts_alcohol_or_tobacco -> true
      attached_media.update_columns(depicts_alcohol_or_tobacco: true)
      get "/api/v1/public/history_milestones"
      expect(response).to have_http_status(:ok)
      item = response.parsed_body["history_milestones"].find { |m| m["id"] == milestone.id }
      expect(item["media"]).to be_nil

      # Out-of-band DB mutation: usage_scope -> gated_alcohol
      attached_media.update_columns(depicts_alcohol_or_tobacco: false, usage_scope: "gated_alcohol")
      get "/api/v1/public/history_milestones"
      expect(response).to have_http_status(:ok)
      item = response.parsed_body["history_milestones"].find { |m| m["id"] == milestone.id }
      expect(item["media"]).to be_nil

      # Out-of-band DB mutation: placeholder license_status in production mode
      attached_media.update_columns(usage_scope: "open_corporate", license_status: "placeholder")
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/history_milestones"
      expect(response).to have_http_status(:ok)
      item = response.parsed_body["history_milestones"].find { |m| m["id"] == milestone.id }
      expect(item["media"]).to be_nil
    end
  end

  describe "admin GET /api/v1/admin/media_assets?eligible_for=open_corporate" do
    let!(:older_open_media) do
      MediaAsset.create!(
        object_key: "open/picker-older-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/open/picker-older.jpg",
        alt_text: "Older open corporate photo",
        license_status: "ambros_official",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false,
        created_at: 2.days.ago
      )
    end

    let!(:newer_archival_media) do
      MediaAsset.create!(
        object_key: "archival/picker-newer-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/archival/picker-newer.jpg",
        alt_text: "Newer archival corporate photo",
        license_status: "licensed",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false,
        created_at: 1.hour.ago
      )
    end

    let!(:placeholder_open_media) do
      MediaAsset.create!(
        object_key: "open/picker-placeholder-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/open/picker-placeholder.jpg",
        alt_text: "Placeholder corporate photo",
        license_status: "placeholder",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false,
        created_at: 10.minutes.ago
      )
    end

    let!(:gated_alcohol_media) do
      MediaAsset.create!(
        object_key: "gated/picker-alcohol-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/gated/picker-alcohol.jpg",
        alt_text: "Gated alcohol asset",
        license_status: "licensed",
        usage_scope: "gated_alcohol",
        depicts_alcohol_or_tobacco: true,
        needs_supplier_clearance: false
      )
    end

    let!(:archival_alcohol_flagged) do
      MediaAsset.create!(
        object_key: "archival/picker-alcohol-flag-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/archival/picker-alcohol-flag.jpg",
        alt_text: "Archival asset depicting alcohol",
        license_status: "ambros_official",
        usage_scope: "archival_corporate",
        depicts_alcohol_or_tobacco: true,
        needs_supplier_clearance: false
      )
    end

    let!(:current_guam_media) do
      MediaAsset.create!(
        object_key: "cg/picker-current-guam-#{SecureRandom.hex(3)}.jpg",
        public_url: "https://media.shimizu-technology.com/cg/picker-current-guam.jpg",
        alt_text: "Current Guam consumer asset",
        license_status: "ambros_official",
        usage_scope: "current_guam",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )
    end

    it "returns only non-alcohol open_corporate and archival_corporate assets ordered by created_at desc for super_admin and marketing" do
      [ sa_headers, marketing_headers ].each do |headers|
        get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }, headers: headers
        expect(response).to have_http_status(:ok)

        ids = response.parsed_body["media_assets"].map { |a| a["id"] }
        expect(ids).to include(placeholder_open_media.id, newer_archival_media.id, older_open_media.id)
        expect(ids.index(placeholder_open_media.id)).to be < ids.index(newer_archival_media.id)
        expect(ids.index(newer_archival_media.id)).to be < ids.index(older_open_media.id)
        expect(ids).not_to include(gated_alcohol_media.id, archival_alcohol_flagged.id, current_guam_media.id)
      end
    end

    it "excludes placeholder/unserveable assets in production mode when eligible_for=open_corporate" do
      allow(PlatformMode).to receive(:current).and_return("production")

      get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }, headers: marketing_headers
      expect(response).to have_http_status(:ok)

      ids = response.parsed_body["media_assets"].map { |a| a["id"] }
      expect(ids).to include(newer_archival_media.id, older_open_media.id)
      expect(ids).not_to include(placeholder_open_media.id, gated_alcohol_media.id, archival_alcohol_flagged.id, current_guam_media.id)
    end

    it "returns 403 for disallowed roles (including global hr_manager) and 401 when unauthenticated" do
      [ hr_headers, global_hr_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }, headers: headers
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("insufficient_permission")
      end

      get "/api/v1/admin/media_assets", params: { eligible_for: "open_corporate" }
      expect(response).to have_http_status(:unauthorized)
    end
  end
end
