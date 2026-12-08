require "rails_helper"

RSpec.describe "Community Initiatives & Curated Events API", type: :request do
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
      clerk_user_id: "user_events_super_admin",
      email: "events-super-admin@example.test",
      full_name: "Synthetic Super Admin"
    )
    user.staff_role_assignments.create!(role: "super_admin")
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_events_marketing",
      email: "events-marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    user.staff_role_assignments.create!(role: "marketing")
    user
  end

  let!(:hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_events_hr",
      email: "events-hr@example.test",
      full_name: "Synthetic HR Manager"
    )
    user.staff_role_assignments.create!(role: "hr_manager", branch: guam)
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_events_branch",
      email: "events-branch@example.test",
      full_name: "Synthetic Branch Manager"
    )
    user.staff_role_assignments.create!(role: "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_events_rewards",
      email: "events-rewards@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    user.staff_role_assignments.create!(role: "rewards_ops", pickup_store: store)
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }
  let(:hr_headers) { auth_headers(build_staff_jwt(sub: hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:branch_headers) { auth_headers(build_staff_jwt(sub: branch_manager.clerk_user_id)) }
  let(:rewards_headers) { auth_headers(build_staff_jwt(sub: rewards_ops_user.clerk_user_id)) }

  let!(:open_licensed_media) do
    MediaAsset.create!(
      object_key: "community/open-recycling.jpg",
      public_url: "https://media.shimizu-technology.com/community/open-recycling.jpg",
      alt_text: "School recycling bins on Guam",
      license_status: "ambros_official",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      usage_scope: "open_corporate"
    )
  end

  let!(:gated_alcohol_media) do
    MediaAsset.create!(
      object_key: "events/wine-glass-showcase.jpg",
      public_url: "https://media.shimizu-technology.com/events/wine-glass-showcase.jpg",
      alt_text: "Fine wine tasting showcase for adults 21+",
      license_status: "licensed",
      depicts_alcohol_or_tobacco: true,
      needs_supplier_clearance: false,
      usage_scope: "gated_alcohol"
    )
  end

  let!(:placeholder_open_media) do
    MediaAsset.create!(
      object_key: "community/placeholder-relief.jpg",
      public_url: "https://media.shimizu-technology.com/community/placeholder-relief.jpg",
      alt_text: "Placeholder relief photo",
      license_status: "placeholder",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      usage_scope: "open_corporate"
    )
  end

  before do
    configure_test_clerk_jwks!
  end

  describe "5-role RBAC matrix and audit logs" do
    it "allows super_admin and marketing full CRUD on community_initiatives and records audit logs" do
      [ sa_headers, marketing_headers ].each_with_index do |headers, idx|
        slug = "school-cleanup-#{idx}"

        expect do
          post "/api/v1/admin/community_initiatives",
               params: {
                 slug: slug,
                 title: "Island School Cleanup #{idx}",
                 metric_highlight: "5,000+ lbs collected",
                 body: "Community coastal cleanup across island villages.",
                 media_id: open_licensed_media.id,
                 sort_order: idx + 1,
                 active: true
               },
               as: :json,
               headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:created)
        id = response.parsed_body.dig("community_initiative", "id")
        expect(AuditLog.order(id: :desc).first.action).to eq("community_initiative.created")

        get "/api/v1/admin/community_initiatives", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["community_initiatives"].map { |i| i["slug"] }).to include(slug)

        expect do
          patch "/api/v1/admin/community_initiatives/#{id}",
                params: { title: "Updated Cleanup #{idx}", active: false },
                as: :json,
                headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("community_initiative", "active")).to be(false)
        expect(AuditLog.order(id: :desc).first.action).to eq("community_initiative.updated")

        expect do
          delete "/api/v1/admin/community_initiatives/#{id}", headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:ok)
        expect(AuditLog.order(id: :desc).first.action).to eq("community_initiative.deleted")
      end
    end

    it "allows super_admin and marketing full CRUD on curated_events and records audit logs" do
      [ sa_headers, marketing_headers ].each_with_index do |headers, idx|
        slug = "signature-event-#{idx}"

        expect do
          post "/api/v1/admin/curated_events",
               params: {
                 slug: slug,
                 title: "Signature Event #{idx}",
                 site_scope: "ambros",
                 timezone: "Pacific/Guam",
                 starts_at: "2027-08-10T08:00:00Z",
                 ends_at: "2027-08-10T12:00:00Z",
                 venue: "Tumon Bay",
                 summary: "Annual community gathering.",
                 partner_link_url: "https://golf.shimizu-technology.com/events/#{idx}",
                 source_kind: "curated",
                 age_gate_21: false,
                 branch_id: guam.id,
                 media_id: open_licensed_media.id,
                 active: true
               },
               as: :json,
               headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:created)
        id = response.parsed_body.dig("curated_event", "id")
        expect(AuditLog.order(id: :desc).first.action).to eq("curated_event.created")

        get "/api/v1/admin/curated_events", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["curated_events"].map { |e| e["slug"] }).to include(slug)

        expect do
          patch "/api/v1/admin/curated_events/#{id}",
                params: { age_gate_21: true, media_id: gated_alcohol_media.id },
                as: :json,
                headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("curated_event", "age_gate_21")).to be(true)
        expect(AuditLog.order(id: :desc).first.action).to eq("curated_event.updated")

        expect do
          delete "/api/v1/admin/curated_events/#{id}", headers: headers
        end.to change(AuditLog, :count).by(1)

        expect(response).to have_http_status(:ok)
        expect(AuditLog.order(id: :desc).first.action).to eq("curated_event.deleted")
      end
    end

    it "returns 403 for hr_manager, branch_manager, and rewards_ops on community_initiatives and curated_events" do
      initiative = CommunityInitiative.create!(
        slug: "existing-initiative",
        title: "Existing Initiative",
        body: "Community body."
      )
      event = CuratedEvent.create!(
        slug: "existing-event",
        title: "Existing Event",
        starts_at: Time.utc(2027, 7, 1, 8, 0, 0),
        summary: "Summary text."
      )

      [ hr_headers, branch_headers, rewards_headers ].each do |headers|
        get "/api/v1/admin/community_initiatives", headers: headers
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/community_initiatives",
             params: { slug: "blocked-ci", title: "Blocked", body: "Blocked" },
             as: :json,
             headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/community_initiatives/#{initiative.id}",
              params: { title: "Blocked Update" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden)

        delete "/api/v1/admin/community_initiatives/#{initiative.id}", headers: headers
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/curated_events", headers: headers
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/curated_events",
             params: { slug: "blocked-ev", title: "Blocked", starts_at: "2027-08-01T00:00:00Z", summary: "Blocked" },
             as: :json,
             headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/curated_events/#{event.id}",
              params: { title: "Blocked Event Update" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden)

        delete "/api/v1/admin/curated_events/#{event.id}", headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end
  end

  describe "compliance guards (422)" do
    it "refuses attaching alcohol/non-open media to community_initiatives and ungated curated_events" do
      post "/api/v1/admin/community_initiatives",
           params: {
             slug: "bad-media-initiative",
             title: "Bad Media Initiative",
             body: "Should reject alcohol media.",
             media_id: gated_alcohol_media.id
           },
           as: :json,
           headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["media"]).to be_present

      post "/api/v1/admin/curated_events",
           params: {
             slug: "ungated-alcohol-event",
             title: "Ungated Event",
             starts_at: "2027-08-10T08:00:00Z",
             summary: "Should reject alcohol media while age_gate_21 is false.",
             age_gate_21: false,
             media_id: gated_alcohol_media.id
           },
           as: :json,
           headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["media"]).to be_present
    end

    it "refuses javascript: and http: URLs on rules_pdf_url and partner_link_url" do
      post "/api/v1/admin/curated_events",
           params: {
             slug: "bad-urls-event",
             title: "Bad URLs Event",
             starts_at: "2027-08-10T08:00:00Z",
             summary: "Testing URL validation.",
             rules_pdf_url: "javascript:alert(1)",
             partner_link_url: "http://insecure.example.com/event"
           },
           as: :json,
           headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["rules_pdf_url"]).to include("must be a valid https:// URL")
      expect(response.parsed_body["details"]["partner_link_url"]).to include("must be a valid https:// URL")
    end

    it "refuses sample events and unserveable placeholder media in production mode" do
      allow(PlatformMode).to receive(:current).and_return("production")

      post "/api/v1/admin/curated_events",
           params: {
             slug: "prod-sample-event",
             title: "Sample Event",
             starts_at: "2027-08-10T08:00:00Z",
             summary: "Sample event blocked in production.",
             is_sample: true,
             active: true
           },
           as: :json,
           headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["is_sample"]).to be_present

      post "/api/v1/admin/community_initiatives",
           params: {
             slug: "prod-placeholder-ci",
             title: "Placeholder CI",
             body: "Blocked in production.",
             media_id: placeholder_open_media.id
           },
           as: :json,
           headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["media"]).to be_present
    end

    it "protects MediaAsset from flipping to alcohol/non-open while attached to community_initiatives or ungated events" do
      CommunityInitiative.create!(
        slug: "attached-ci",
        title: "Attached CI",
        body: "Attached open media.",
        media: open_licensed_media
      )

      patch "/api/v1/admin/media_assets/#{open_licensed_media.id}",
            params: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["usage_scope"]).to be_present
      expect(response.parsed_body["details"]["depicts_alcohol_or_tobacco"]).to be_present

      CommunityInitiative.delete_all

      CuratedEvent.create!(
        slug: "attached-ungated-event",
        title: "Attached Ungated Event",
        starts_at: Time.utc(2027, 8, 10, 8, 0, 0),
        summary: "Ungated event with open media.",
        age_gate_21: false,
        media: open_licensed_media
      )

      patch "/api/v1/admin/media_assets/#{open_licensed_media.id}",
            params: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]["usage_scope"]).to be_present
    end
  end

  describe "public endpoints" do
    let!(:ci_second) do
      CommunityInitiative.create!(
        slug: "second-ci",
        title: "Second Initiative",
        metric_highlight: "200+ volunteers",
        body: "Second body.",
        sort_order: 20,
        active: true
      )
    end

    let!(:ci_first) do
      CommunityInitiative.create!(
        slug: "first-ci",
        title: "First Initiative",
        metric_highlight: "11M+ cans",
        body: "First body.",
        media: open_licensed_media,
        sort_order: 10,
        active: true
      )
    end

    let!(:ci_inactive) do
      CommunityInitiative.create!(
        slug: "inactive-ci",
        title: "Inactive Initiative",
        body: "Should not appear publicly.",
        sort_order: 1,
        active: false
      )
    end

    let!(:open_ambros_event) do
      CuratedEvent.create!(
        slug: "open-fishing-derby",
        title: "Annual Fishing Derby",
        site_scope: "ambros",
        starts_at: Time.utc(2027, 7, 18, 20, 0, 0),
        venue: "Hagatna Boat Basin",
        summary: "Family-friendly island fishing tournament.",
        rules_pdf_url: "https://media.shimizu-technology.com/docs/derby.pdf",
        source_kind: "curated",
        age_gate_21: false,
        branch: guam,
        media: open_licensed_media,
        active: true
      )
    end

    let!(:gated_both_event) do
      CuratedEvent.create!(
        slug: "wine-soiree-21",
        title: "Ambros Wine Soiree",
        site_scope: "both",
        starts_at: Time.utc(2027, 9, 12, 8, 0, 0),
        venue: "Tumon Bay Ballroom",
        summary: "Adult tasting showcase.",
        source_kind: "curated",
        age_gate_21: true,
        branch: guam,
        media: gated_alcohol_media,
        active: true
      )
    end

    let!(:current_only_event) do
      CuratedEvent.create!(
        slug: "current-nightlife-only",
        title: "Current Nightlife Event",
        site_scope: "current",
        starts_at: Time.utc(2027, 8, 1, 10, 0, 0),
        summary: "Current Guam only.",
        age_gate_21: true,
        active: true
      )
    end

    let!(:sample_event) do
      CuratedEvent.create!(
        slug: "preview-sample-event",
        title: "Preview Sample Event",
        site_scope: "ambros",
        starts_at: Time.utc(2027, 11, 1, 8, 0, 0),
        summary: "Preview-only sample.",
        age_gate_21: false,
        is_sample: true,
        active: true
      )
    end

    it "returns active community_initiatives ordered by sort_order, id" do
      get "/api/v1/public/community_initiatives"
      expect(response).to have_http_status(:ok)

      slugs = response.parsed_body["community_initiatives"].map { |i| i["slug"] }
      expect(slugs).to eq([ "first-ci", "second-ci" ])
      expect(response.parsed_body["community_initiatives"].first["media"]["url"]).to eq(open_licensed_media.public_url)
    end

    it "filters public events by site_scope=ambros, omits alcohol media on list payloads, and hides samples in production" do
      get "/api/v1/public/events", params: { site_scope: "ambros" }
      expect(response).to have_http_status(:ok)

      events = response.parsed_body["events"]
      slugs = events.map { |e| e["slug"] }
      expect(slugs).to eq([ "open-fishing-derby", "wine-soiree-21", "preview-sample-event" ])

      open_item = events.find { |e| e["slug"] == "open-fishing-derby" }
      gated_item = events.find { |e| e["slug"] == "wine-soiree-21" }

      expect(open_item["media"]["url"]).to eq(open_licensed_media.public_url)
      expect(gated_item["age_gate_21"]).to be(true)
      expect(gated_item["media"]).to be_nil

      # In production mode, is_sample events are excluded from both list and detail
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/events", params: { site_scope: "ambros" }
      expect(response.parsed_body["events"].map { |e| e["slug"] }).to eq([ "open-fishing-derby", "wine-soiree-21" ])

      get "/api/v1/public/events/preview-sample-event"
      expect(response).to have_http_status(:not_found)
    end

    it "returns event detail with compliant OG metadata on GET /api/v1/public/events/:slug" do
      get "/api/v1/public/events/wine-soiree-21"
      expect(response).to have_http_status(:ok)

      body = response.parsed_body
      expect(body.dig("event", "age_gate_21")).to be(true)
      expect(body.dig("og", "age_restricted")).to be(true)
      expect(body.dig("og", "description")).to include("21+ · Enjoy responsibly")
      expect(body.dig("og", "description")).to end_with("21+ only.")
      expect(body.dig("og", "image_url")).to be_nil

      get "/api/v1/public/events/open-fishing-derby"
      expect(response).to have_http_status(:ok)
      open_body = response.parsed_body
      expect(open_body.dig("event", "age_gate_21")).to be(false)
      expect(open_body.dig("og", "age_restricted")).to be(false)
      expect(open_body.dig("og", "image_url")).to eq(open_licensed_media.public_url)
    end
  end
end
