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

  def create_pending_upload(status:, expires_at:, filename: "candidate-secret-name.pdf", application: nil, updated_at: Time.current)
    raw = PendingUpload.generate_raw_token
    record = PendingUpload.create!(
      job_posting: posting,
      token_digest: PendingUpload.digest_token(raw),
      incoming_object_key: "incoming/#{SecureRandom.uuid}.pdf",
      original_filename: filename,
      declared_content_type: "application/pdf",
      declared_byte_size: 128,
      status: status,
      expires_at: expires_at,
      consumed_at: application ? Time.current : nil,
      consumed_by_job_application: application
    )
    record.update_columns(updated_at: updated_at) if updated_at != record.updated_at
    record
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

    expect(result).to eq(
      purged_count: 1,
      purged_documents_count: 0,
      purged_pending_uploads_count: 0,
      skipped_legal_hold_count: 1
    )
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
    expect(audit.metadata_json["purged_pending_uploads_count"]).to eq(0)
    expect(audit.metadata_json["skipped_legal_hold_count"]).to eq(1)
    expect(audit.metadata_json).not_to have_key("failed_document_keys")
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

    expect(result).to eq(
      purged_count: 1,
      purged_documents_count: 1,
      purged_pending_uploads_count: 0,
      skipped_legal_hold_count: 1
    )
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

  it "cascade-deletes pending_uploads when parent JobApplication is purged and sweeps expired/rejected/stale non-consumed rows older than 24h" do
    storage = PrivateDocumentStorage::MemoryAdapter.new
    PrivateDocumentStorage.adapter = storage

    expired_app = create_application(retain_until: 2.days.ago)
    active_app = create_application(retain_until: 6.months.from_now)

    consumed_expired = create_pending_upload(
      status: "consumed",
      expires_at: 13.months.ago,
      filename: "purged-parent-resume.pdf",
      application: expired_app
    )
    consumed_active = create_pending_upload(
      status: "consumed",
      expires_at: 3.days.ago,
      filename: "active-parent-resume.pdf",
      application: active_app
    )
    stale_pending = create_pending_upload(
      status: "pending",
      expires_at: 25.hours.ago,
      filename: "abandoned-upload.pdf",
      updated_at: 25.hours.ago
    )
    old_expired = create_pending_upload(
      status: "expired",
      expires_at: 10.hours.ago,
      filename: "old-expired.pdf",
      updated_at: 26.hours.ago
    )
    old_rejected = create_pending_upload(
      status: "rejected",
      expires_at: 2.hours.from_now,
      filename: "old-rejected.pdf",
      updated_at: 26.hours.ago
    )
    fresh_pending = create_pending_upload(
      status: "pending",
      expires_at: 10.minutes.from_now,
      filename: "fresh-pending.pdf",
      updated_at: Time.current
    )
    recent_rejected = create_pending_upload(
      status: "rejected",
      expires_at: 10.minutes.from_now,
      filename: "recent-rejected.pdf",
      updated_at: 2.hours.ago
    )

    result = described_class.perform_now

    expect(result).to eq(
      purged_count: 1,
      purged_documents_count: 0,
      purged_pending_uploads_count: 3,
      skipped_legal_hold_count: 0
    )

    # Cascade-deleted with purged JobApplication
    expect(PendingUpload.exists?(consumed_expired.id)).to be(false)
    # Preserved on active JobApplication
    expect(PendingUpload.exists?(consumed_active.id)).to be(true)
    # Swept stale/expired/rejected > 24h
    expect(PendingUpload.exists?(stale_pending.id)).to be(false)
    expect(PendingUpload.exists?(old_expired.id)).to be(false)
    expect(PendingUpload.exists?(old_rejected.id)).to be(false)
    # Preserved recent pending/rejected < 24h
    expect(PendingUpload.exists?(fresh_pending.id)).to be(true)
    expect(PendingUpload.exists?(recent_rejected.id)).to be(true)

    audit = AuditLog.where(action: "careers.retention_purge").order(:id).last
    expect(audit.metadata_json["purged_pending_uploads_count"]).to eq(3)
    expect(audit.metadata_json.to_json).not_to include("purged-parent-resume.pdf")
    expect(audit.metadata_json.to_json).not_to include("abandoned-upload.pdf")
  end

  it "continues deleting remaining S3 keys when one key fails and logs accurate purged_documents_count and failed_document_keys" do
    storage = PrivateDocumentStorage::MemoryAdapter.new
    PrivateDocumentStorage.adapter = storage

    expired_app = create_application(retain_until: 2.days.ago)
    doc1 = attach_document(application: expired_app, storage: storage, filename: "first-secret.pdf")
    doc2 = attach_document(application: expired_app, storage: storage, filename: "second-secret.pdf")

    allow(PrivateDocumentStorage).to receive(:delete_object).and_call_original
    allow(PrivateDocumentStorage).to receive(:delete_object).with(key: doc1.storage_key).and_raise(
      Aws::S3::Errors::ServiceError.new(nil, "simulated S3 timeout")
    )

    result = described_class.perform_now

    expect(result).to eq(
      purged_count: 1,
      purged_documents_count: 1,
      purged_pending_uploads_count: 0,
      skipped_legal_hold_count: 0,
      failed_document_keys: [ doc1.storage_key ]
    )
    expect(storage.head_object(key: doc1.storage_key)).not_to be_nil
    expect(storage.head_object(key: doc2.storage_key)).to be_nil

    audit = AuditLog.where(action: "careers.retention_purge").order(:id).last
    expect(audit.metadata_json["purged_documents_count"]).to eq(1)
    expect(audit.metadata_json["failed_document_keys"]).to eq([ doc1.storage_key ])
    expect(audit.metadata_json.to_json).not_to include("first-secret.pdf")
    expect(audit.metadata_json.to_json).not_to include("second-secret.pdf")
  end

  it "rolls back purged deletions atomically and preserves S3 objects when a DB failure occurs in the purge transaction" do
    storage = PrivateDocumentStorage::MemoryAdapter.new
    PrivateDocumentStorage.adapter = storage

    expired_app = create_application(retain_until: 2.days.ago)
    expired_doc = attach_document(application: expired_app, storage: storage)
    CareersRetentionPurgeJob.attachment_cleanup_hook = ->(_app) { raise ActiveRecord::StatementInvalid, "simulated db failure" }

    expect { described_class.perform_now }.to raise_error(ActiveRecord::StatementInvalid)
    expect(JobApplication.exists?(expired_app.id)).to be(true)
    expect(JobApplicationDocument.exists?(expired_doc.id)).to be(true)
    expect(storage.head_object(key: expired_doc.storage_key)).not_to be_nil
    expect(storage.deleted_keys).to be_empty
  end
end
