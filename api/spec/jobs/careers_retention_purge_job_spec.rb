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

    expect(result).to eq(purged_count: 1, skipped_legal_hold_count: 1)
    expect(cleaned_ids).to eq([ expired_app.id ])
    expect(JobApplication.exists?(expired_app.id)).to be(false)
    expect(JobApplication.exists?(held_app.id)).to be(true)
    expect(JobApplication.exists?(active_app.id)).to be(true)

    audit = AuditLog.where(action: "careers.retention_purge").order(:id).last
    expect(audit).not_to be_nil
    expect(audit.actor_role).to eq("system")
    expect(audit.target_type).to eq("JobApplication")
    expect(audit.metadata_json["purged_count"]).to eq(1)
    expect(audit.metadata_json["skipped_legal_hold_count"]).to eq(1)
    expect(audit.metadata_json.to_json).not_to include("Synthetic Applicant")
    expect(audit.metadata_json.to_json).not_to include("applicant-purge@example.test")
  end

  it "rolls back purged deletions atomically when audit recording fails" do
    expired_app = create_application(retain_until: 2.days.ago)
    allow(AuditLog).to receive(:record!).and_raise(ActiveRecord::StatementInvalid, "simulated db failure")

    expect { described_class.perform_now }.to raise_error(ActiveRecord::StatementInvalid)
    expect(JobApplication.exists?(expired_app.id)).to be(true)
  end
end
