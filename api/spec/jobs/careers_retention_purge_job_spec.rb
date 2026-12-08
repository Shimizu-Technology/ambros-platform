require "rails_helper"

RSpec.describe CareersRetentionPurgeJob do
  let!(:branch) do
    Branch.create!(
      slug: "guam-purge-spec",
      name: "Guam Purge Spec",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      active: true
    )
  end

  let!(:posting) do
    JobPosting.create!(
      branch: branch,
      slug: "purge-spec-role",
      title: "Synthetic Purge Role",
      employment_type: "full_time",
      summary: "Summary for retention purge testing.",
      status: "open"
    )
  end

  def create_application(retain_until:, legal_hold_at: nil, legal_hold_reason: nil)
    JobApplication.create!(
      job_posting: posting,
      branch: branch,
      applicant_full_name: "Synthetic Applicant",
      applicant_email: "applicant-purge@example.test",
      applicant_phone: "+1 (671) 000-0299",
      answers_json: [],
      consent_attested: true,
      consent_attested_at: 13.months.ago,
      privacy_notice_version: "2026-12-v1",
      retain_until: retain_until,
      legal_hold_at: legal_hold_at,
      legal_hold_reason: legal_hold_reason
    )
  end

  def attach_document(application:, storage:, filename: "synthetic-resume.pdf")
    key = "resumes/#{application.id}/#{SecureRandom.uuid}.pdf"
    body = "%PDF-1.4\nsynthetic-body"
    storage.put_object(key: key, body: body, content_type: "application/pdf")
    JobApplicationDocument.create!(
      job_application: application,
      branch: application.branch,
      storage_key: key,
      original_filename: filename,
      content_type: "application/pdf",
      byte_size: body.bytesize,
      sha256_checksum: Digest::SHA256.hexdigest(body),
      verified_magic_bytes_at: Time.current
    )
  end

  it "purges expired applications, invokes attachment cleanup, skips legal holds, and writes a non-PII audit summary" do
    expired_app = create_application(retain_until: 2.days.ago)
    held_app = create_application(
      retain_until: 5.days.ago,
      legal_hold_at: 1.month.ago,
      legal_hold_reason: "Pending EEOC inquiry"
    )
    active_app = create_application(retain_until: 6.months.from_now)

    cleaned_ids = []
    CareersRetentionPurgeJob.attachment_cleanup_hook = ->(app) { cleaned_ids << app.id }

    result = described_class.perform_now

    expect(result).to eq(purged_count: 1, purged_documents_count: 0, skipped_legal_hold_count: 1)
    expect(cleaned_ids).to eq([ expired_app.id ])
    expect(JobApplication.exists?(expired_app.id)).to be(false)
    expect(JobApplication.exists?(held_app.id)).to be(true)
    expect(JobApplication.exists?(active_app.id)).to be(true)

    audit = AuditLog.where(action: "careers.retention_purge").order(:id).last
    expect(audit).not_to be_nil
    expect(audit.actor_role).to eq("system")
    expect(audit.target_type).to eq("JobApplication")
    expect(audit.metadata_json["purged_count"]).to eq(1)
    expect(audit.metadata_json["purged_documents_count"]).to eq(0)
    expect(audit.metadata_json["skipped_legal_hold_count"]).to eq(1)
    expect(audit.metadata_json.to_json).not_to include("Synthetic Applicant")
    expect(audit.metadata_json.to_json).not_to include("applicant-purge@example.test")
  end

  it "deletes private S3 resume objects for purged applications and preserves objects on legal hold or active rows" do
    storage = PrivateDocumentStorage::MemoryAdapter.new
    PrivateDocumentStorage.adapter = storage

    expired_app = create_application(retain_until: 2.days.ago)
    held_app = create_application(
      retain_until: 5.days.ago,
      legal_hold_at: 1.month.ago,
      legal_hold_reason: "Pending regulatory review"
    )
    active_app = create_application(retain_until: 6.months.from_now)

    expired_doc = attach_document(application: expired_app, storage: storage, filename: "expired-applicant.pdf")
    held_doc = attach_document(application: held_app, storage: storage, filename: "legal-hold-applicant.pdf")
    active_doc = attach_document(application: active_app, storage: storage, filename: "active-applicant.pdf")

    result = described_class.perform_now

    expect(result).to eq(purged_count: 1, purged_documents_count: 1, skipped_legal_hold_count: 1)
    expect(storage.deleted_keys).to eq([ expired_doc.storage_key ])
    expect(storage.head_object(key: expired_doc.storage_key)).to be_nil
    expect(storage.head_object(key: held_doc.storage_key)).not_to be_nil
    expect(storage.head_object(key: active_doc.storage_key)).not_to be_nil
    expect(JobApplicationDocument.exists?(expired_doc.id)).to be(false)
    expect(JobApplicationDocument.exists?(held_doc.id)).to be(true)
    expect(JobApplicationDocument.exists?(active_doc.id)).to be(true)

    audit = AuditLog.where(action: "careers.retention_purge").order(:id).last
    expect(audit.metadata_json["purged_documents_count"]).to eq(1)
    expect(audit.metadata_json.to_json).not_to include("expired-applicant.pdf")
  end

  it "rolls back purged deletions atomically and preserves S3 objects when audit recording fails" do
    storage = PrivateDocumentStorage::MemoryAdapter.new
    PrivateDocumentStorage.adapter = storage

    expired_app = create_application(retain_until: 2.days.ago)
    expired_doc = attach_document(application: expired_app, storage: storage)
    allow(AuditLog).to receive(:record!).and_raise(ActiveRecord::StatementInvalid, "simulated db failure")

    expect { described_class.perform_now }.to raise_error(ActiveRecord::StatementInvalid)
    expect(JobApplication.exists?(expired_app.id)).to be(true)
    expect(JobApplicationDocument.exists?(expired_doc.id)).to be(true)
    expect(storage.head_object(key: expired_doc.storage_key)).not_to be_nil
    expect(storage.deleted_keys).to be_empty
  end
end
