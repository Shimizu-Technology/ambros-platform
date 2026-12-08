require "rails_helper"

RSpec.describe "Branches, Service Markets, and Announcements API", type: :request do
  before do
    configure_test_clerk_jwks!
  end

  let!(:guam) do
    Branch.create!(
      slug: "guam-hq-spec",
      name: "Guam HQ Spec",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      address: "Harmon Industrial Park, Guam",
      map_url: "https://maps.google.com/?q=Harmon+Guam",
      phone: "+1 (671) 000-1949",
      contact_email: "guam-spec@example.test",
      hours_json: {
        "warehouse" => [ { "days" => "Mon – Fri", "hours" => "7:30 AM – 4:30 PM ChST" } ],
        "office" => [ { "days" => "Mon – Fri", "hours" => "8:00 AM – 5:00 PM ChST" } ]
      },
      sort_order: 1,
      active: true
    )
  end

  let!(:saipan) do
    Branch.create!(
      slug: "saipan-marpac-spec",
      name: "MarPac Saipan Spec",
      territory_code: "MP",
      timezone: "Pacific/Guam",
      address: "Lower Base, Saipan",
      map_url: "https://maps.google.com/?q=Saipan",
      phone: "+1 (670) 000-1974",
      contact_email: "saipan-spec@example.test",
      external_consumer_url: "https://currentcnmi.com",
      external_consumer_label: "Visit Current CNMI",
      hours_json: {
        "warehouse" => [ { "days" => "Mon – Fri", "hours" => "7:30 AM – 4:30 PM ChST" } ]
      },
      sort_order: 2,
      active: true
    )
  end

  let!(:samoa) do
    Branch.create!(
      slug: "american-samoa-sopac-spec",
      name: "SoPac American Samoa Spec",
      territory_code: "AS",
      timezone: "Pacific/Pago_Pago",
      sort_order: 3,
      active: true
    )
  end

  let!(:yap_market) do
    ServiceMarket.create!(
      slug: "fsm-yap-spec",
      name: "Yap",
      region_group: "fsm",
      serving_branch: guam,
      description: "Export consolidation to Yap State",
      sort_order: 1,
      active: true
    )
  end

  let!(:majuro_market) do
    ServiceMarket.create!(
      slug: "rmi-majuro-spec",
      name: "Majuro / Kwajalein",
      region_group: "marshall_islands",
      serving_branch: guam,
      description: "Export consolidation to RMI",
      sort_order: 2,
      active: true
    )
  end

  let!(:live_global_announcement) do
    Announcement.create!(
      title: "Holiday Warehouse Hours",
      body: "All Oceania warehouses operate 8:00 AM – 12:00 PM on Friday.",
      cta_label: "View Hubs",
      cta_url: "/oceania",
      branch: nil,
      timezone: "Pacific/Guam",
      starts_at: 2.hours.ago,
      ends_at: 2.days.from_now,
      active: true
    )
  end

  let!(:live_saipan_announcement) do
    Announcement.create!(
      title: "Saipan Will-Call Window",
      body: "Lower Base will-call closes at 3:00 PM today.",
      cta_label: "Visit Current CNMI",
      cta_url: "https://currentcnmi.com",
      branch: saipan,
      timezone: "Pacific/Guam",
      starts_at: 1.hour.ago,
      ends_at: 1.day.from_now,
      active: true
    )
  end

  let!(:live_guam_announcement) do
    Announcement.create!(
      title: "Harmon Dock Notice",
      body: "Bay 2 open for early pickup.",
      branch: guam,
      timezone: "Pacific/Guam",
      starts_at: 1.hour.ago,
      ends_at: 1.day.from_now,
      active: true
    )
  end

  let!(:expired_announcement) do
    Announcement.create!(
      title: "Expired Typhoon Notice",
      body: "This notice has already expired.",
      branch: nil,
      timezone: "Pacific/Guam",
      starts_at: 3.days.ago,
      ends_at: 1.minute.ago,
      active: true
    )
  end

  let!(:future_announcement) do
    Announcement.create!(
      title: "Scheduled Next Week Notice",
      body: "This notice has not started yet.",
      branch: nil,
      timezone: "Pacific/Guam",
      starts_at: 1.day.from_now,
      ends_at: 3.days.from_now,
      active: true
    )
  end

  let!(:inactive_announcement) do
    Announcement.create!(
      title: "Draft Disabled Notice",
      body: "This notice is inactive.",
      branch: nil,
      timezone: "Pacific/Guam",
      starts_at: 1.hour.ago,
      ends_at: 1.day.from_now,
      active: false
    )
  end

  def create_staff_with_headers(role:, branch: nil, pickup_store: nil, mfa: true)
    sub = "user_#{role}_#{SecureRandom.hex(4)}"
    staff = StaffUser.create!(
      clerk_user_id: sub,
      email: "#{role}-#{SecureRandom.hex(4)}@example.test",
      full_name: "Synthetic #{role}",
      mfa_verified_at: mfa ? Time.current : nil
    )
    staff.staff_role_assignments.create!(role: role, branch: branch, pickup_store: pickup_store)
    token = build_staff_jwt(sub: sub, email: staff.email, email_verified: true, mfa: mfa)
    [ staff, auth_headers(token) ]
  end

  describe "Public Oceania & Announcements endpoints" do
    it "returns ordered active branches with service markets and live branch announcements" do
      get "/api/v1/public/branches"

      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      slugs = body["branches"].map { |b| b["slug"] }
      expect(slugs).to include("guam-hq-spec", "saipan-marpac-spec", "american-samoa-sopac-spec")

      guam_payload = body["branches"].find { |b| b["slug"] == "guam-hq-spec" }
      expect(guam_payload["service_markets"].map { |m| m["slug"] }).to eq(%w[fsm-yap-spec rmi-majuro-spec])
      expect(guam_payload["announcements"].map { |a| a["id"] }).to eq([ live_guam_announcement.id ])
    end

    it "returns branch hub detail by slug and 404 for unknown slug" do
      get "/api/v1/public/branches/saipan-marpac-spec"
      expect(response).to have_http_status(:ok)
      branch = response.parsed_body["branch"]
      expect(branch["external_consumer_url"]).to eq("https://currentcnmi.com")
      expect(branch["external_consumer_label"]).to eq("Visit Current CNMI")
      expect(branch["announcements"].map { |a| a["id"] }).to eq([ live_saipan_announcement.id ])

      get "/api/v1/public/branches/nonexistent-island"
      expect(response).to have_http_status(:not_found)
    end

    it "returns only currently live announcements and excludes expired, future, and inactive notices" do
      get "/api/v1/public/announcements"
      expect(response).to have_http_status(:ok)
      ids = response.parsed_body["announcements"].map { |a| a["id"] }
      expect(ids).to include(live_global_announcement.id)
      expect(ids).not_to include(
        expired_announcement.id,
        future_announcement.id,
        inactive_announcement.id,
        live_saipan_announcement.id
      )

      get "/api/v1/public/announcements", params: { branch_slug: "saipan-marpac-spec" }
      expect(response).to have_http_status(:ok)
      branch_ids = response.parsed_body["announcements"].map { |a| a["id"] }
      expect(branch_ids).to include(live_global_announcement.id, live_saipan_announcement.id)
      expect(branch_ids).not_to include(
        live_guam_announcement.id,
        expired_announcement.id,
        future_announcement.id,
        inactive_announcement.id
      )
    end
  end

  describe "unauthenticated (401) enforcement" do
    it "returns 401 for unauthenticated requests to admin branch and announcement endpoints" do
      get "/api/v1/admin/branches"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/branches/#{guam.id}"
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { phone: "+1 (671) 000-1950" } },
            as: :json
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/announcements"
      expect(response).to have_http_status(:unauthorized)

      post "/api/v1/admin/announcements",
           params: {
             announcement: {
               title: "Unauthenticated Notice",
               body: "Should be blocked.",
               starts_at: Time.current.iso8601
             }
           },
           as: :json
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/announcements/#{live_global_announcement.id}",
            params: { announcement: { title: "Unauthenticated Update" } },
            as: :json
      expect(response).to have_http_status(:unauthorized)

      delete "/api/v1/admin/announcements/#{live_global_announcement.id}"
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "5-role + cross-branch authorization matrix" do
    let!(:super_admin_headers) { create_staff_with_headers(role: "super_admin", mfa: true).last }
    let!(:marketing_headers) { create_staff_with_headers(role: "marketing", mfa: false).last }
    let!(:saipan_manager_headers) { create_staff_with_headers(role: "branch_manager", branch: saipan, mfa: false).last }
    let!(:hr_manager_headers) { create_staff_with_headers(role: "hr_manager", mfa: true).last }
    let!(:rewards_ops_headers) { create_staff_with_headers(role: "rewards_ops", mfa: false).last }

    it "allows super_admin to manage all branches (including HQ fields) and global/branch announcements with audit logs" do
      get "/api/v1/admin/branches", headers: super_admin_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).to include(guam.id, saipan.id, samoa.id)

      expect do
        patch "/api/v1/admin/branches/#{guam.id}",
              params: { branch: { phone: "+1 (671) 000-1950", sort_order: 5 } },
              headers: super_admin_headers,
              as: :json
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:ok)
      expect(guam.reload.sort_order).to eq(5)
      expect(AuditLog.last.action).to eq("branch.updated")

      # No-op branch update writes no audit row
      expect do
        patch "/api/v1/admin/branches/#{guam.id}",
              params: { branch: { phone: "+1 (671) 000-1950" } },
              headers: super_admin_headers,
              as: :json
      end.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:ok)

      expect do
        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Global Holiday Closure",
                 body: "Closed for regional holiday.",
                 branch_id: nil,
                 timezone: "Pacific/Guam",
                 starts_at: 1.hour.ago.iso8601,
                 ends_at: 2.days.from_now.iso8601,
                 active: true
               }
             },
             headers: super_admin_headers,
             as: :json
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:created)
      created_id = response.parsed_body.dig("announcement", "id")

      # No-op announcement update writes no audit row
      expect do
        patch "/api/v1/admin/announcements/#{created_id}",
              params: { announcement: { title: "Global Holiday Closure" } },
              headers: super_admin_headers,
              as: :json
      end.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:ok)

      expect do
        delete "/api/v1/admin/announcements/#{created_id}", headers: super_admin_headers
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:ok)
    end

    it "forbids marketing from branch profile endpoints (403) while allowing global and branch announcements" do
      get "/api/v1/admin/branches", headers: marketing_headers
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/admin/branches/#{guam.id}", headers: marketing_headers
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { phone: "+1 (671) 000-1950" } },
            headers: marketing_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/admin/announcements", headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["can_manage_global"]).to be(true)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).to include(guam.id, saipan.id, samoa.id)

      # Global announcement CRUD
      expect do
        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Marketing Global Notice",
                 body: "Oceania holiday delivery schedule.",
                 branch_id: nil,
                 timezone: "Pacific/Guam",
                 starts_at: 1.hour.ago.iso8601,
                 ends_at: 2.days.from_now.iso8601,
                 active: true
               }
             },
             headers: marketing_headers,
             as: :json
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:created)
      global_id = response.parsed_body.dig("announcement", "id")

      # Branch-scoped announcement CRUD
      expect do
        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Marketing Saipan Notice",
                 body: "Saipan special hours.",
                 branch_id: saipan.id,
                 timezone: "Pacific/Saipan",
                 starts_at: 1.hour.ago.iso8601,
                 ends_at: 2.days.from_now.iso8601,
                 active: true
               }
             },
             headers: marketing_headers,
             as: :json
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:created)
      branch_ann_id = response.parsed_body.dig("announcement", "id")

      delete "/api/v1/admin/announcements/#{global_id}", headers: marketing_headers
      expect(response).to have_http_status(:ok)

      delete "/api/v1/admin/announcements/#{branch_ann_id}", headers: marketing_headers
      expect(response).to have_http_status(:ok)
    end

    it "strictly isolates branch_manager to their assigned branch and returns 403 for other branches and global announcements" do
      # Lists only assigned branch
      get "/api/v1/admin/branches", headers: saipan_manager_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).to eq([ saipan.id ])

      # Own branch GET & PATCH succeed
      get "/api/v1/admin/branches/#{saipan.id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:ok)

      expect do
        patch "/api/v1/admin/branches/#{saipan.id}",
              params: {
                branch: {
                  hours_json: {
                    "warehouse" => [ { "days" => "Mon – Fri", "hours" => "8:00 AM – 4:00 PM ChST" } ]
                  }
                }
              },
              headers: saipan_manager_headers,
              as: :json
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:ok)

      # HQ-level fields (active, sort_order, name, timezone) are locked to super_admin
      original_name = saipan.name
      original_timezone = saipan.timezone
      original_sort_order = saipan.sort_order

      expect do
        patch "/api/v1/admin/branches/#{saipan.id}",
              params: {
                branch: {
                  active: false,
                  sort_order: 99,
                  name: "Unauthorized Rename",
                  timezone: "UTC"
                }
              },
              headers: saipan_manager_headers,
              as: :json
      end.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:ok)
      saipan.reload
      expect(saipan.active).to be(true)
      expect(saipan.sort_order).to eq(original_sort_order)
      expect(saipan.name).to eq(original_name)
      expect(saipan.timezone).to eq(original_timezone)

      # Other branch GET & PATCH return 403
      get "/api/v1/admin/branches/#{guam.id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { phone: "+1 (671) 000-9999" } },
            headers: saipan_manager_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      # Announcements list includes ONLY Saipan announcements
      get "/api/v1/admin/announcements", headers: saipan_manager_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["announcements"].map { |a| a["id"] }).to eq([ live_saipan_announcement.id ])

      # Creating own-branch announcement succeeds
      expect do
        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Saipan Afternoon Closure",
                 body: "Closing at 2 PM for inventory.",
                 branch_id: saipan.id,
                 timezone: "Pacific/Guam",
                 starts_at: 1.hour.ago.iso8601,
                 ends_at: 1.day.from_now.iso8601,
                 active: true
               }
             },
             headers: saipan_manager_headers,
             as: :json
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:created)
      saipan_ann_id = response.parsed_body.dig("announcement", "id")

      # Editing & deleting own-branch announcement succeeds
      patch "/api/v1/admin/announcements/#{saipan_ann_id}",
            params: { announcement: { title: "Saipan Updated Closure" } },
            headers: saipan_manager_headers,
            as: :json
      expect(response).to have_http_status(:ok)

      # Attempting to reassign own announcement to global or Guam returns 403
      patch "/api/v1/admin/announcements/#{saipan_ann_id}",
            params: { announcement: { branch_id: nil } },
            headers: saipan_manager_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      delete "/api/v1/admin/announcements/#{saipan_ann_id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:ok)

      # Creating global (branch_id: nil) or Guam announcement returns 403
      post "/api/v1/admin/announcements",
           params: {
             announcement: {
               title: "Unauthorized Global",
               body: "Should be rejected.",
               branch_id: nil,
               starts_at: Time.current.iso8601
             }
           },
           headers: saipan_manager_headers,
           as: :json
      expect(response).to have_http_status(:forbidden)

      post "/api/v1/admin/announcements",
           params: {
             announcement: {
               title: "Unauthorized Guam",
               body: "Should be rejected.",
               branch_id: guam.id,
               starts_at: Time.current.iso8601
             }
           },
           headers: saipan_manager_headers,
           as: :json
      expect(response).to have_http_status(:forbidden)

      # Editing or deleting global or Guam announcements returns 403
      patch "/api/v1/admin/announcements/#{live_global_announcement.id}",
            params: { announcement: { title: "Hijack Global" } },
            headers: saipan_manager_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      delete "/api/v1/admin/announcements/#{live_global_announcement.id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/announcements/#{live_guam_announcement.id}",
            params: { announcement: { title: "Hijack Guam" } },
            headers: saipan_manager_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      delete "/api/v1/admin/announcements/#{live_guam_announcement.id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)
    end

    it "returns 403 to hr_manager and rewards_ops on all branch and announcement admin endpoints" do
      [ hr_manager_headers, rewards_ops_headers ].each do |headers|
        get "/api/v1/admin/branches", headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/branches/#{guam.id}",
              params: { branch: { phone: "+1 (671) 000-9998" } },
              headers: headers,
              as: :json
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/announcements", headers: headers
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Unauthorized",
                 body: "Blocked",
                 starts_at: Time.current.iso8601
               }
             },
             headers: headers,
             as: :json
        expect(response).to have_http_status(:forbidden)
      end
    end
  end

  describe "URL, timezone, and open-corporate media guards" do
    let!(:super_admin_headers) { create_staff_with_headers(role: "super_admin", mfa: true).last }

    it "rejects invalid IANA timezones and non-HTTPS URLs on branches with 422" do
      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { timezone: "Mars/Olympus_Mons" } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { map_url: "javascript:alert(1)" } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      patch "/api/v1/admin/branches/#{saipan.id}",
            params: { branch: { external_consumer_url: "http://currentcnmi.com" } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "rejects unsafe cta_url (including open-redirect bypasses) and invalid date windows on announcements with 422" do
      [
        "javascript:alert(1)",
        "data:text/html,hi",
        "http://example.com",
        "//evil.com",
        "/\\evil.com",
        "/\t/evil.com",
        "/ evil.com"
      ].each do |bad_url|
        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Bad URL Test",
                 body: "Body",
                 cta_url: bad_url,
                 starts_at: Time.current.iso8601
               }
             },
             headers: super_admin_headers,
             as: :json
        expect(response).to have_http_status(:unprocessable_content), "Expected 422 for cta_url=#{bad_url.inspect}"
      end

      now = Time.current
      post "/api/v1/admin/announcements",
           params: {
             announcement: {
               title: "Inverted Window",
               body: "Body",
               starts_at: now.iso8601,
               ends_at: (now - 1.hour).iso8601
             }
           },
           headers: super_admin_headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "returns 422 (never 500) for nonexistent or non-numeric branch_id on announcements" do
      [ 999_999, "999999", "abc", "1abc", 0, -5 ].each do |bad_branch_id|
        post "/api/v1/admin/announcements",
             params: {
               announcement: {
                 title: "Bad Branch ID",
                 body: "Should return 422.",
                 branch_id: bad_branch_id,
                 starts_at: Time.current.iso8601
               }
             },
             headers: super_admin_headers,
             as: :json
        expect(response).to have_http_status(:unprocessable_content), "Expected 422 for branch_id=#{bad_branch_id.inspect}"
      end

      patch "/api/v1/admin/announcements/#{live_global_announcement.id}",
            params: { announcement: { branch_id: 999_999 } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      patch "/api/v1/admin/announcements/#{live_global_announcement.id}",
            params: { announcement: { branch_id: "not-a-number" } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "rejects malformed hours_json payloads on branches with 422" do
      bad_hours_payloads = [
        "not-an-object",
        { "warehouse" => "x" },
        { "unknown_section" => [] },
        { "warehouse" => Array.new(15) { { "days" => "Mon", "hours" => "9:00 AM - 5:00 PM" } } },
        { "warehouse" => [ { "days" => "", "hours" => "9:00 AM - 5:00 PM" } ] },
        { "warehouse" => [ { "days" => "a" * 81, "hours" => "9:00 AM - 5:00 PM" } ] },
        { "warehouse" => [ { "days" => 123, "hours" => "9:00 AM - 5:00 PM" } ] },
        { "office" => [ { "days" => "Mon", "hours" => "9:00 AM - 5:00 PM", "extra" => "nope" } ] }
      ]

      bad_hours_payloads.each do |payload|
        patch "/api/v1/admin/branches/#{guam.id}",
              params: { branch: { hours_json: payload } },
              headers: super_admin_headers,
              as: :json
        expect(response).to have_http_status(:unprocessable_content), "Expected 422 for hours_json=#{payload.inspect}"
      end
    end

    it "enforces open-corporate media guards and production clearance on branch crest/hero media slots" do
      alcohol_media = MediaAsset.create!(
        object_key: "gated/beer-shot-#{SecureRandom.hex(4)}.jpg",
        alt_text: "Gated alcohol media",
        license_status: "ambros_official",
        usage_scope: "gated_alcohol",
        depicts_alcohol_or_tobacco: true,
        needs_supplier_clearance: false
      )

      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { hero_media_id: alcohol_media.id } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      placeholder_media = MediaAsset.create!(
        object_key: "open/placeholder-#{SecureRandom.hex(4)}.jpg",
        alt_text: "Placeholder warehouse",
        license_status: "placeholder",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )

      allow(PlatformMode).to receive(:current).and_return("production")
      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { crest_media_id: placeholder_media.id } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)

      approved_media = MediaAsset.create!(
        object_key: "open/approved-crest-#{SecureRandom.hex(4)}.svg",
        alt_text: "Approved Guam HQ crest",
        license_status: "ambros_official",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false
      )

      patch "/api/v1/admin/branches/#{guam.id}",
            params: { branch: { crest_media_id: approved_media.id } },
            headers: super_admin_headers,
            as: :json
      expect(response).to have_http_status(:ok)
    end
  end
end
