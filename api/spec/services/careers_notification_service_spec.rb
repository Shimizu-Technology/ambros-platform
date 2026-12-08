require "rails_helper"

RSpec.describe CareersNotificationService do
  let!(:branch) do
    Branch.create!(
      slug: "guam-notify-spec",
      name: "Guam Notify Spec",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      contact_email: "hr-desk@example.test",
      active: true
    )
  end

  let!(:posting) do
    JobPosting.create!(
      branch: branch,
      slug: "notify-spec-role",
      title: "Synthetic Warehouse Driver",
      employment_type: "full_time",
      summary: "Synthetic notification test role.",
      status: "open"
    )
  end

  let!(:application) do
    JobApplication.create!(
      job_posting: posting,
      branch: branch,
      applicant_full_name: "Alex Rivera Synthetic",
      applicant_email: "alex-private@example.test",
      applicant_phone: "+1 (671) 000-0277",
      applicant_address: "123 Marine Corps Dr, Tamuning, GU",
      answers_json: [
        {
          "key" => "secret_note",
          "label" => "Experience",
          "field_type" => "textarea",
          "required" => false,
          "answer" => "Confidential applicant answer text"
        }
      ],
      consent_attested: true,
      consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1",
      retain_until: 12.months.from_now
    )
  end

  it "builds a strictly zero-PII email alert containing only reference, title, branch, and admin link" do
    payload = described_class.build_no_pii_payload(
      application,
      env: { "PLATFORM_MODE" => "preview" }
    )

    expect(payload[:to]).to eq("admin@shimizu-technology.com")
    expect(payload[:subject]).to include(application.public_reference)
    expect(payload[:subject]).to include("Synthetic Warehouse Driver")
    expect(payload[:subject]).to include("Guam Notify Spec")
    expect(payload[:text]).to include(application.public_reference)
    expect(payload[:text]).to include("tab=applications")

    combined = "#{payload[:subject]}\n#{payload[:text]}"
    expect(combined).not_to include("Alex Rivera Synthetic")
    expect(combined).not_to include("alex-private@example.test")
    expect(combined).not_to include("000-0277")
    expect(combined).not_to include("123 Marine Corps Dr")
    expect(combined).not_to include("Confidential applicant answer text")
  end

  it "routes preview mode strictly to @shimizu-technology.com and overrides any other domain" do
    preview_recipient = described_class.resolve_recipient(
      branch: branch,
      env: {
        "PLATFORM_MODE" => "preview",
        "PREVIEW_SANDBOX_EMAIL" => "qa-sandbox@shimizu-technology.com"
      }
    )
    expect(preview_recipient).to eq("qa-sandbox@shimizu-technology.com")

    non_shimizu_recipient = described_class.resolve_recipient(
      branch: branch,
      env: {
        "PLATFORM_MODE" => "preview",
        "PREVIEW_SANDBOX_EMAIL" => "blocked@example-personal-override.test"
      }
    )
    expect(non_shimizu_recipient).to eq("admin@shimizu-technology.com")
  end

  it "routes production mode to CAREERS_HR_ALERT_EMAIL or branch contact_email and refuses silent fallback to Shimizu inbox" do
    prod_recipient = described_class.resolve_recipient(
      branch: branch,
      env: {
        "PLATFORM_MODE" => "production",
        "EMAIL_DELIVERY_MODE" => "live",
        "CAREERS_HR_ALERT_EMAIL" => "hr-team@ambros-example.test"
      }
    )
    expect(prod_recipient).to eq("hr-team@ambros-example.test")

    fallback_recipient = described_class.resolve_recipient(
      branch: branch,
      env: {
        "PLATFORM_MODE" => "production",
        "EMAIL_DELIVERY_MODE" => "live"
      }
    )
    expect(fallback_recipient).to eq("hr-desk@example.test")

    branch_without_email = Branch.create!(
      slug: "no-email-notify-spec",
      name: "No Email Spec",
      territory_code: "PW",
      timezone: "Pacific/Palau",
      contact_email: nil,
      active: true
    )
    no_email_posting = JobPosting.create!(
      branch: branch_without_email,
      slug: "no-email-role",
      title: "Unconfigured HR Role",
      employment_type: "full_time",
      summary: "Production missing recipient test.",
      status: "open"
    )
    no_email_app = JobApplication.create!(
      job_posting: no_email_posting,
      branch: branch_without_email,
      applicant_full_name: "Casey Synthetic",
      applicant_email: "casey@example.test",
      applicant_phone: "+680 000-0278",
      answers_json: [],
      consent_attested: true,
      consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1",
      retain_until: 12.months.from_now
    )

    expect(
      described_class.resolve_recipient(
        branch: branch_without_email,
        env: { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live" }
      )
    ).to be_nil

    result = described_class.notify_new_application(
      no_email_app,
      env: { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live" }
    )
    expect(result[:delivered]).to be(false)
    expect(result[:reason]).to eq("recipient_unconfigured")
    expect(result[:recipient]).to be_nil
  end

  it "gracefully no-ops when RESEND_API_KEY is unset and invokes delivery adapter when stubbed" do
    noop_result = described_class.notify_new_application(application, env: { "PLATFORM_MODE" => "preview" })
    expect(noop_result[:delivered]).to be(false)
    expect(noop_result[:reason]).to eq("resend_unconfigured")

    delivered = []
    described_class.delivery_adapter = ->(payload) { delivered << payload }
    res = described_class.notify_new_application(application, env: { "PLATFORM_MODE" => "preview" })
    expect(res[:delivered]).to be(true)
    expect(delivered.length).to eq(1)
    expect(delivered.first[:to]).to eq("admin@shimizu-technology.com")
  end
end
