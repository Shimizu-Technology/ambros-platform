require "rails_helper"

RSpec.describe PreviewPiiPurgeJob do
  let(:memory_storage) { PrivateDocumentStorage::MemoryAdapter.new }

  let!(:branch) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end

  let!(:beer_cat) do
    BrandCategory.find_or_create_by!(slug: "beer") do |c|
      c.name = "Beer & Malt Beverages"
      c.regulated_category = true
    end
  end

  let!(:evergreen_brand) do
    Brand.create!(
      brand_category: beer_cat,
      slug: "purge-keep-lager",
      name: "Purge Keep Lager",
      age_gate_21: true,
      territory_slugs: [ branch.slug ]
    )
  end

  let!(:posting) do
    JobPosting.create!(
      branch: branch,
      slug: "purge-keep-posting",
      title: "Warehouse Associate",
      employment_type: "full_time",
      summary: "Evergreen posting preserved by preview PII purge.",
      status: "open"
    )
  end

  let!(:old_application) do
    app = JobApplication.create!(
      job_posting: posting,
      branch: branch,
      applicant_full_name: "Old Preview Applicant",
      applicant_email: "old-applicant@example.test",
      applicant_phone: "+1-671-000-0101",
      consent_attested: true
    )
    app.update_columns(created_at: 20.days.ago, updated_at: 20.days.ago)
    app
  end

  let!(:old_document) do
    key = "resumes/#{old_application.id}/old-resume.pdf"
    memory_storage.put_object(key: key, body: "%PDF-1.4 old", content_type: "application/pdf")
    JobApplicationDocument.create!(
      job_application: old_application,
      branch: branch,
      storage_key: key,
      original_filename: "old-resume.pdf",
      content_type: "application/pdf",
      byte_size: 12,
      sha256_checksum: "a" * 64,
      verified_magic_bytes_at: 20.days.ago
    )
  end

  let!(:old_consumed_pending_upload) do
    PendingUpload.create!(
      job_posting: posting,
      consumed_by_job_application: old_application,
      token_digest: "1" * 64,
      incoming_object_key: "incoming/old-consumed.pdf",
      original_filename: "old-resume.pdf",
      declared_content_type: "application/pdf",
      declared_byte_size: 12,
      status: "consumed",
      expires_at: 20.days.ago
    )
  end

  let!(:recent_application) do
    app = JobApplication.create!(
      job_posting: posting,
      branch: branch,
      applicant_full_name: "Recent Preview Applicant",
      applicant_email: "recent-applicant@example.test",
      applicant_phone: "+1-671-000-0102",
      consent_attested: true
    )
    app.update_columns(created_at: 3.days.ago, updated_at: 3.days.ago)
    app
  end

  let!(:recent_document) do
    key = "resumes/#{recent_application.id}/recent-resume.pdf"
    memory_storage.put_object(key: key, body: "%PDF-1.4 recent", content_type: "application/pdf")
    JobApplicationDocument.create!(
      job_application: recent_application,
      branch: branch,
      storage_key: key,
      original_filename: "recent-resume.pdf",
      content_type: "application/pdf",
      byte_size: 15,
      sha256_checksum: "b" * 64,
      verified_magic_bytes_at: 3.days.ago
    )
  end

  let!(:stale_pending_upload) do
    upload = PendingUpload.create!(
      job_posting: posting,
      token_digest: "2" * 64,
      incoming_object_key: "incoming/stale-upload.pdf",
      original_filename: "stale.pdf",
      declared_content_type: "application/pdf",
      declared_byte_size: 100,
      status: "expired",
      expires_at: 16.days.ago
    )
    upload.update_columns(created_at: 16.days.ago, updated_at: 16.days.ago)
    upload
  end

  let!(:fresh_pending_upload) do
    PendingUpload.create!(
      job_posting: posting,
      token_digest: "3" * 64,
      incoming_object_key: "incoming/fresh-upload.pdf",
      original_filename: "fresh.pdf",
      declared_content_type: "application/pdf",
      declared_byte_size: 100,
      status: "pending",
      expires_at: 15.minutes.from_now
    )
  end

  let!(:old_inquiry) do
    inq = Inquiry.create!(
      kind: "general",
      branch: branch,
      contact_name: "Old Inquiry Person",
      contact_email: "old-inquiry@example.test",
      message: "Old preview inquiry."
    )
    inq.update_columns(created_at: 20.days.ago, updated_at: 20.days.ago)
    inq
  end

  let!(:recent_inquiry) do
    inq = Inquiry.create!(
      kind: "general",
      branch: branch,
      contact_name: "Recent Inquiry Person",
      contact_email: "recent-inquiry@example.test",
      message: "Recent preview inquiry."
    )
    inq.update_columns(created_at: 2.days.ago, updated_at: 2.days.ago)
    inq
  end

  before do
    PrivateDocumentStorage.adapter = memory_storage
  end

  describe "hard production refusal" do
    it "raises PreviewOnlyOperationError and deletes ZERO rows or S3 objects when PLATFORM_MODE=production (even if DB marker is preview)" do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")

      expect do
        described_class.perform_now(env: { "PLATFORM_MODE" => "production" })
      end.to raise_error(described_class::PreviewOnlyOperationError)

      expect(JobApplication.count).to eq(2)
      expect(JobApplicationDocument.count).to eq(2)
      expect(PendingUpload.count).to eq(3)
      expect(Inquiry.count).to eq(2)
      expect(memory_storage.deleted_keys).to be_empty
    end

    it "raises PreviewOnlyOperationError and deletes ZERO rows or S3 objects when DB marker is production (even if PLATFORM_MODE=preview)" do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")

      expect do
        described_class.perform_now(env: { "PLATFORM_MODE" => "preview" })
      end.to raise_error(described_class::PreviewOnlyOperationError)

      expect(JobApplication.count).to eq(2)
      expect(JobApplicationDocument.count).to eq(2)
      expect(PendingUpload.count).to eq(3)
      expect(Inquiry.count).to eq(2)
      expect(memory_storage.deleted_keys).to be_empty
    end

    it "raises PreviewOnlyOperationError when PLATFORM_MODE is unset instead of silently falling back to preview" do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")

      expect do
        described_class.perform_now(env: {})
      end.to raise_error(described_class::PreviewOnlyOperationError)

      expect(JobApplication.count).to eq(2)
      expect(Inquiry.count).to eq(2)
    end
  end

  describe "preview 14-day retention purge & full wipe" do
    before do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
    end

    it "purges >14d applications (+ S3 resumes + cascaded pending_uploads), stale pending_uploads, and >14d inquiries while preserving <14d rows and evergreen CMS tables" do
      result = described_class.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })

      expect(result).to include(
        purged_applications_count: 1,
        purged_documents_count: 1,
        purged_pending_uploads_count: 1,
        purged_inquiries_count: 1,
        purge_all: false
      )

      # >14d PII rows and S3 objects purged
      expect(JobApplication.exists?(old_application.id)).to be(false)
      expect(JobApplicationDocument.exists?(old_document.id)).to be(false)
      expect(PendingUpload.exists?(old_consumed_pending_upload.id)).to be(false)
      expect(PendingUpload.exists?(stale_pending_upload.id)).to be(false)
      expect(Inquiry.exists?(old_inquiry.id)).to be(false)
      expect(memory_storage.deleted_keys).to eq([ old_document.storage_key ])

      # <14d PII rows & S3 objects preserved
      expect(JobApplication.exists?(recent_application.id)).to be(true)
      expect(JobApplicationDocument.exists?(recent_document.id)).to be(true)
      expect(PendingUpload.exists?(fresh_pending_upload.id)).to be(true)
      expect(Inquiry.exists?(recent_inquiry.id)).to be(true)
      expect(memory_storage.objects).to have_key(recent_document.storage_key)

      # Evergreen CMS tables untouched
      expect(Branch.exists?(branch.id)).to be(true)
      expect(Brand.exists?(evergreen_brand.id)).to be(true)
      expect(JobPosting.exists?(posting.id)).to be(true)

      # Writes single non-PII audit_logs entry
      audit = AuditLog.where(action: "preview.pii_purged").order(:id).last
      expect(audit).to be_present
      expect(audit.metadata_json["purged_applications_count"]).to eq(1)
      expect(audit.metadata_json["purged_documents_count"]).to eq(1)
      expect(audit.metadata_json["purged_pending_uploads_count"]).to eq(1)
      expect(audit.metadata_json["purged_inquiries_count"]).to eq(1)
      expect(audit.metadata_json.to_json).not_to include("old-applicant@example.test", "Old Preview Applicant", "old-inquiry@example.test")
    end

    it "supports explicit purge_all: true for a full preview PII reset" do
      result = described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })

      expect(result).to include(
        purged_applications_count: 2,
        purged_documents_count: 2,
        purged_inquiries_count: 2,
        purge_all: true
      )
      expect(JobApplication.count).to eq(0)
      expect(JobApplicationDocument.count).to eq(0)
      expect(PendingUpload.count).to eq(0)
      expect(Inquiry.count).to eq(0)
      expect(memory_storage.deleted_keys).to contain_exactly(old_document.storage_key, recent_document.storage_key)

      # Evergreen CMS tables still preserved
      expect(Branch.exists?(branch.id)).to be(true)
      expect(Brand.exists?(evergreen_brand.id)).to be(true)
      expect(JobPosting.exists?(posting.id)).to be(true)
    end
  end
end
