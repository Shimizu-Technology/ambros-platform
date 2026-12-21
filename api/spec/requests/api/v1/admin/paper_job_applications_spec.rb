require "rails_helper"

# Slices C4 and C5: HR prints blank applications for a job, and adds a walk-in's paper application
# (typed in, a scan of the form, or both) to the same inbox.
RSpec.describe "Admin paper job applications", type: :request do
  let!(:guam) do
    Branch.create!(slug: "guam-paper-spec", name: "Guam Paper Spec", territory_code: "GU", timezone: "Pacific/Guam", active: true)
  end
  let!(:saipan) do
    Branch.create!(slug: "saipan-paper-spec", name: "Saipan Paper Spec", territory_code: "MP", timezone: "Pacific/Saipan", active: true)
  end
  let!(:guam_job) do
    JobPosting.create!(
      branch: guam, slug: "guam-paper-driver", title: "Paper Route Driver", employment_type: "full_time",
      summary: "Synthetic.", status: "open",
      custom_fields_json: [
        { "key" => "licence", "label" => "Do you hold a driver's licence?", "field_type" => "yes_no", "required" => true },
        { "key" => "shift", "label" => "Which shift?", "field_type" => "select", "options" => %w[Day Night], "required" => false }
      ]
    )
  end
  let!(:guam_draft_job) do
    JobPosting.create!(branch: guam, slug: "guam-paper-draft", title: "Paper Draft Role", employment_type: "part_time", summary: "Synthetic.", status: "draft")
  end
  let!(:saipan_job) do
    JobPosting.create!(branch: saipan, slug: "saipan-paper-helper", title: "Paper Helper", employment_type: "full_time", summary: "Synthetic.", status: "open")
  end
  let!(:online_application) do
    JobApplication.create!(
      job_posting: guam_job, branch: guam, applicant_full_name: "Online Synthetic", applicant_email: "online@example.test",
      applicant_phone: "+1 (671) 000-0401", answers_json: [], consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now
    )
  end
  let!(:storage) { PrivateDocumentStorage::MemoryAdapter.new }
  let(:pdf_scan) { "%PDF-1.5\nsynthetic-paper-form-scan".b }

  before do
    configure_test_clerk_jwks!
    PrivateDocumentStorage.adapter = storage
  end

  after { PrivateDocumentStorage.adapter = nil }

  # role: a legacy role name, or role_slug: one of today's roles (e.g. "read-only").
  def staff_headers(role = nil, branch: nil, role_slug: nil)
    name = role || role_slug
    user = StaffUser.create!(
      email: "#{name}-#{SecureRandom.hex(4)}@example.test",
      full_name: "Synthetic #{name.titleize}",
      clerk_user_id: "user_#{name.parameterize(separator: '_')}_#{SecureRandom.hex(4)}",
      mfa_verified_at: Time.current
    )
    if role_slug
      LegacyStaffRoles.assign_role!(user, role_slug, branch: branch)
    else
      LegacyStaffRoles.assign!(user, role, branch: branch)
    end
    [ auth_headers(build_staff_jwt(sub: user.clerk_user_id, email: user.email, mfa: true)), user ]
  end

  let(:guam_hr) { staff_headers("hr_manager", branch: guam) }
  let(:guam_hr_headers) { guam_hr.first }

  def walk_in(job: guam_job, headers: guam_hr_headers, **overrides)
    post "/api/v1/admin/paper_job_applications",
         params: {
           job_posting_id: job.id,
           applicant_full_name: "Walk In Synthetic",
           applicant_email: "walkin@example.test",
           applicant_phone: "+1 (671) 000-0402",
           notice_signed: true,
           # What the screen fills in: the current version.
           privacy_notice_version: SiteSetting.current.applicant_notice_version,
           answers: { licence: "yes", shift: "Night" }
         }.merge(overrides),
         headers: headers, as: :json
  end

  def upload_scan(job: guam_job, filename: "paper-form.pdf", content_type: "application/pdf", bytes: pdf_scan, headers: guam_hr_headers)
    post "/api/v1/admin/paper_job_applications/upload_tokens",
         params: { job_posting_id: job.id, filename: filename, content_type: content_type, byte_size: bytes.bytesize },
         headers: headers, as: :json
    return nil unless response.status == 201

    storage.put_object(key: response.parsed_body.dig("upload", "fields", "key"), body: bytes, content_type: content_type)
    response.parsed_body["upload_token"]
  end

  describe "permissions and island scope" do
    it "refuses another island's form and paper application to an island manager" do
      headers, = staff_headers(role_slug: "island-manager", branch: guam)
      get "/api/v1/admin/paper_job_applications/form", params: { job_posting_id: guam_job.id }, headers: headers
      expect(response).to have_http_status(:ok)
      get "/api/v1/admin/paper_job_applications/form", params: { job_posting_id: saipan_job.id }, headers: headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("application_scope_forbidden")
      expect { walk_in(job: saipan_job, headers: headers) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("application_scope_forbidden")
    end

    it "lets island HR open the form for their own island's jobs only" do
      get "/api/v1/admin/paper_job_applications/form", params: { job_posting_id: guam_job.id }, headers: guam_hr_headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["fields"].map { |f| f["key"] }).to eq(%w[licence shift])
      expect(body["privacy_notice_version"]).to eq(SiteSetting.current.applicant_notice_version)
      expect(response.headers["Cache-Control"]).to include("no-store")

      get "/api/v1/admin/paper_job_applications/form", params: { job_posting_id: saipan_job.id }, headers: guam_hr_headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("application_scope_forbidden")

      expect { walk_in(job: saipan_job) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:forbidden)
      expect(upload_scan(job: saipan_job)).to be_nil
      expect(response).to have_http_status(:forbidden)
    end

    it "refuses staff without application access, and anyone signed out" do
      marketing_headers, = staff_headers("marketing")
      expect { walk_in(headers: marketing_headers) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/admin/paper_job_applications/form", params: { job_posting_id: guam_job.id }
      expect(response).to have_http_status(:unauthorized)
    end

    it "lets HR with every island add one anywhere" do
      global_headers, = staff_headers("hr_manager")
      walk_in(job: saipan_job, headers: global_headers, answers: {})
      expect(response).to have_http_status(:created)
    end
  end

  describe "typing in a paper application" do
    it "saves it as paper, in the same inbox, with the signed notice version, a year's retention and an audit without personal details" do
      freeze_time do
        expect { walk_in }.to change(JobApplication, :count).by(1).and change(AuditLog, :count).by(1)
        expect(response).to have_http_status(:created)

        application = JobApplication.find(response.parsed_body.dig("job_application", "id"))
        expect(application.source).to eq("paper")
        expect(application.entered_by_staff_user).to eq(guam_hr.last)
        expect(application.consent_attested).to be(true)
        expect(application.privacy_notice_version).to eq(SiteSetting.current.applicant_notice_version)
        expect(application.retain_until).to eq(JobApplication::DEFAULT_RETENTION_PERIOD.from_now)
        expect(application.submitted_ip_hash).to be_nil
        expect(application.answers_json.map { |a| [ a["key"], a["answer"] ] }).to eq([ [ "licence", "yes" ], [ "shift", "Night" ] ])

        log = AuditLog.order(:id).last
        expect(log.action).to eq("careers.application.paper_added")
        expect(log.actor_staff_user_id).to eq(guam_hr.last.id)
        expect(log.metadata_json).to include("public_reference" => application.public_reference, "scans_attached" => 0,
                                             "privacy_notice_version" => application.privacy_notice_version)
        expect(log.metadata_json.to_json).not_to include("Walk In", "walkin@", "0402")
      end
    end

    it "stores the notice version printed on an older form when HR changes it" do
      walk_in(privacy_notice_version: "2026-09-v1")
      expect(response).to have_http_status(:created)
      expect(JobApplication.find(response.parsed_body.dig("job_application", "id")).privacy_notice_version).to eq("2026-09-v1")

      expect { walk_in(privacy_notice_version: "version one") }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "privacy_notice_version")).to be_present

      # Cleared, it isn't quietly replaced by today's version: the printed one must be typed.
      [ "", "   ", nil ].each do |blank|
        expect { walk_in(privacy_notice_version: blank) }.not_to change(JobApplication, :count)
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("notice_version_missing")
      end
    end

    it "needs the signed-notice box ticked, and the required answers when there's no scan" do
      expect { walk_in(notice_signed: false) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("notice_not_signed")

      expect { walk_in(answers: { shift: "Night" }) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]).to have_key("answers.licence")
      expect(AuditLog.where(action: "careers.application.paper_added")).to be_empty
    end
  end

  describe "attaching a scan of the paper form" do
    it "keeps the scan private: uploaded to the private bucket, checked, moved under the application, and only downloadable by HR" do
      token = upload_scan
      expect(token).to be_present
      expect(response.parsed_body.dig("upload", "url")).to start_with("https://private-storage.example.test/")
      incoming_key = storage.presigned_posts.last[:fields]["key"]
      expect(incoming_key).to start_with("incoming/")

      # With a scan, HR doesn't have to type the required answers.
      walk_in(answers: {}, scan_upload_tokens: [ token ])
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("job_application", "documents_count")).to eq(1)

      application = JobApplication.find(response.parsed_body.dig("job_application", "id"))
      doc = application.job_application_documents.sole
      expect(doc.storage_key).to start_with("resumes/#{application.id}/")
      expect(doc.sha256_checksum).to eq(Digest::SHA256.hexdigest(pdf_scan))
      expect(storage.head_object(key: incoming_key)).to be_nil
      expect(AuditLog.order(:id).last.metadata_json["scans_attached"]).to eq(1)

      get "/api/v1/admin/job_applications/#{application.id}/documents/#{doc.id}/download"
      expect(response).to have_http_status(:unauthorized)
      saipan_headers, = staff_headers("hr_manager", branch: saipan)
      get "/api/v1/admin/job_applications/#{application.id}/documents/#{doc.id}/download", headers: saipan_headers
      expect(response).to have_http_status(:forbidden)
    end

    it "takes a PDF or a photo, never a Word file, and refuses a file whose bytes aren't what it claims" do
      expect(upload_scan(filename: "form.jpg", content_type: "image/jpeg", bytes: "\xFF\xD8\xFF\xE0\x00\x10JFIF\x00\x01".b)).to be_present

      upload_scan(filename: "form.docx", content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("scan_type_not_allowed")

      fake = upload_scan(bytes: "not really a pdf".b)
      expect { walk_in(scan_upload_tokens: [ fake ]) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "still checks what HR typed when a scan makes the answers optional" do
      guam_job.update!(custom_fields_json: guam_job.custom_fields_json + [
        { "key" => "lift", "label" => "I can lift 50 lb", "field_type" => "checkbox", "required" => true }
      ])
      expect { walk_in(answers: { lift: "garbage" }, scan_upload_tokens: [ upload_scan ]) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"]).to have_key("answers.lift")

      walk_in(answers: {}, scan_upload_tokens: [ upload_scan ])
      expect(response).to have_http_status(:created)
      lift = JobApplication.find(response.parsed_body.dig("job_application", "id")).answers_json.find { |a| a["key"] == "lift" }
      expect(lift["answer"]).to be_nil
    end

    it "refuses a Word file uploaded through the public apply page, even for the same job" do
      docx = "PK\x03\x04synthetic".b
      post "/api/v1/public/jobs/#{guam_job.slug}/upload_tokens",
           params: { filename: "resume.docx", content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                     byte_size: docx.bytesize },
           as: :json
      expect(response).to have_http_status(:created)
      storage.put_object(key: response.parsed_body.dig("upload", "fields", "key"), body: docx)
      public_token = response.parsed_body["upload_token"]

      expect { walk_in(scan_upload_tokens: [ public_token ]) }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("file_type_not_allowed")
      expect(JobApplicationDocument.count).to eq(0)
    end

    it "leaves no application, document or copied scan behind when the audit can't be written" do
      token = upload_scan
      allow(AuditLog).to receive(:record!).and_raise(ActiveRecord::RecordInvalid.new(AuditLog.new))

      begin
        walk_in(scan_upload_tokens: [ token ])
      rescue ActiveRecord::RecordInvalid
        nil # raised or shown as an error page, depending on the test app's exception setting
      end
      expect(JobApplication.count).to eq(1) # only the online application
      expect(JobApplicationDocument.count).to eq(0)
      expect(storage.objects.keys.grep(%r{\Aresumes/})).to be_empty
      expect(PendingUpload.find_by_raw_token(token).status).to eq("pending")
    end

    it "can't attach a scan uploaded for another job" do
      other = upload_scan(job: guam_draft_job)
      expect { walk_in(scan_upload_tokens: [ other ]) }.not_to change(JobApplication, :count)
      expect(response.parsed_body["code"]).to eq("upload_token_job_mismatch")
    end
  end

  describe "the inbox" do
    it "shows where each application came from and filters to paper ones" do
      walk_in
      paper_id = response.parsed_body.dig("job_application", "id")

      get "/api/v1/admin/job_applications", params: { source: "paper" }, headers: guam_hr_headers
      rows = response.parsed_body["job_applications"]
      expect(rows.map { |r| r["id"] }).to eq([ paper_id ])
      expect(rows.first).to include("source" => "paper", "entered_by_name" => "Synthetic Hr Manager")

      get "/api/v1/admin/job_applications", params: { source: "online" }, headers: guam_hr_headers
      expect(response.parsed_body["job_applications"].map { |r| r["id"] }).to eq([ online_application.id ])

      get "/api/v1/admin/job_applications", params: { source: "fax" }, headers: guam_hr_headers
      expect(response.parsed_body["job_applications"].map { |r| r["id"] }).to contain_exactly(paper_id, online_application.id)
    end
  end

  describe "retention" do
    it "deletes an expired paper application and its scan like an online one, and keeps one on legal hold" do
      walk_in(answers: {}, scan_upload_tokens: [ upload_scan ])
      expired = JobApplication.find(response.parsed_body.dig("job_application", "id"))
      walk_in(answers: {}, scan_upload_tokens: [ upload_scan ], applicant_full_name: "Held Synthetic")
      held = JobApplication.find(response.parsed_body.dig("job_application", "id"))
      held.update!(legal_hold_at: Time.current, legal_hold_reason: "Synthetic charge")
      expired_key = expired.job_application_documents.sole.storage_key
      held_key = held.job_application_documents.sole.storage_key

      travel_to(13.months.from_now) { CareersRetentionPurgeJob.perform_now }

      expect(JobApplication.exists?(expired.id)).to be(false)
      expect(storage.head_object(key: expired_key)).to be_nil
      expect(JobApplication.find(held.id).source).to eq("paper")
      expect(storage.head_object(key: held_key)).not_to be_nil
      purge_log = AuditLog.where(action: "careers.retention_purge").order(:id).last
      expect(purge_log.metadata_json.to_json).not_to include("Walk In", "Held Synthetic", "walkin@")
    end
  end

  describe "Print blank applications" do
    it "downloads the printable form for any job on the person's islands, drafts too" do
      [ guam_job, guam_draft_job ].each do |job|
        get "/api/v1/admin/job_postings/#{job.id}/application_pdf", headers: guam_hr_headers
        expect(response).to have_http_status(:ok)
        expect(response.media_type).to eq("application/pdf")
        expect(response.body.b).to start_with("%PDF-1.4")
        expect(response.headers["Content-Disposition"]).to include("ambros-application-#{job.slug}.pdf")
        expect(response.body).to include("Applicant notice version #{SiteSetting.current.applicant_notice_version}")
      end

      get "/api/v1/admin/job_postings/#{saipan_job.id}/application_pdf", headers: guam_hr_headers
      expect(response).to have_http_status(:not_found)

      get "/api/v1/admin/job_postings/#{guam_job.id}/application_pdf"
      expect(response).to have_http_status(:unauthorized)
    end

    it "is a read: view-only staff print their island's forms, and staff without job access can't" do
      read_only_headers, = staff_headers(role_slug: "read-only", branch: guam)
      get "/api/v1/admin/job_postings/#{guam_job.id}/application_pdf", headers: read_only_headers
      expect(response).to have_http_status(:ok)
      expect(response.media_type).to eq("application/pdf")
      expect(response.headers["Cache-Control"]).to include("no-store")

      get "/api/v1/admin/job_postings/#{saipan_job.id}/application_pdf", headers: read_only_headers
      expect(response).to have_http_status(:not_found)

      marketing_headers, = staff_headers("marketing")
      get "/api/v1/admin/job_postings/#{guam_job.id}/application_pdf", headers: marketing_headers
      expect(response).to have_http_status(:forbidden)
    end
  end
end
