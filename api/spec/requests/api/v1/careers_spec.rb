require "rails_helper"

RSpec.describe "Hybrid Careers & HR Inbox API", type: :request do
  include ActiveJob::TestHelper

  before do
    configure_test_clerk_jwks!
  end

  let!(:guam) do
    Branch.create!(
      slug: "guam-careers-spec",
      name: "Guam HQ Careers Spec",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      contact_email: "guam-hr@example.test",
      active: true
    )
  end

  let!(:saipan) do
    Branch.create!(
      slug: "saipan-careers-spec",
      name: "MarPac Saipan Careers Spec",
      territory_code: "MP",
      timezone: "Pacific/Saipan",
      contact_email: "saipan-hr@example.test",
      active: true
    )
  end

  let!(:global_template) do
    ApplicationFormTemplate.create!(
      branch: nil,
      slug: "global-careers-spec",
      name: "Global Standard Application",
      description: "Global template for careers spec",
      fields_json: [
        {
          "key" => "work_authorized",
          "label" => "Are you legally authorized to work in this territory?",
          "field_type" => "yes_no",
          "required" => true,
          "section" => "Eligibility",
          "help_text" => "Required for territorial employment compliance."
        },
        {
          "key" => "preferred_shift",
          "label" => "Preferred Shift",
          "field_type" => "select",
          "required" => true,
          "options" => [ "Day", "Swing" ],
          "section" => "Availability"
        }
      ],
      active: true
    )
  end

  let!(:saipan_template) do
    ApplicationFormTemplate.create!(
      branch: saipan,
      slug: "saipan-careers-spec",
      name: "Saipan Local Template",
      fields_json: [
        {
          "key" => "saipan_island_ready",
          "label" => "Are you currently located on Saipan?",
          "field_type" => "yes_no",
          "required" => true
        }
      ],
      active: true
    )
  end

  let!(:guam_open_job) do
    JobPosting.create!(
      branch: guam,
      application_form_template: global_template,
      slug: "guam-warehouse-spec",
      title: "Warehouse Associate",
      department: "Logistics",
      employment_type: "full_time",
      location_label: "Harmon, Guam",
      summary: "Open warehouse role in Guam.",
      responsibilities: "Stage deliveries and maintain inventory.",
      qualifications: "Reliable team player.",
      custom_fields_json: [
        {
          "key" => "chauffeur_license",
          "label" => "Valid Guam Chauffeur's License?",
          "field_type" => "yes_no",
          "required" => true
        }
      ],
      status: "open",
      sort_order: 10
    )
  end

  let!(:saipan_open_job) do
    JobPosting.create!(
      branch: saipan,
      application_form_template: saipan_template,
      slug: "saipan-driver-spec",
      title: "Delivery Helper",
      department: "Delivery",
      employment_type: "full_time",
      location_label: "Lower Base, Saipan",
      summary: "Open delivery role in Saipan.",
      status: "open",
      sort_order: 20
    )
  end

  let!(:guam_draft_job) do
    JobPosting.create!(
      branch: guam,
      slug: "guam-draft-spec",
      title: "Draft Manager Role",
      employment_type: "full_time",
      summary: "Not published yet.",
      status: "draft"
    )
  end

  let!(:guam_closed_job) do
    JobPosting.create!(
      branch: guam,
      slug: "guam-closed-spec",
      title: "Closed Specialist Role",
      employment_type: "part_time",
      summary: "No longer open.",
      status: "closed"
    )
  end

  def create_staff_headers(role:, branch: nil, mfa: true, email_prefix: role)
    user = StaffUser.create!(
      email: "#{email_prefix}-#{SecureRandom.hex(4)}@example.test",
      full_name: "Synthetic #{role.titleize}",
      clerk_user_id: "user_#{role}_#{SecureRandom.hex(4)}",
      mfa_verified_at: mfa ? Time.current : nil
    )
    LegacyStaffRoles.assign!(user, role, branch: branch)
    token = build_staff_jwt(sub: user.clerk_user_id, email: user.email, mfa: mfa)
    auth_headers(token)
  end

  describe "Public Careers Endpoints" do
    it "lists only open job postings and filters by branch slug and department" do
      get "/api/v1/public/jobs"
      expect(response).to have_http_status(:ok)
      summary = response.parsed_body.fetch("jobs").find { |job| job["slug"] == guam_open_job.slug }
      expect(summary.fetch("qualifications")).to eq(guam_open_job.qualifications)
      slugs = response.parsed_body.fetch("jobs").map { |j| j["slug"] }
      expect(slugs).to include("guam-warehouse-spec", "saipan-driver-spec")
      expect(slugs).not_to include("guam-draft-spec", "guam-closed-spec")
      expect(response.parsed_body.fetch("departments")).to include("Delivery", "Logistics")

      get "/api/v1/public/jobs", params: { branch: saipan.slug }
      expect(response).to have_http_status(:ok)
      filtered_slugs = response.parsed_body.fetch("jobs").map { |j| j["slug"] }
      expect(filtered_slugs).to eq([ "saipan-driver-spec" ])

      get "/api/v1/public/jobs", params: { department: "logistics" }
      expect(response).to have_http_status(:ok)
      dept_slugs = response.parsed_body.fetch("jobs").map { |j| j["slug"] }
      expect(dept_slugs).to eq([ "guam-warehouse-spec" ])
      expect(response.parsed_body.fetch("departments")).to include("Delivery", "Logistics")
    end

    it "hides is_sample postings when PlatformMode is production" do
      JobPosting.create!(
        branch: guam,
        slug: "sample-hidden-in-prod",
        title: "Sample Role",
        employment_type: "full_time",
        summary: "Sample posting.",
        status: "open",
        is_sample: true
      )

      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/jobs"
      expect(response).to have_http_status(:ok)
      slugs = response.parsed_body.fetch("jobs").map { |j| j["slug"] }
      expect(slugs).not_to include("sample-hidden-in-prod")
      expect(slugs).to include("guam-warehouse-spec")
    end

    it "returns effective merged fields for open job detail and 404 for draft or closed jobs" do
      get "/api/v1/public/jobs/#{guam_open_job.slug}"
      expect(response).to have_http_status(:ok)
      job = response.parsed_body.fetch("job")
      expect(job["effective_fields"].map { |f| f["key"] }).to eq(%w[work_authorized preferred_shift chauffeur_license])
      expect(job["application_pdf_url"]).to eq("/api/v1/public/jobs/guam-warehouse-spec/application.pdf")
      expect(response.parsed_body["applicant_privacy_notice"]).to be_present

      get "/api/v1/public/jobs/#{guam_draft_job.slug}"
      expect(response).to have_http_status(:not_found)

      get "/api/v1/public/jobs/#{guam_closed_job.slug}"
      expect(response).to have_http_status(:not_found)
    end

    it "streams a valid %PDF-1.4 downloadable attachment for open jobs and returns 404 for closed jobs" do
      get "/api/v1/public/jobs/#{guam_open_job.slug}/application.pdf"
      expect(response).to have_http_status(:ok)
      expect(response.media_type).to eq("application/pdf")
      expect(response.headers["Content-Disposition"]).to include("attachment")
      expect(response.headers["Content-Disposition"]).to include("ambros-application-guam-warehouse-spec.pdf")
      expect(response.headers["X-Content-Type-Options"]).to eq("nosniff")
      expect(response.body.byteslice(0, 8)).to eq("%PDF-1.4")
      expect(response.body).to include("Warehouse Associate")
      expect(response.body).to include("Valid Guam Chauffeur's License?")
      expect(response.body).to include("%%EOF")

      get "/api/v1/public/jobs/#{guam_closed_job.slug}/application.pdf"
      expect(response).to have_http_status(:not_found)
    end

    it "rejects off-site PDF links and generates a local PDF for an old untrusted row" do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with("AMBROS_SITE_URL").and_return("https://public.example.test")
      expect(guam_open_job.update(printable_pdf_url: "https://public.example.test/form.pdf")).to be(true)
      bad_url = "https://public.example.test.other.test/form.pdf"
      expect(guam_open_job.update(printable_pdf_url: bad_url)).to be(false)
      expect(guam_open_job.errors[:printable_pdf_url]).to be_present
      guam_open_job.update_column(:printable_pdf_url, bad_url)
      get "/api/v1/public/jobs/#{guam_open_job.slug}/application.pdf"
      expect(response).to have_http_status(:ok)
      expect(response.media_type).to eq("application/pdf")
    end

    it "redirects safely to printable_pdf_url when configured on an open job" do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with("MEDIA_CDN_BASE_URL").and_return("https://media.shimizu-technology.com")
      guam_open_job.update!(printable_pdf_url: "https://media.shimizu-technology.com/careers/warehouse.pdf")

      get "/api/v1/public/jobs/#{guam_open_job.slug}/application.pdf"
      expect(response).to have_http_status(:found)
      expect(response.headers["Location"]).to eq("https://media.shimizu-technology.com/careers/warehouse.pdf")
    end

    it "submits an encrypted application, snapshots prompts immutably, hashes IP, sets 12-month retention, and alerts HR without PII" do
      sent_alerts = []
      StaffAlertEmail.custom_sender = ->(payload) { sent_alerts << payload }
      allow(PlatformMode).to receive(:current).and_return("preview")

      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
           params: {
             applicant_full_name: "Jordan Cruz Synthetic",
             applicant_email: "jordan-applicant@example.test",
             applicant_phone: "+1 (671) 000-0211",
             applicant_address: "456 Harmon Loop Rd, Guam",
             consent_attested: true,
             answers: {
               work_authorized: "yes",
               preferred_shift: "Day",
               chauffeur_license: "yes"
             }
           },
           as: :json

      expect(response).to have_http_status(:created)
      body = response.parsed_body.fetch("application")
      expect(body["public_reference"]).to match(/\AAPP-\d{8}-[A-Z0-9]{6}\z/)
      expect(body["preview_mode"]).to be(true)
      expect(body["confirmation_notice"]).to eq(
        "Preview Mode — this test submission was routed to a sandbox inbox and was NOT sent to Ambros HR/Sales."
      )

      app = JobApplication.find_by!(public_reference: body["public_reference"])
      expect(app.branch_id).to eq(guam.id)
      expect(app.status).to eq("new")
      expect(app.retain_until).to be_within(1.minute).of(12.months.from_now)
      expect(app.submitted_ip_hash).to match(/\A[0-9a-f]{64}\z/)
      expect(app.submitted_ip_hash).not_to include("127.0.0.1")

      # Verify ciphertext encryption directly in Postgres (no plaintext PII at rest!)
      raw_row = ActiveRecord::Base.connection.select_one(
        "SELECT applicant_full_name, applicant_email, applicant_phone, applicant_address, answers_json FROM job_applications WHERE id = #{app.id}"
      )
      expect(raw_row["applicant_full_name"]).not_to include("Jordan Cruz Synthetic")
      expect(raw_row["applicant_email"]).not_to include("jordan-applicant@example.test")
      expect(raw_row["applicant_phone"]).not_to include("000-0211")
      expect(raw_row["applicant_address"]).not_to include("456 Harmon Loop Rd")
      expect(raw_row["answers_json"]).not_to include("Valid Guam Chauffeur")

      # Verify HR alert has zero applicant PII
      perform_enqueued_jobs
      expect(sent_alerts.length).to eq(1)
      expect(sent_alerts.first[:to]).to eq([ "admin@shimizu-technology.com" ])
      expect(sent_alerts.first[:text]).to include(app.public_reference)
      expect(sent_alerts.first[:text]).not_to include("Jordan Cruz Synthetic")
      expect(sent_alerts.first[:text]).not_to include("jordan-applicant@example.test")

      # Edit template & job posting questions later -> verify historical snapshot is immutable!
      global_template.update!(
        fields_json: [
          {
            "key" => "work_authorized",
            "label" => "CHANGED TEMPLATE PROMPT",
            "field_type" => "yes_no",
            "required" => true
          }
        ]
      )
      guam_open_job.update!(
        custom_fields_json: [
          {
            "key" => "different_question",
            "label" => "Completely New Question",
            "field_type" => "text",
            "required" => false
          }
        ]
      )

      app.reload
      expect(app.answers_json).to eq([
        {
          "key" => "work_authorized",
          "label" => "Are you legally authorized to work in this territory?",
          "field_type" => "yes_no",
          "required" => true,
          "help_text" => "Required for territorial employment compliance.",
          "section" => "Eligibility",
          "options" => nil,
          "answer" => "yes"
        },
        {
          "key" => "preferred_shift",
          "label" => "Preferred Shift",
          "field_type" => "select",
          "required" => true,
          "help_text" => nil,
          "section" => "Availability",
          "options" => [ "Day", "Swing" ],
          "answer" => "Day"
        },
        {
          "key" => "chauffeur_license",
          "label" => "Valid Guam Chauffeur's License?",
          "field_type" => "yes_no",
          "required" => true,
          "help_text" => nil,
          "section" => nil,
          "options" => nil,
          "answer" => "yes"
        }
      ])
    end

    it "refuses applications to draft/closed jobs, missing consent, missing required answers, or failed Turnstile with 422" do
      # Closed job -> 422
      post "/api/v1/public/jobs/#{guam_closed_job.slug}/applications",
           params: {
             applicant_full_name: "Synthetic Applicant",
             applicant_email: "closed-try@example.test",
             applicant_phone: "+1 (671) 000-0212",
             consent_attested: true
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("job_not_open")

      # Draft job -> 422
      post "/api/v1/public/jobs/#{guam_draft_job.slug}/applications",
           params: {
             applicant_full_name: "Synthetic Applicant",
             applicant_email: "draft-try@example.test",
             applicant_phone: "+1 (671) 000-0213",
             consent_attested: true
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)

      # Missing consent & required answers -> 422
      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
           params: {
             applicant_full_name: "Synthetic Applicant",
             applicant_email: "missing-fields@example.test",
             applicant_phone: "+1 (671) 000-0214",
             consent_attested: false,
             answers: {}
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      details = response.parsed_body.fetch("details")
      expect(details).to have_key("consent_attested")
      expect(details).to have_key("answers.work_authorized")
      expect(details).to have_key("answers.chauffeur_license")

      # String "no" for consent_attested must NOT be coerced to true -> 422
      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
           params: {
             applicant_full_name: "Synthetic Applicant",
             applicant_email: "no-consent@example.test",
             applicant_phone: "+1 (671) 000-0214",
             consent_attested: "no",
             answers: {
               work_authorized: "yes",
               preferred_shift: "Day",
               chauffeur_license: "yes"
             }
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.fetch("details")).to have_key("consent_attested")

      # Turnstile failure -> 422
      turnstile_actions = []
      TurnstileVerifier.custom_verifier = lambda { |action:, **|
        turnstile_actions << action
        TurnstileVerifier::Result.new(success?: false, error_message: "Human verification failed.")
      }
      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
           params: {
             applicant_full_name: "Synthetic Applicant",
             applicant_email: "turnstile-fail@example.test",
             applicant_phone: "+1 (671) 000-0215",
             consent_attested: true,
             answers: {
               work_authorized: "yes",
               preferred_shift: "Day",
               chauffeur_license: "yes"
             }
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("turnstile_failed")
      expect(turnstile_actions).to eq([ "job_application" ])
    end

    it "reports a job that closed mid-submit without pointing at the attachment field" do
      allow(ApplicantDocumentAttacher).to receive(:save_with_documents!).and_raise(
        ApplicantDocumentAttacher::AttachmentError.new("job_not_open", "This job is no longer accepting applications.")
      )
      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
           params: {
             applicant_full_name: "Synthetic Applicant",
             applicant_email: "raced-close@example.test",
             applicant_phone: "+1 (671) 000-0219",
             consent_attested: true,
             answers: { work_authorized: "yes", preferred_shift: "Day", chauffeur_license: "yes" }
           },
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("job_not_open")
      expect(response.parsed_body).not_to have_key("details")
    end

    it "fails closed on Turnstile in production mode or Rails.env.production? and rescues network errors" do
      result = TurnstileVerifier.verify(
        action: "job_application",
        token: "any-token",
        env: { "PLATFORM_MODE" => "production", "TURNSTILE_SECRET_KEY" => "" }
      )
      expect(result.success?).to be(false)

      allow(Rails.env).to receive(:production?).and_return(true)
      rails_prod_result = TurnstileVerifier.verify(
        action: "job_application",
        token: "any-token",
        env: { "PLATFORM_MODE" => "preview", "TURNSTILE_SECRET_KEY" => "" }
      )
      expect(rails_prod_result.success?).to be(false)
      allow(Rails.env).to receive(:production?).and_call_original

      allow(TurnstileVerifier).to receive(:post_siteverify).and_raise(Errno::EHOSTUNREACH)
      net_result = TurnstileVerifier.verify(
        action: "job_application",
        token: "valid-token",
        env: { "TURNSTILE_SECRET_KEY" => "synthetic-secret" }
      )
      expect(net_result.success?).to be(false)
      expect(net_result.error_message).to include("could not be completed")
    end

    it "throttles repeated application submissions (including .json suffix) with 429 JSON via Rack::Attack" do
      previous_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      previous_limit = ENV["CAREERS_APPLY_RATE_LIMIT"]
      ENV["CAREERS_APPLY_RATE_LIMIT"] = "2"

      payload = {
        applicant_full_name: "Rate Limit Test",
        applicant_email: "rate-test@example.test",
        applicant_phone: "+1 (671) 000-0216",
        consent_attested: true,
        answers: {
          work_authorized: "yes",
          preferred_shift: "Day",
          chauffeur_license: "yes"
        }
      }

      2.times do
        post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
             params: payload,
             headers: { "REMOTE_ADDR" => "203.0.113.42" },
             as: :json
        expect(response).to have_http_status(:created)
      end

      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications",
           params: payload,
           headers: { "REMOTE_ADDR" => "203.0.113.42" },
           as: :json
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["error"]).to eq("rate_limited")

      # Verify .json format suffix does NOT bypass Rack::Attack throttle
      post "/api/v1/public/jobs/#{guam_open_job.slug}/applications.json",
           params: payload,
           headers: { "REMOTE_ADDR" => "203.0.113.42" },
           as: :json
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["error"]).to eq("rate_limited")
    ensure
      ENV["CAREERS_APPLY_RATE_LIMIT"] = previous_limit
      Rack::Attack.cache.store = previous_store
    end
  end

  describe "Admin Careers RBAC & CRUD" do
    let!(:guam_application) do
      JobApplication.create!(
        job_posting: guam_open_job,
        branch: guam,
        applicant_full_name: "Guam Applicant Synthetic",
        applicant_email: "guam-app@example.test",
        applicant_phone: "+1 (671) 000-0221",
        answers_json: [
          { "key" => "work_authorized", "label" => "Authorized?", "field_type" => "yes_no", "required" => true, "answer" => "yes" }
        ],
        consent_attested: true,
        consent_attested_at: Time.current,
        privacy_notice_version: "2026-12-v1",
        retain_until: 12.months.from_now
      )
    end

    let!(:saipan_application) do
      JobApplication.create!(
        job_posting: saipan_open_job,
        branch: saipan,
        applicant_full_name: "Saipan Applicant Synthetic",
        applicant_email: "saipan-app@example.test",
        applicant_phone: "+1 (670) 000-0222",
        answers_json: [
          { "key" => "saipan_island_ready", "label" => "On Saipan?", "field_type" => "yes_no", "required" => true, "answer" => "yes" }
        ],
        consent_attested: true,
        consent_attested_at: Time.current,
        privacy_notice_version: "2026-12-v1",
        retain_until: 12.months.from_now
      )
    end

    it "returns 401 on every admin careers endpoint action when unauthenticated" do
      get "/api/v1/admin/application_form_templates"
      expect(response).to have_http_status(:unauthorized)

      post "/api/v1/admin/application_form_templates", params: { slug: "unauth", name: "Unauth" }, as: :json
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/application_form_templates/#{global_template.id}", params: { name: "Unauth" }, as: :json
      expect(response).to have_http_status(:unauthorized)

      delete "/api/v1/admin/application_form_templates/#{global_template.id}"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/job_postings"
      expect(response).to have_http_status(:unauthorized)

      post "/api/v1/admin/job_postings", params: { slug: "unauth", title: "Unauth" }, as: :json
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/job_postings/#{guam_open_job.id}", params: { title: "Unauth" }, as: :json
      expect(response).to have_http_status(:unauthorized)

      delete "/api/v1/admin/job_postings/#{guam_open_job.id}"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/job_applications"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/job_applications/#{guam_application.id}"
      expect(response).to have_http_status(:unauthorized)

      patch "/api/v1/admin/job_applications/#{guam_application.id}", params: { status: "reviewing" }, as: :json
      expect(response).to have_http_status(:unauthorized)
    end

    it "grants super_admin and global hr_manager full access across all branches, templates, postings, and applications" do
      [
        create_staff_headers(role: "super_admin", branch: nil),
        create_staff_headers(role: "hr_manager", branch: nil, email_prefix: "global_hr")
      ].each do |headers|
        get "/api/v1/admin/application_form_templates", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["can_manage_global"]).to be(true)
        expect(response.parsed_body["application_form_templates"].map { |t| t["slug"] }).to include("global-careers-spec", "saipan-careers-spec")

        get "/api/v1/admin/job_postings", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["job_postings"].map { |p| p["slug"] }).to include("guam-warehouse-spec", "saipan-driver-spec")

        get "/api/v1/admin/job_applications", headers: headers
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["job_applications"].map { |a| a["id"] }).to include(guam_application.id, saipan_application.id)
      end
    end

    it "allows super_admin to update application status, internal notes, and legal_hold with zero-PII audit logs" do
      headers = create_staff_headers(role: "super_admin")

      patch "/api/v1/admin/job_applications/#{guam_application.id}",
            params: {
              status: "interview",
              internal_notes: "Strong warehouse background",
              legal_hold: true,
              legal_hold_reason: "Compliance audit preservation"
            },
            headers: headers,
            as: :json

      expect(response).to have_http_status(:ok)
      app_json = response.parsed_body.fetch("job_application")
      expect(app_json["status"]).to eq("interview")
      expect(app_json["legal_hold"]).to be(true)
      expect(app_json["legal_hold_reason"]).to eq("Compliance audit preservation")

      # Verify legal_hold_reason and internal_notes are encrypted at rest in Postgres
      raw_hold_row = ActiveRecord::Base.connection.select_one(
        "SELECT internal_notes, legal_hold_reason FROM job_applications WHERE id = #{guam_application.id}"
      )
      expect(raw_hold_row["internal_notes"]).not_to include("Strong warehouse background")
      expect(raw_hold_row["legal_hold_reason"]).not_to include("Compliance audit preservation")

      # Verify ?ref= filtering and pagination meta on GET /api/v1/admin/job_applications
      get "/api/v1/admin/job_applications",
          params: { ref: guam_application.public_reference },
          headers: headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.fetch("job_applications").map { |a| a["id"] }).to eq([ guam_application.id ])
      expect(response.parsed_body.fetch("meta")).to include("page" => 1, "per_page" => 25, "total_count" => 1, "total_pages" => 1)

      get "/api/v1/admin/job_applications",
          params: { page: 1, per_page: 1 },
          headers: headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.fetch("job_applications").length).to eq(1)
      expect(response.parsed_body.fetch("meta")).to include("page" => 1, "per_page" => 1, "total_count" => 2, "total_pages" => 2)

      audit = AuditLog.where(action: "careers.application.updated").order(:id).last
      expect(audit.metadata_json["public_reference"]).to eq(guam_application.public_reference)
      expect(audit.metadata_json.to_json).not_to include("Guam Applicant Synthetic")
      expect(audit.metadata_json.to_json).not_to include("guam-app@example.test")
    end

    it "strictly scopes branch-scoped hr_manager to their own branch and returns 403 on global templates and other branches" do
      saipan_hr_headers = create_staff_headers(role: "hr_manager", branch: saipan, email_prefix: "saipan_hr")

      # Templates: sees only Saipan templates, cannot create or edit global or Guam templates
      get "/api/v1/admin/application_form_templates", headers: saipan_hr_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["can_manage_global"]).to be(false)
      expect(response.parsed_body["application_form_templates"].map { |t| t["slug"] }).to eq([ "saipan-careers-spec" ])

      post "/api/v1/admin/application_form_templates",
           params: { slug: "attempted-global", name: "Unauthorized Global", branch_id: nil, fields_json: [] },
           headers: saipan_hr_headers,
           as: :json
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/application_form_templates/#{global_template.id}",
            params: { name: "Tampered Global" },
            headers: saipan_hr_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      # Can create own-branch template
      post "/api/v1/admin/application_form_templates",
           params: { slug: "saipan-seasonal", name: "Saipan Seasonal Form", branch_id: saipan.id, fields_json: [] },
           headers: saipan_hr_headers,
           as: :json
      expect(response).to have_http_status(:created)

      # Postings: sees only Saipan postings, 403 on Guam posting
      get "/api/v1/admin/job_postings", headers: saipan_hr_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["job_postings"].map { |p| p["branch_id"] }.uniq).to eq([ saipan.id ])

      patch "/api/v1/admin/job_postings/#{guam_open_job.id}",
            params: { title: "Cross-branch tamper" },
            headers: saipan_hr_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      # Applications: sees only Saipan applications, 403 on Guam application
      get "/api/v1/admin/job_applications", headers: saipan_hr_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["job_applications"].map { |a| a["id"] }).to eq([ saipan_application.id ])

      get "/api/v1/admin/job_applications/#{guam_application.id}", headers: saipan_hr_headers
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/job_applications/#{guam_application.id}",
            params: { status: "reviewing" },
            headers: saipan_hr_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      # Can update own branch application
      patch "/api/v1/admin/job_applications/#{saipan_application.id}",
            params: { status: "reviewing" },
            headers: saipan_hr_headers,
            as: :json
      expect(response).to have_http_status(:ok)
    end

    it "limits island managers to their branch postings and applications and denies templates" do
      saipan_bm_headers = create_staff_headers(role: "branch_manager", branch: saipan, mfa: false, email_prefix: "saipan_bm")

      # Own branch job postings allowed
      get "/api/v1/admin/job_postings", headers: saipan_bm_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["job_postings"].map { |p| p["branch_id"] }.uniq).to eq([ saipan.id ])

      patch "/api/v1/admin/job_postings/#{saipan_open_job.id}",
            params: { compensation_note: "Updated by Saipan Branch Manager" },
            headers: saipan_bm_headers,
            as: :json
      expect(response).to have_http_status(:ok)

      # Cross-branch job posting -> 403
      patch "/api/v1/admin/job_postings/#{guam_open_job.id}",
            params: { title: "Unauthorized Guam Edit" },
            headers: saipan_bm_headers,
            as: :json
      expect(response).to have_http_status(:forbidden)

      # ALL application form templates -> 403
      get "/api/v1/admin/application_form_templates", headers: saipan_bm_headers
      expect(response).to have_http_status(:forbidden)

      post "/api/v1/admin/application_form_templates",
           params: { slug: "bm-template", name: "Unauthorized", branch_id: saipan.id, fields_json: [] },
           headers: saipan_bm_headers,
           as: :json
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/admin/job_applications", headers: saipan_bm_headers
      expect(response.parsed_body["job_applications"].pluck("id")).to eq([ saipan_application.id ])

      get "/api/v1/admin/job_applications/#{saipan_application.id}", headers: saipan_bm_headers
      expect(response).to have_http_status(:ok)
      patch "/api/v1/admin/job_applications/#{saipan_application.id}",
            params: { status: "reviewing" }, headers: saipan_bm_headers, as: :json
      expect(saipan_application.reload.status).to eq("reviewing")

      get "/api/v1/admin/job_applications/#{guam_application.id}", headers: saipan_bm_headers
      expect(response).to have_http_status(:forbidden)
      patch "/api/v1/admin/job_applications/#{guam_application.id}",
            params: { status: "reviewing" }, headers: saipan_bm_headers, as: :json
      expect(response).to have_http_status(:forbidden)
    end

    it "returns 403 on ALL careers endpoints for marketing and rewards_ops" do
      [
        create_staff_headers(role: "marketing", mfa: false),
        create_staff_headers(role: "rewards_ops", mfa: false)
      ].each do |headers|
        get "/api/v1/admin/application_form_templates", headers: headers
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/job_postings", headers: headers
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/job_postings",
             params: { branch_id: guam.id, slug: "blocked", title: "Blocked", summary: "Blocked" },
             headers: headers,
             as: :json
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/job_applications", headers: headers
        expect(response).to have_http_status(:forbidden)

        get "/api/v1/admin/job_applications/#{guam_application.id}", headers: headers
        expect(response).to have_http_status(:forbidden)
      end
    end

    it "refuses prohibited fields with 422 on templates and job postings, and refuses deleting postings with applications" do
      headers = create_staff_headers(role: "hr_manager", branch: nil, email_prefix: "hr_denylist")

      post "/api/v1/admin/application_form_templates",
           params: {
             slug: "bad-ssn-template",
             name: "Bad Template",
             fields_json: [
               { key: "ssn_number", label: "Social Security Number", field_type: "text", required: true }
             ]
           },
           headers: headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("can't be asked")

      patch "/api/v1/admin/job_postings/#{guam_open_job.id}",
            params: {
              custom_fields_json: [
                { key: "birth_date_field", label: "Date of Birth", field_type: "text", required: true }
              ]
            },
            headers: headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("can't be asked")

      # Cannot delete posting with existing applications
      delete "/api/v1/admin/job_postings/#{guam_open_job.id}", headers: headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("job_has_applications")

      # Cannot move a posting to another branch once applications exist
      patch "/api/v1/admin/job_postings/#{guam_open_job.id}",
            params: { branch_id: saipan.id },
            headers: headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("cannot be changed after applications have been submitted")

      # Cannot delete an application form template while active/open postings still reference it
      delete "/api/v1/admin/application_form_templates/#{global_template.id}", headers: headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("template_in_use")
      expect(ApplicationFormTemplate.exists?(global_template.id)).to be(true)

      # Cannot reassign template branch_id when attached job postings belong to another branch
      patch "/api/v1/admin/application_form_templates/#{global_template.id}",
            params: { branch_id: saipan.id },
            headers: headers,
            as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("different branch")
      expect(global_template.reload.branch_id).to be_nil

      # Can delete an unattached template cleanly
      unused_template = ApplicationFormTemplate.create!(
        slug: "unused-deletable-template",
        name: "Unused Template",
        fields_json: []
      )
      delete "/api/v1/admin/application_form_templates/#{unused_template.id}", headers: headers
      expect(response).to have_http_status(:ok)
      expect(ApplicationFormTemplate.exists?(unused_template.id)).to be(false)

      # Nonexistent branch_id on ApplicationFormTemplate returns 422 (not 500)
      post "/api/v1/admin/application_form_templates",
           params: {
             slug: "nonexistent-branch-tpl",
             name: "Bad Branch Template",
             branch_id: 999999,
             fields_json: []
           },
           headers: headers,
           as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("existing branch")

      # Bypass probes blocked with 422, while ordinary prose with "a number" is allowed
      [
        { key: "ssn_bypass", label: "S.S.N.", field_type: "text", required: false },
        { key: "dl_bypass", label: "Driver License #", field_type: "text", required: false },
        { key: "section_bypass", label: "Safe Label", section: "Date of Birth", field_type: "text", required: false }
      ].each do |probe|
        post "/api/v1/admin/application_form_templates",
             params: { slug: "probe-#{probe[:key]}", name: "Probe", fields_json: [ probe ] },
             headers: headers,
             as: :json
        expect(response).to have_http_status(:unprocessable_content)
      end

      post "/api/v1/admin/application_form_templates",
           params: {
             slug: "allowed-callback-phrase",
             name: "Allowed Callback Phrase",
             fields_json: [
               {
                 key: "callback_note",
                 label: "Please provide a number where we can reach you",
                 field_type: "text",
                 required: false
               }
             ]
           },
           headers: headers,
           as: :json
      expect(response).to have_http_status(:created)
    end
  end
end
