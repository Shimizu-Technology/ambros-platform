require "rails_helper"
require "zlib"

RSpec.describe "Private Applicant Document Upload Pipeline & Audited HR Download", type: :request do
  let!(:guam_branch) do
    Branch.create!(
      slug: "guam-doc-spec",
      name: "Guam Doc Spec",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      active: true
    )
  end

  let!(:saipan_branch) do
    Branch.create!(
      slug: "saipan-doc-spec",
      name: "Saipan Doc Spec",
      territory_code: "MP",
      timezone: "Pacific/Saipan",
      active: true
    )
  end

  let!(:guam_job) do
    JobPosting.create!(
      branch: guam_branch,
      slug: "guam-doc-role",
      title: "Guam Warehouse Role",
      employment_type: "full_time",
      summary: "Synthetic role for private applicant document specs.",
      status: "open"
    )
  end

  let!(:saipan_job) do
    JobPosting.create!(
      branch: saipan_branch,
      slug: "saipan-doc-role",
      title: "Saipan Delivery Role",
      employment_type: "full_time",
      summary: "Synthetic Saipan role for token ownership and RBAC specs.",
      status: "open"
    )
  end

  let!(:closed_job) do
    JobPosting.create!(
      branch: guam_branch,
      slug: "closed-doc-role",
      title: "Closed Role",
      employment_type: "full_time",
      summary: "Closed role refusing uploads.",
      status: "closed"
    )
  end

  let!(:draft_job) do
    JobPosting.create!(
      branch: guam_branch,
      slug: "draft-doc-role",
      title: "Draft Role",
      employment_type: "full_time",
      summary: "Draft role refusing uploads.",
      status: "draft"
    )
  end

  let!(:storage) { PrivateDocumentStorage::MemoryAdapter.new }

  before do
    configure_test_clerk_jwks!
    PrivateDocumentStorage.adapter = storage
    TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }
    StaffAlertEmail.custom_sender = ->(_payload) { { status: "delivered", id: "mock" } }
  end

  def auth_headers_for(staff, mfa_verified: true)
    token = build_staff_jwt(
      sub: staff.clerk_user_id,
      email: staff.email,
      email_verified: true,
      mfa: mfa_verified
    )
    auth_headers(token)
  end

  def create_staff_with_role(role:, branch: nil, clerk_id:, email:, mfa_verified: true)
    user = StaffUser.create!(
      clerk_user_id: clerk_id,
      email: email,
      full_name: "Synthetic #{role}",
      mfa_verified_at: mfa_verified ? Time.current : nil
    )
    LegacyStaffRoles.assign!(user, role, branch: branch, pickup_store: nil)
    user
  end

  def build_minimal_docx
    entries = {
      "[Content_Types].xml" => "<Types/>",
      "word/document.xml" => "<w:document><w:body/></w:document>"
    }
    local_parts = +"".b
    cd_parts = +"".b
    offset = 0

    entries.each do |name, data|
      name_b = name.b
      data_b = data.b
      crc = Zlib.crc32(data_b)
      lh = [ 0x04034b50, 20, 0, 0, 0, 0, crc, data_b.bytesize, data_b.bytesize, name_b.bytesize, 0 ].pack("VvvvvvVVVvv")
      local_parts << lh << name_b << data_b
      cd = [
        0x02014b50, 20, 20, 0, 0, 0, 0, crc, data_b.bytesize, data_b.bytesize,
        name_b.bytesize, 0, 0, 0, 0, 0, offset
      ].pack("VvvvvvvVVVvvvvvVV")
      cd_parts << cd << name_b
      offset += lh.bytesize + name_b.bytesize + data_b.bytesize
    end

    eocd = [ 0x06054b50, 0, 0, entries.size, entries.size, cd_parts.bytesize, offset, 0 ].pack("VvvvvVVv")
    local_parts << cd_parts << eocd
  end

  def request_upload_token(job:, filename:, content_type:, byte_size:)
    post "/api/v1/public/jobs/#{job.slug}/upload_tokens",
         params: { filename: filename, content_type: content_type, byte_size: byte_size },
         as: :json
    response
  end

  def submit_application(job:, upload_token: nil, upload_tokens: nil)
    payload = {
      applicant_full_name: "Synthetic Candidate",
      applicant_email: "candidate@example.test",
      applicant_phone: "+1 (671) 000-0311",
      consent_attested: true,
      answers: {}
    }
    payload[:upload_token] = upload_token if upload_token
    payload[:upload_tokens] = upload_tokens if upload_tokens

    post "/api/v1/public/jobs/#{job.slug}/applications", params: payload, as: :json
    response
  end

  describe "POST /api/v1/public/jobs/:slug/upload_tokens" do
    it "mints a single-use upload token with encrypted filename and presigned incoming/ POST policy" do
      res = request_upload_token(
        job: guam_job,
        filename: "Synthetic Resume.pdf",
        content_type: "application/pdf",
        byte_size: 2048
      )

      expect(res).to have_http_status(:created)
      body = JSON.parse(res.body)
      raw_token = body["upload_token"]
      expect(raw_token).to be_present
      expect(body["upload"]["url"]).to eq("https://private-storage.example.test/upload")
      expect(body["upload"]["fields"]["key"]).to start_with("incoming/")
      expect(body["upload"]["fields"]["key"]).to end_with(".pdf")
      expect(body["upload"]["fields"]["Content-Type"]).to eq("application/pdf")
      expect(body["upload"]["fields"]["x-amz-server-side-encryption"]).to eq("AES256")
      expect(body["upload"]["fields"]["x-amz-meta-min-bytes"]).to eq("1")
      expect(body["upload"]["fields"]["x-amz-meta-max-bytes"]).to eq("10485760")

      record = PendingUpload.order(:id).last
      expect(record.token_digest).to eq(PendingUpload.digest_token(raw_token))
      expect(record.token_digest).not_to eq(raw_token)
      expect(record.original_filename).to eq("Synthetic Resume.pdf")

      raw_db_filename = ActiveRecord::Base.connection.select_value(
        "SELECT original_filename FROM pending_uploads WHERE id = #{record.id}"
      )
      expect(raw_db_filename).not_to include("Synthetic Resume.pdf")
    end

    it "refuses draft and closed jobs with 422" do
      expect(
        request_upload_token(job: closed_job, filename: "r.pdf", content_type: "application/pdf", byte_size: 100)
      ).to have_http_status(:unprocessable_content)

      expect(
        request_upload_token(job: draft_job, filename: "r.pdf", content_type: "application/pdf", byte_size: 100)
      ).to have_http_status(:unprocessable_content)
    end

    it "refuses legacy .doc, disallowed extensions, empty files, oversized files, and MIME mismatches (422)" do
      invalid_cases = [
        [ "legacy.doc", "application/msword", 1024 ],
        [ "script.sh", "text/x-shellscript", 100 ],
        [ "binary.exe", "application/octet-stream", 500 ],
        [ "empty.pdf", "application/pdf", 0 ],
        [ "too-big.pdf", "application/pdf", 10_485_761 ],
        [ "mismatch.pdf", "image/png", 1024 ]
      ]

      invalid_cases.each do |filename, content_type, byte_size|
        res = request_upload_token(
          job: guam_job,
          filename: filename,
          content_type: content_type,
          byte_size: byte_size
        )
        expect(res).to have_http_status(:unprocessable_content), "Expected 422 for #{filename}"
      end
      expect(PendingUpload.count).to eq(0)
    end

    it "fails closed with 503 when private S3 storage is not configured" do
      PrivateDocumentStorage.adapter = nil
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with("AWS_S3_PRIVATE_BUCKET").and_return(nil)
      allow(ENV).to receive(:[]).with("AWS_PRIVATE_BUCKET").and_return(nil)

      res = request_upload_token(job: guam_job, filename: "resume.pdf", content_type: "application/pdf", byte_size: 120)
      expect(res).to have_http_status(:service_unavailable)
      expect(JSON.parse(res.body)["code"]).to eq("document_storage_not_configured")
    end

    it "returns 503 storage_unavailable when AWS S3 raises Aws::S3::Errors::ServiceError" do
      allow(PrivateDocumentStorage).to receive(:presign_post).and_raise(
        Aws::S3::Errors::ServiceError.new(nil, "simulated S3 outage")
      )

      res = request_upload_token(job: guam_job, filename: "resume.pdf", content_type: "application/pdf", byte_size: 120)
      expect(res).to have_http_status(:service_unavailable)
      body = JSON.parse(res.body)
      expect(body["error"]).to eq("storage_unavailable")
      expect(body["message"]).to eq("Document storage is temporarily unavailable. Please try again shortly.")
    end

    it "throttles excessive upload token requests via Rack::Attack (including trailing slash / .json)" do
      previous_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      allow(ENV).to receive(:fetch).and_call_original
      allow(ENV).to receive(:fetch).with("CAREERS_UPLOAD_TOKEN_RATE_LIMIT", "").and_return("2")

      2.times do
        post "/api/v1/public/jobs/#{guam_job.slug}/upload_tokens",
             params: { filename: "r.pdf", content_type: "application/pdf", byte_size: 100 },
             as: :json
        expect(response).to have_http_status(:created)
      end

      post "/api/v1/public/jobs/#{guam_job.slug}/upload_tokens.json",
           params: { filename: "r.pdf", content_type: "application/pdf", byte_size: 100 },
           as: :json
      expect(response).to have_http_status(:too_many_requests)
    ensure
      Rack::Attack.cache.store = previous_store
    end
  end

  describe "attaching verified documents on application submission" do
    it "verifies magic bytes and moves valid PDF, DOCX, JPG, PNG, and HEIC uploads from incoming/ to resumes/{app_id}/" do
      valid_files = [
        [ "resume.pdf", "application/pdf", "%PDF-1.5\nvalid-pdf-bytes" ],
        [
          "resume.docx",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          build_minimal_docx
        ],
        [ "paper-app.jpg", "image/jpeg", "\xFF\xD8\xFF\xE0\x00\x10JFIF\x00\x01".b ],
        [ "paper-app.png", "image/png", "\x89PNG\r\n\x1A\n\x00\x00\x00\rIHDR".b ],
        [ "iphone-app.heic", "image/heic", [ 24 ].pack("N") + "ftyp".b + "heic".b + [ 0 ].pack("N") + "mif1heic".b ]
      ]

      valid_files.each do |filename, mime, bytes|
        token_res = request_upload_token(job: guam_job, filename: filename, content_type: mime, byte_size: bytes.bytesize)
        expect(token_res).to have_http_status(:created)
        token_body = JSON.parse(token_res.body)
        incoming_key = token_body["upload"]["fields"]["key"]

        storage.put_object(key: incoming_key, body: bytes, content_type: mime)

        app_res = submit_application(job: guam_job, upload_token: token_body["upload_token"])
        expect(app_res).to have_http_status(:created), "Failed for #{filename}: #{app_res.body}"

        app_body = JSON.parse(app_res.body)
        expect(app_body["application"]["documents_count"]).to eq(1)
        expect(app_body["application"]["documents"].first["filename"]).to eq(filename)

        application = JobApplication.find_by!(public_reference: app_body["application"]["public_reference"])
        doc = application.job_application_documents.sole
        expect(doc.storage_key).to start_with("resumes/#{application.id}/")
        expect(doc.content_type).to eq(mime)
        expect(doc.byte_size).to eq(bytes.bytesize)
        expect(doc.sha256_checksum).to eq(Digest::SHA256.hexdigest(bytes))
        expect(storage.head_object(key: doc.storage_key)).not_to be_nil
        expect(storage.head_object(key: incoming_key)).to be_nil

        raw_doc_name = ActiveRecord::Base.connection.select_value(
          "SELECT original_filename FROM job_application_documents WHERE id = #{doc.id}"
        )
        expect(raw_doc_name).not_to include(filename)

        pending = PendingUpload.find_by_raw_token(token_body["upload_token"])
        expect(pending.status).to eq("consumed")
        expect(pending.consumed_by_job_application_id).to eq(application.id)
      end
    end

    it "rejects spoofed magic bytes (422), deletes incoming/ object, and marks pending upload rejected" do
      token_res = request_upload_token(
        job: guam_job,
        filename: "spoofed.pdf",
        content_type: "application/pdf",
        byte_size: 16
      )
      token_body = JSON.parse(token_res.body)
      incoming_key = token_body["upload"]["fields"]["key"]

      storage.put_object(key: incoming_key, body: "MZ\x90\x00not-a-pdf-exe!".b, content_type: "application/pdf")

      res = submit_application(job: guam_job, upload_token: token_body["upload_token"])
      expect(res).to have_http_status(:unprocessable_content)
      expect(JSON.parse(res.body)["code"]).to eq("spoofed_file_content")
      expect(storage.head_object(key: incoming_key)).to be_nil
      expect(storage.deleted_keys).to include(incoming_key)
      expect(PendingUpload.find_by_raw_token(token_body["upload_token"]).status).to eq("rejected")
      expect(JobApplication.count).to eq(0)
    end

    it "rejects replayed, expired, unknown, and other-job upload tokens with 422 and plain-English copy (no token jargon)" do
      # 1) Unknown token
      res_unknown = submit_application(job: guam_job, upload_token: "unknown_token_xyz")
      expect(res_unknown).to have_http_status(:unprocessable_content)
      unknown_body = JSON.parse(res_unknown.body)
      expect(unknown_body["code"]).to eq("invalid_upload_token")
      expect(unknown_body["message"]).not_to match(/token/i)

      # 2) Valid upload followed by replay
      pdf = "%PDF-1.4\nlegit"
      tok1 = JSON.parse(
        request_upload_token(job: guam_job, filename: "r.pdf", content_type: "application/pdf", byte_size: pdf.bytesize).body
      )
      storage.put_object(key: tok1["upload"]["fields"]["key"], body: pdf, content_type: "application/pdf")
      expect(submit_application(job: guam_job, upload_token: tok1["upload_token"])).to have_http_status(:created)

      res_replay = submit_application(job: guam_job, upload_token: tok1["upload_token"])
      expect(res_replay).to have_http_status(:unprocessable_content)
      replay_body = JSON.parse(res_replay.body)
      expect(replay_body["code"]).to eq("upload_token_replayed")
      expect(replay_body["message"]).not_to match(/token/i)

      # 3) Expired token
      tok2 = JSON.parse(
        request_upload_token(job: guam_job, filename: "exp.pdf", content_type: "application/pdf", byte_size: pdf.bytesize).body
      )
      incoming2 = tok2["upload"]["fields"]["key"]
      storage.put_object(key: incoming2, body: pdf, content_type: "application/pdf")
      PendingUpload.find_by_raw_token(tok2["upload_token"]).update!(expires_at: 2.minutes.ago)

      res_expired = submit_application(job: guam_job, upload_token: tok2["upload_token"])
      expect(res_expired).to have_http_status(:unprocessable_content)
      expired_body = JSON.parse(res_expired.body)
      expect(expired_body["code"]).to eq("upload_token_expired")
      expect(expired_body["message"]).not_to match(/token/i)
      expect(storage.head_object(key: incoming2)).to be_nil

      # 4) Other-job (unowned) token
      tok3 = JSON.parse(
        request_upload_token(job: saipan_job, filename: "saipan.pdf", content_type: "application/pdf", byte_size: pdf.bytesize).body
      )
      storage.put_object(key: tok3["upload"]["fields"]["key"], body: pdf, content_type: "application/pdf")

      res_other_job = submit_application(job: guam_job, upload_token: tok3["upload_token"])
      expect(res_other_job).to have_http_status(:unprocessable_content)
      other_job_body = JSON.parse(res_other_job.body)
      expect(other_job_body["code"]).to eq("upload_token_job_mismatch")
      expect(other_job_body["message"]).not_to match(/token/i)
    end

    it "rejects with 422, deletes incoming/, and marks rejected when incoming/ object is overwritten between verify and copy (TOCTOU guard)" do
      pdf = "%PDF-1.4\ninitial-verified-pdf"
      tok = JSON.parse(
        request_upload_token(job: guam_job, filename: "toctou.pdf", content_type: "application/pdf", byte_size: pdf.bytesize).body
      )
      incoming_key = tok["upload"]["fields"]["key"]
      storage.put_object(key: incoming_key, body: pdf, content_type: "application/pdf")

      # Simulate an attacker overwriting the incoming/ object with malicious bytes
      # right after get_object succeeds and before copy_object runs.
      allow(storage).to receive(:get_object).and_wrap_original do |original, **kwargs|
        result = original.call(**kwargs)
        storage.put_object(key: incoming_key, body: "MZ\x90\x00overwritten-payload".b, content_type: "application/pdf")
        result
      end

      res = submit_application(job: guam_job, upload_token: tok["upload_token"])
      expect(res).to have_http_status(:unprocessable_content)
      body = JSON.parse(res.body)
      expect(body["code"]).to eq("upload_modified")
      expect(body["message"]).not_to match(/token/i)
      expect(storage.head_object(key: incoming_key)).to be_nil
      expect(PendingUpload.find_by_raw_token(tok["upload_token"]).status).to eq("rejected")
      expect(JobApplication.count).to eq(0)
      expect(storage.objects.keys.select { |k| k.start_with?("resumes/") }).to be_empty
    end

    it "returns 503 storage_unavailable on application submission when S3 raises Aws::S3::Errors::ServiceError" do
      pdf = "%PDF-1.4\ns3-outage"
      tok = JSON.parse(
        request_upload_token(job: guam_job, filename: "r.pdf", content_type: "application/pdf", byte_size: pdf.bytesize).body
      )
      storage.put_object(key: tok["upload"]["fields"]["key"], body: pdf, content_type: "application/pdf")

      allow(PrivateDocumentStorage).to receive(:copy_object).and_raise(
        Aws::S3::Errors::ServiceError.new(nil, "simulated S3 copy failure")
      )

      res = submit_application(job: guam_job, upload_token: tok["upload_token"])
      expect(res).to have_http_status(:service_unavailable)
      body = JSON.parse(res.body)
      expect(body["error"]).to eq("storage_unavailable")
      expect(body["message"]).to eq("Document storage is temporarily unavailable. Please try again shortly.")
    end

    it "compensates by deleting copied resumes/ objects if DB commit fails after copy" do
      pdf = "%PDF-1.4\nrollback-test"
      tok = JSON.parse(
        request_upload_token(job: guam_job, filename: "r.pdf", content_type: "application/pdf", byte_size: pdf.bytesize).body
      )
      storage.put_object(key: tok["upload"]["fields"]["key"], body: pdf, content_type: "application/pdf")

      allow(JobApplicationDocument).to receive(:create!).and_raise(ActiveRecord::StatementInvalid, "simulated db failure")

      expect {
        submit_application(job: guam_job, upload_token: tok["upload_token"])
      }.to raise_error(ActiveRecord::StatementInvalid)

      resume_keys = storage.objects.keys.select { |k| k.start_with?("resumes/") }
      expect(resume_keys).to be_empty
    end
  end

  describe "GET /api/v1/admin/job_applications/:id/documents/:document_id/download (RBAC, headers, audit log)" do
    let!(:super_admin) { create_staff_with_role(role: "super_admin", clerk_id: "clerk_sa_doc", email: "sa-doc@example.test") }
    let!(:global_hr) { create_staff_with_role(role: "hr_manager", clerk_id: "clerk_ghr_doc", email: "ghr-doc@example.test") }
    let!(:guam_hr) { create_staff_with_role(role: "hr_manager", branch: guam_branch, clerk_id: "clerk_guhr_doc", email: "guhr-doc@example.test") }
    let!(:saipan_hr) { create_staff_with_role(role: "hr_manager", branch: saipan_branch, clerk_id: "clerk_sphr_doc", email: "sphr-doc@example.test") }
    let!(:guam_bm) { create_staff_with_role(role: "branch_manager", branch: guam_branch, clerk_id: "clerk_gubm_doc", email: "gubm-doc@example.test") }
    let!(:marketing) { create_staff_with_role(role: "marketing", clerk_id: "clerk_mkt_doc", email: "mkt-doc@example.test") }
    let!(:rewards_ops) { create_staff_with_role(role: "rewards_ops", clerk_id: "clerk_rops_doc", email: "rops-doc@example.test") }

    let!(:application) do
      JobApplication.create!(
        job_posting: guam_job,
        branch: guam_branch,
        applicant_full_name: "Synthetic Applicant",
        applicant_email: "secret-applicant@example.test",
        applicant_phone: "+1 (671) 000-0411",
        answers_json: [],
        consent_attested: true,
        consent_attested_at: Time.current,
        privacy_notice_version: "2026-12-v1",
        retain_until: 12.months.from_now
      )
    end

    let!(:pdf_bytes) { "%PDF-1.4\nconfidential-resume-body".b }
    let!(:document) do
      key = "resumes/#{application.id}/#{SecureRandom.uuid}.pdf"
      storage.put_object(key: key, body: pdf_bytes, content_type: "application/pdf")
      JobApplicationDocument.create!(
        job_application: application,
        branch: guam_branch,
        storage_key: key,
        original_filename: "Synthetic Candidate Resume.pdf",
        content_type: "application/pdf",
        byte_size: pdf_bytes.bytesize,
        sha256_checksum: Digest::SHA256.hexdigest(pdf_bytes),
        verified_magic_bytes_at: Time.current
      )
    end

    let(:download_path) { "/api/v1/admin/job_applications/#{application.id}/documents/#{document.id}/download" }

    it "returns 401 for unauthenticated callers" do
      get download_path
      expect(response).to have_http_status(:unauthorized)
    end

    it "returns 403 for marketing, rewards_ops, and managers from other islands" do
      [ marketing, rewards_ops, saipan_hr, staff_with_roles!([ "island-manager", { branch: saipan_branch } ]) ].each do |staff|
        get download_path, headers: auth_headers_for(staff)
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{staff.email}, got #{response.status}"
      end
      expect(AuditLog.where(action: "careers.document_downloaded").count).to eq(0)
    end

    it "returns 403 when hr_manager lacks MFA verification (switch on)" do
      require_staff_mfa!
      get download_path, headers: auth_headers_for(global_hr, mfa_verified: false)
      expect(response).to have_http_status(:forbidden)
      expect(JSON.parse(response.body)["code"]).to eq("staff_mfa_required")
    end

    it "issues a 60s attachment presigned GET URL with nosniff + no-store + non-PII audit log for super_admin, global hr_manager, and own-branch hr_manager" do
      [ super_admin, global_hr, guam_hr, guam_bm ].each do |staff|
        get download_path, headers: auth_headers_for(staff)
        expect(response).to have_http_status(:ok)
        expect(response.headers["X-Content-Type-Options"]).to eq("nosniff")
        expect(response.headers["Cache-Control"]).to include("no-store")
        expect(response.headers["Content-Disposition"]).to be_nil

        body = JSON.parse(response.body)
        expect(body["expires_in"]).to eq(60)
        expect(body["filename"]).to eq("Synthetic Candidate Resume.pdf")
        expect(body["content_type"]).to eq("application/pdf")
        expect(body["content_disposition"]).to eq('attachment; filename="Synthetic Candidate Resume.pdf"')
        expect(body["download_url"]).to include("X-Amz-Expires=60")
        expect(body["download_url"]).to include("response-content-disposition=attachment")
      end

      audits = AuditLog.where(action: "careers.document_downloaded").order(:id).to_a
      expect(audits.size).to eq(4)
      last_audit = audits.last
      expect(last_audit.target_type).to eq("JobApplicationDocument")
      expect(last_audit.target_id).to eq(document.id.to_s)
      expect(last_audit.metadata_json["job_application_id"]).to eq(application.id)
      expect(last_audit.metadata_json["document_id"]).to eq(document.id)
      expect(last_audit.metadata_json["branch_id"]).to eq(guam_branch.id)
      # Zero PII or filename in audit_logs
      expect(last_audit.metadata_json.to_json).not_to include("Synthetic Candidate Resume.pdf")
      expect(last_audit.metadata_json.to_json).not_to include("secret-applicant@example.test")
      expect(last_audit.metadata_json.to_json).not_to include("Synthetic Applicant")
    end

    it "supports mode=stream delivering attachment bytes directly with nosniff + attachment headers + audit log" do
      get "#{download_path}?mode=stream", headers: auth_headers_for(guam_hr)

      expect(response).to have_http_status(:ok)
      expect(response.headers["X-Content-Type-Options"]).to eq("nosniff")
      expect(response.headers["Cache-Control"]).to include("no-store")
      expect(response.headers["Content-Disposition"]).to include("attachment")
      expect(response.headers["Content-Disposition"]).to include("Synthetic Candidate Resume.pdf")
      expect(response.media_type).to eq("application/pdf")
      expect(response.body.b).to eq(pdf_bytes)

      audit = AuditLog.where(action: "careers.document_downloaded").order(:id).last
      expect(audit.metadata_json["mode"]).to eq("stream")
    end

    it "returns 503 storage_unavailable on HR download when S3 raises Aws::S3::Errors::ServiceError" do
      allow(PrivateDocumentStorage).to receive(:get_object_bytes).and_raise(
        Aws::S3::Errors::ServiceError.new(nil, "simulated S3 read failure")
      )

      get "#{download_path}?mode=stream", headers: auth_headers_for(guam_hr)
      expect(response).to have_http_status(:service_unavailable)
      body = JSON.parse(response.body)
      expect(body["error"]).to eq("storage_unavailable")
      expect(body["message"]).to eq("Document storage is temporarily unavailable. Please try again shortly.")
    end

    it "blocks text-field driver's license probes (422) while allowing yes_no 'Do you have a valid driver's license?' (200)" do
      [
        "Your driver's license",
        "Enter driver's license",
        "Driver's License (include state)",
        "Driver's license and expiration date"
      ].each do |label|
        patch "/api/v1/admin/job_postings/#{guam_job.id}",
              params: {
                job_posting: {
                  custom_fields_json: [
                    { key: "driver_info", label: label, field_type: "text", required: false }
                  ]
                }
              },
              headers: auth_headers_for(global_hr),
              as: :json
        expect(response).to have_http_status(:unprocessable_content), "Expected 422 for text probe '#{label}'"
      end

      patch "/api/v1/admin/job_postings/#{guam_job.id}",
            params: {
              job_posting: {
                custom_fields_json: [
                  {
                    key: "valid_drivers_license",
                    label: "Do you have a valid driver's license?",
                    field_type: "yes_no",
                    required: true
                  }
                ]
              }
            },
            headers: auth_headers_for(global_hr),
            as: :json
      expect(response).to have_http_status(:ok)
    end

    it "exposes sanitized document metadata (without storage_key) in admin job_applications index/show" do
      get "/api/v1/admin/job_applications/#{application.id}", headers: auth_headers_for(guam_hr)
      expect(response).to have_http_status(:ok)

      docs = JSON.parse(response.body)["job_application"]["documents"]
      expect(docs.size).to eq(1)
      expect(docs.first["id"]).to eq(document.id)
      expect(docs.first["filename"]).to eq("Synthetic Candidate Resume.pdf")
      expect(docs.first["content_type"]).to eq("application/pdf")
      expect(docs.first["byte_size"]).to eq(pdf_bytes.bytesize)
      expect(docs.first).not_to have_key("storage_key")
    end
  end
end
