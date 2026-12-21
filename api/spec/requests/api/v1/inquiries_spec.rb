require "rails_helper"

RSpec.describe "5-Door Routed Inquiries API, Encryption, Throttling & Admin Queue RBAC", type: :request do
  include ActiveJob::TestHelper

  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
      b.contact_email = "guam-desk@ambros-synthetic.example"
    end
  end

  let!(:saipan) do
    Branch.find_or_create_by!(slug: "saipan-marpac") do |b|
      b.name = "Saipan Branch"
      b.territory_code = "MP"
      b.timezone = "Pacific/Saipan"
      b.contact_email = "saipan-desk@ambros-synthetic.example"
    end
  end

  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_inq_super_admin",
      email: "inq-super@example.test",
      full_name: "Synthetic Super Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_inq_marketing",
      email: "inq-marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    LegacyStaffRoles.assign!(user, "marketing")
    user
  end

  let!(:saipan_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_inq_saipan_mgr",
      email: "inq-saipan-mgr@example.test",
      full_name: "Synthetic Saipan Manager"
    )
    LegacyStaffRoles.assign!(user, "branch_manager", branch: saipan)
    user
  end

  let!(:guam_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_inq_guam_mgr",
      email: "inq-guam-mgr@example.test",
      full_name: "Synthetic Guam Manager"
    )
    LegacyStaffRoles.assign!(user, "branch_manager", branch: guam)
    user
  end

  let!(:hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_inq_hr",
      email: "inq-hr@example.test",
      full_name: "Synthetic HR Manager"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch: guam)
    user
  end

  let!(:rewards_ops_user) do
    store = PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
    user = StaffUser.create!(
      clerk_user_id: "user_inq_rewards_ops",
      email: "inq-rewards-ops@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    LegacyStaffRoles.assign!(user, "rewards_ops", pickup_store: store)
    user
  end

  let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }
  let(:marketing_headers) { auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id)) }
  let(:saipan_headers) { auth_headers(build_staff_jwt(sub: saipan_manager.clerk_user_id)) }
  let(:hr_headers) { auth_headers(build_staff_jwt(sub: hr_manager.clerk_user_id, fva: [ 1, 1 ])) }
  let(:rewards_ops_headers) { auth_headers(build_staff_jwt(sub: rewards_ops_user.clerk_user_id)) }

  before do
    configure_test_clerk_jwks!
  end

  describe "POST /api/v1/public/inquiries" do
    it "routes all 5 inquiry doors to their strict code-mapped teams, encrypts PII in Postgres, and reroutes preview alerts to sandbox" do
      sent_envelopes = []
      StaffAlertEmail.custom_sender = lambda do |envelope|
        sent_envelopes << envelope
        { delivered: true, id: "re_test_#{sent_envelopes.size}" }
      end

      doors = {
        "new_account" => "sales_accounts",
        "bulk_event" => "events_orders",
        "sponsorship" => "marketing_community",
        "brand_partner" => "brand_partnerships",
        "general" => "island_desk"
      }

      doors.each do |kind, expected_team|
        details_for_kind =
          case kind
          when "sponsorship"
            { sponsorship_scope: "individual_team", event_name: "Island Cup" }
          when "bulk_event"
            { event_date: "2027-01-20", estimated_headcount: 150, estimated_cases: 25 }
          else
            {}
          end

        payload = {
          kind: kind,
          assigned_team: "spoofed_team",
          status: "closed",
          branch_slug: guam.slug,
          contact_name: "Synthetic Contact #{kind}",
          contact_email: "contact-#{kind}@example.test",
          contact_phone: "+1 (671) 000-0200",
          organization_name: "Synthetic Org #{kind}",
          message: "Testing routed inquiry flow for #{kind} door.",
          attested_21_plus: (kind == "bulk_event"),
          details_json: details_for_kind
        }

        perform_enqueued_jobs { post "/api/v1/public/inquiries", params: payload, as: :json }

        expect(response).to have_http_status(:created), "Expected 201 for #{kind}, got #{response.status}: #{response.body}"
        body = response.parsed_body
        expect(body["public_reference"]).to match(/\AINQ-\d{8}-[A-Z0-9]{6,8}\z/)
        expect(body["kind"]).to eq(kind)
        expect(body["assigned_team"]).to eq(expected_team)
        expect(body["branch_slug"]).to eq("guam-hq")
        expect(body["preview_mode"]).to be(true)
        expect(body["confirmation_message"]).to eq("Preview mode — NOT sent to Ambros HR/Sales.")
        expect(body["is_individual_team_request"]).to eq(kind == "sponsorship")

        record = Inquiry.find_by!(public_reference: body["public_reference"])
        expect(record.status).to eq("new")
        expect(record.assigned_team).to eq(expected_team)
      end

      expect(sent_envelopes.size).to eq(5)
      expect(sent_envelopes.map { |e| e[:to] }.uniq).to eq([ [ "admin@shimizu-technology.com" ] ])
      expect(sent_envelopes.all? { |e| e[:subject].start_with?("[Test site] ") }).to be(true)
      expect(NotificationDelivery.where(alert_kind: "new_inquiry").pluck(:status, :sandboxed).uniq).to eq([ [ "delivered", true ] ])

      # Verify raw SQL ciphertext in PostgreSQL does NOT contain plaintext PII or raw IP
      sponsorship = Inquiry.find_by!(kind: "sponsorship")
      raw_row = ActiveRecord::Base.connection.select_one(
        ActiveRecord::Base.sanitize_sql_array([
          "SELECT contact_name, contact_email, contact_phone, organization_name, message, details_json, submitted_ip_hash " \
          "FROM inquiries WHERE id = ?",
          sponsorship.id
        ])
      )

      expect(raw_row["contact_name"]).not_to eq("Synthetic Contact sponsorship")
      expect(raw_row["contact_name"]).not_to include("Synthetic Contact sponsorship")
      expect(raw_row["contact_email"]).not_to eq("contact-sponsorship@example.test")
      expect(raw_row["contact_email"]).not_to include("contact-sponsorship@example.test")
      expect(raw_row["contact_phone"]).not_to include("000-0200")
      expect(raw_row["organization_name"]).not_to include("Synthetic Org sponsorship")
      expect(raw_row["message"]).not_to include("Testing routed inquiry flow")
      expect(raw_row["details_json"]).not_to include("Island Cup")
      expect(raw_row["submitted_ip_hash"]).to match(/\A[0-9a-f]{64}\z/)
      expect(raw_row["submitted_ip_hash"]).not_to include("127.0.0.1")

      # Decrypted Active Record reads still return exact plaintext
      expect(sponsorship.contact_email).to eq("contact-sponsorship@example.test")
      expect(sponsorship.details_hash["event_name"]).to eq("Island Cup")
      expect(sponsorship.is_individual_team_request).to be(true)
    end

    it "rejects bulk_event without attested_21_plus=true with 422 and enforces the Postgres CHECK constraint" do
      post "/api/v1/public/inquiries",
           params: {
             kind: "bulk_event",
             branch_id: guam.id,
             contact_name: "Synthetic Organizer",
             contact_email: "organizer@example.test",
             message: "Requesting beverage quote for corporate reception.",
             attested_21_plus: false,
             details_json: { event_date: "2027-02-14", estimated_headcount: 100 }
           },
           as: :json

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "attested_21_plus")).to be_present
      expect(Inquiry.count).to eq(0)

      # Verify DB-level CHECK constraint enforces the same rule even if ActiveRecord is bypassed
      expect do
        ActiveRecord::Base.connection.execute(
          ActiveRecord::Base.sanitize_sql_array([
            "INSERT INTO inquiries (public_reference, kind, assigned_team, branch_id, contact_name, contact_email, message, attested_21_plus, is_individual_team_request, status, is_sample, created_at, updated_at) " \
            "VALUES (?, 'bulk_event', 'events_orders', ?, 'enc', 'enc', 'enc', false, false, 'new', false, NOW(), NOW())",
            "INQ-20261209-DBCHK1",
            guam.id
          ])
        )
      end.to raise_error(ActiveRecord::StatementInvalid, /inquiries_bulk_event_requires_21_plus/)
    end

    it "requires valid ISO event_date and positive headcount (1..100_000) on bulk_event inquiries" do
      base_params = {
        kind: "bulk_event",
        branch_id: guam.id,
        contact_name: "Synthetic Event Host",
        contact_email: "host@example.test",
        message: "Bulk beverage inquiry for island reception.",
        attested_21_plus: true
      }

      # Missing both event_date and headcount -> 422
      post "/api/v1/public/inquiries", params: base_params.merge(details_json: {}), as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "event_date")).to be_present
      expect(response.parsed_body.dig("details", "estimated_headcount")).to be_present

      # Missing event_date -> 422
      post "/api/v1/public/inquiries",
           params: base_params.merge(details_json: { estimated_headcount: 120 }),
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "event_date")).to be_present

      # Invalid calendar date -> 422
      post "/api/v1/public/inquiries",
           params: base_params.merge(details_json: { event_date: "2027-02-30", estimated_headcount: 120 }),
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "event_date")).to be_present

      # Missing headcount -> 422
      post "/api/v1/public/inquiries",
           params: base_params.merge(details_json: { event_date: "2027-03-15" }),
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "estimated_headcount")).to be_present

      # Out-of-range headcount (0 and > 100_000) -> 422
      [ 0, 100_001, "not-a-number" ].each do |bad_count|
        post "/api/v1/public/inquiries",
             params: base_params.merge(details_json: { event_date: "2027-03-15", estimated_headcount: bad_count }),
             as: :json
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body.dig("details", "estimated_headcount")).to be_present
      end

      expect(Inquiry.count).to eq(0)

      # Valid event_date + headcount alias + attested_21_plus: true -> 201
      post "/api/v1/public/inquiries",
           params: base_params.merge(details_json: { event_date: "2027-03-15", headcount: 250 }),
           as: :json
      expect(response).to have_http_status(:created)
      saved = Inquiry.find_by!(public_reference: response.parsed_body["public_reference"])
      expect(saved.details_hash["event_date"]).to eq("2027-03-15")
      expect(saved.details_hash["estimated_headcount"]).to eq(250)
    end

    it "still returns 201 when the email service is unreachable, and records the retried, failed alert" do
      attempts = 0
      StaffAlertEmail.custom_sender = lambda do |_envelope|
        attempts += 1
        raise Errno::EHOSTUNREACH, "Resend temporarily unreachable"
      end

      perform_enqueued_jobs do
        post "/api/v1/public/inquiries",
             params: {
               kind: "general",
               branch_id: guam.id,
               contact_name: "Synthetic Network Resilience",
               contact_email: "resilient@example.test",
               message: "Should still persist and return 201 if Resend raises."
             },
             as: :json
      end

      expect(response).to have_http_status(:created)
      expect(Inquiry.count).to eq(1)
      inquiry = Inquiry.last
      expect(inquiry.public_reference).to eq(response.parsed_body["public_reference"])
      expect(attempts).to eq(StaffAlertJob::MAX_ATTEMPTS)
      delivery = NotificationDelivery.find_by!(subject_type: "Inquiry", subject_id: inquiry.id)
      expect(delivery).to have_attributes(status: "failed", attempts: StaffAlertJob::MAX_ATTEMPTS,
                                          error_code: "provider_unavailable", last_error: "network_error")
    end

    it "still returns 201 when the alert can't even be queued" do
      allow(StaffAlertJob).to receive(:perform_later).and_raise(ActiveRecord::ConnectionNotEstablished)
      post "/api/v1/public/inquiries",
           params: { kind: "general", branch_id: guam.id, contact_name: "Synthetic Queue Outage",
                     contact_email: "queue@example.test", message: "Queue is down." },
           as: :json
      expect(response).to have_http_status(:created)
      expect(NotificationDelivery.last).to have_attributes(status: "failed", error_code: "queue_failed")
    end

    it "distinguishes sponsorship league_or_major_event vs individual_team requests" do
      post "/api/v1/public/inquiries",
           params: {
             kind: "sponsorship",
             branch_id: guam.id,
             contact_name: "League Organizer",
             contact_email: "league@example.test",
             message: "Annual island-wide tournament sponsorship inquiry.",
             sponsorship_scope: "league_or_major_event"
           },
           as: :json

      expect(response).to have_http_status(:created)
      expect(response.parsed_body["is_individual_team_request"]).to be(false)

      post "/api/v1/public/inquiries",
           params: {
             kind: "sponsorship",
             branch_id: guam.id,
             contact_name: "Team Captain",
             contact_email: "captain@example.test",
             message: "Single team jersey sponsorship request.",
             sponsorship_scope: "individual_team"
           },
           as: :json

      expect(response).to have_http_status(:created)
      expect(response.parsed_body["is_individual_team_request"]).to be(true)
    end

    it "returns 422 (never 500) for invalid/nonexistent branch, invalid email, and failed Turnstile" do
      post "/api/v1/public/inquiries",
           params: {
             kind: "general",
             branch_id: 999_999,
             contact_name: "Synthetic Caller",
             contact_email: "caller@example.test",
             message: "Hello from an invalid branch id."
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/public/inquiries",
           params: {
             kind: "general",
             branch_id: "not-an-integer",
             contact_name: "Synthetic Caller",
             contact_email: "caller@example.test",
             message: "Hello from a non-numeric branch id."
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/public/inquiries",
           params: {
             kind: "general",
             branch_slug: "unknown-island",
             contact_name: "Synthetic Caller",
             contact_email: "caller@example.test",
             message: "Hello from an unknown branch slug."
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/public/inquiries",
           params: {
             kind: "general",
             branch_id: guam.id,
             contact_name: "Synthetic Caller",
             contact_email: "not-an-email",
             message: "Testing invalid email validation."
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "contact_email")).to be_present

      turnstile_actions = []
      TurnstileVerifier.custom_verifier = lambda do |action:, **|
        turnstile_actions << action
        TurnstileVerifier::Result.new(
          success: false,
          code: "turnstile_verification_failed",
          message: "Verification check failed."
        )
      end

      post "/api/v1/public/inquiries",
           params: {
             kind: "general",
             branch_id: guam.id,
             contact_name: "Synthetic Caller",
             contact_email: "caller@example.test",
             message: "Should be rejected by Turnstile."
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("turnstile_verification_failed")
      expect(Inquiry.count).to eq(0)
      expect(turnstile_actions).to eq([ "inquiry" ])
    end

    it "throttles repeated POST /api/v1/public/inquiries requests with 429 JSON via Rack::Attack" do
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new

      begin
        payload = {
          kind: "general",
          branch_id: guam.id,
          contact_name: "Synthetic Throttled User",
          contact_email: "throttle@example.test",
          message: "Checking inquiry throttle enforcement."
        }

        Rack::Attack::INQUIRY_THROTTLE_LIMIT.times do
          post "/api/v1/public/inquiries", params: payload, as: :json, headers: { "REMOTE_ADDR" => "198.51.100.42" }
          expect(response).to have_http_status(:created)
        end

        post "/api/v1/public/inquiries", params: payload, as: :json, headers: { "REMOTE_ADDR" => "198.51.100.42" }
        expect(response).to have_http_status(:too_many_requests)
        expect(response.parsed_body["code"]).to eq("rate_limited")
        expect(response.headers["Retry-After"]).to be_present
      ensure
        Rack::Attack.cache.store = original_store
      end
    end

    it "also throttles POST /api/v1/public/inquiries.json with 429 JSON via Rack::Attack" do
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new

      begin
        payload = {
          kind: "general",
          branch_id: guam.id,
          contact_name: "Synthetic JSON Throttle User",
          contact_email: "throttle-json@example.test",
          message: "Checking .json inquiry throttle enforcement."
        }

        Rack::Attack::INQUIRY_THROTTLE_LIMIT.times do
          post "/api/v1/public/inquiries.json", params: payload, as: :json, headers: { "REMOTE_ADDR" => "198.51.100.43" }
          expect(response).to have_http_status(:created)
        end

        post "/api/v1/public/inquiries.json", params: payload, as: :json, headers: { "REMOTE_ADDR" => "198.51.100.43" }
        expect(response).to have_http_status(:too_many_requests)
        expect(response.parsed_body["code"]).to eq("rate_limited")
        expect(response.headers["Retry-After"]).to be_present
      ensure
        Rack::Attack.cache.store = original_store
      end
    end
  end

  describe "Admin inquiry queue RBAC, filtering, updates & non-PII audit logs" do
    let!(:guam_inquiry) do
      Inquiry.create!(
        kind: "new_account",
        branch: guam,
        contact_name: "Guam Store Buyer",
        contact_email: "guam-buyer@example.test",
        contact_phone: "+1 (671) 000-0301",
        organization_name: "Synthetic Guam Mart",
        message: "Looking to open a wholesale beverage account in Tamuning."
      )
    end

    let!(:saipan_inquiry) do
      Inquiry.create!(
        kind: "sponsorship",
        branch: saipan,
        contact_name: "Saipan Team Rep",
        contact_email: "saipan-rep@example.test",
        organization_name: "Synthetic Saipan Club",
        message: "Requesting individual team sponsorship for weekend play.",
        details_json: { "sponsorship_scope" => "individual_team" }
      )
    end

    it "returns 401 on every admin inquiry endpoint when unauthenticated" do
      get "/api/v1/admin/inquiries"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/inquiries/#{guam_inquiry.id}"
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/inquiries/#{guam_inquiry.id}", params: { status: "assigned" }, as: :json
      expect(response).to have_http_status(:unauthorized)
    end

    it "returns 403 for hr_manager and rewards_ops on every admin inquiry endpoint" do
      [ hr_headers, rewards_ops_headers ].each do |headers|
        get "/api/v1/admin/inquiries", headers: headers
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/inquiries/#{guam_inquiry.id}", headers: headers
        expect(response).to have_http_status(:forbidden)

        patch "/api/v1/admin/inquiries/#{guam_inquiry.id}",
              params: { status: "assigned" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end

    it "strictly isolates branch_manager to their own branch, scopes assignable_staff, and rejects unauthorized assignees with 422" do
      get "/api/v1/admin/inquiries", headers: saipan_headers
      expect(response).to have_http_status(:ok)
      ids = response.parsed_body["inquiries"].map { |i| i["id"] }
      expect(ids).to eq([ saipan_inquiry.id ])
      expect(response.parsed_body["can_view_all_branches"]).to be(false)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).to eq([ saipan.id ])

      # assignable_staff exposes ONLY super_admin, marketing, and Saipan's own branch_manager
      # (NEVER other islands' branch_manager, hr_manager, or rewards_ops)
      assignable_ids = response.parsed_body["assignable_staff"].map { |s| s["id"] }
      expect(assignable_ids).to match_array([ super_admin.id, marketing_user.id, saipan_manager.id ])
      expect(assignable_ids).not_to include(guam_manager.id, hr_manager.id, rewards_ops_user.id)

      # Attempting to assign own-branch inquiry to unauthorized staff -> 422
      [ guam_manager, hr_manager, rewards_ops_user ].each do |unauthorized_staff|
        patch "/api/v1/admin/inquiries/#{saipan_inquiry.id}",
              params: { assigned_to_staff_user_id: unauthorized_staff.id },
              as: :json,
              headers: saipan_headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(saipan_inquiry.reload.assigned_to_staff_user_id).to be_nil
      end

      # Attempting to filter or inspect Guam inquiry -> 403
      get "/api/v1/admin/inquiries?branch_id=#{guam.id}", headers: saipan_headers
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/admin/inquiries/#{guam_inquiry.id}", headers: saipan_headers
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/inquiries/#{guam_inquiry.id}",
            params: { status: "closed" },
            as: :json,
            headers: saipan_headers
      expect(response).to have_http_status(:forbidden)
      expect(guam_inquiry.reload.status).to eq("new")

      # Own branch inquiry read + update succeeds
      get "/api/v1/admin/inquiries/#{saipan_inquiry.id}", headers: saipan_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("inquiry", "is_individual_team_request")).to be(true)

      patch "/api/v1/admin/inquiries/#{saipan_inquiry.id}",
            params: { status: "assigned", assigned_to_staff_user_id: saipan_manager.id },
            as: :json,
            headers: saipan_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("inquiry", "status")).to eq("assigned")
      expect(response.parsed_body.dig("inquiry", "assigned_to_staff_user_id")).to eq(saipan_manager.id)
    end

    it "paginates GET /api/v1/admin/inquiries with page/per_page and returns meta counts" do
      3.times do |idx|
        Inquiry.create!(
          kind: "general",
          branch: guam,
          contact_name: "Synthetic Paged User #{idx}",
          contact_email: "paged-#{idx}@example.test",
          message: "Pagination check inquiry #{idx}."
        )
      end

      get "/api/v1/admin/inquiries?page=1&per_page=2", headers: sa_headers
      expect(response).to have_http_status(:ok)
      page1 = response.parsed_body
      expect(page1["inquiries"].size).to eq(2)
      expect(page1["meta"]).to include(
        "page" => 1,
        "per_page" => 2,
        "total_count" => 5,
        "total_pages" => 3
      )

      get "/api/v1/admin/inquiries?page=2&per_page=2", headers: sa_headers
      expect(response).to have_http_status(:ok)
      page2 = response.parsed_body
      expect(page2["inquiries"].size).to eq(2)
      expect(page2["meta"]["page"]).to eq(2)
      expect(page1["inquiries"].map { |i| i["id"] } & page2["inquiries"].map { |i| i["id"] }).to be_empty

      # per_page clamps to max 100
      get "/api/v1/admin/inquiries?page=1&per_page=500", headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["meta"]["per_page"]).to eq(100)
    end

    it "grants super_admin and marketing full cross-branch access, filtering, updates, and writes non-PII audit logs (skipping no-ops)" do
      # Marketing can read across all branches and filter by kind/status/individual_team_only
      get "/api/v1/admin/inquiries?kind=sponsorship&individual_team_only=true", headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["inquiries"].map { |i| i["id"] }).to eq([ saipan_inquiry.id ])
      expect(response.parsed_body["can_view_all_branches"]).to be(true)

      # Super admin updates Guam inquiry -> writes non-PII audit log
      audit_count_before = AuditLog.count
      patch "/api/v1/admin/inquiries/#{guam_inquiry.id}",
            params: {
              status: "closed",
              closing_outcome: "done",
              assigned_to_staff_user_id: marketing_user.id
            },
            as: :json,
            headers: sa_headers

      expect(response).to have_http_status(:ok)
      expect(AuditLog.count).to eq(audit_count_before + 1)

      latest_log = AuditLog.order(:id).last
      expect(latest_log.action).to eq("inquiry.updated")
      expect(latest_log.target_type).to eq("Inquiry")
      expect(latest_log.target_id).to eq(guam_inquiry.id.to_s)
      expect(latest_log.metadata_json["status_from"]).to eq("new")
      expect(latest_log.metadata_json["status_to"]).to eq("closed")
      expect(latest_log.metadata_json["closing_outcome"]).to eq("done")
      expect(latest_log.metadata_json["updated_fields"]).to match_array(%w[assigned_to_staff_user_id closing_outcome status])

      # Ensure ZERO PII leaked into audit_logs
      log_json = latest_log.metadata_json.to_json
      expect(log_json).not_to include("guam-buyer@example.test")
      expect(log_json).not_to include("Guam Store Buyer")
      expect(log_json).not_to include("000-0301")

      # No-op PATCH writes ZERO additional audit_logs
      patch "/api/v1/admin/inquiries/#{guam_inquiry.id}",
            params: {
              status: "closed",
              closing_outcome: "done",
              assigned_to_staff_user_id: marketing_user.id
            },
            as: :json,
            headers: sa_headers

      expect(response).to have_http_status(:ok)
      expect(AuditLog.count).to eq(audit_count_before + 1)

      # Invalid assignee returns 422
      patch "/api/v1/admin/inquiries/#{guam_inquiry.id}",
            params: { assigned_to_staff_user_id: 999_999 },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
    end
  end
end
