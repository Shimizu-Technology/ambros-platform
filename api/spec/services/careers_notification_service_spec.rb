require "rails_helper"

# The new application alert's words and link (slice N1a). Routing, the personal-address rule and
# sending are in spec/services/staff_alert_email_spec.rb.
RSpec.describe CareersNotificationService do
  let!(:branch) do
    Branch.create!(slug: "guam-notify-spec", name: "Guam Notify Spec", territory_code: "GU",
                   timezone: "Pacific/Guam", contact_email: "hr-desk@example.test", active: true)
  end
  let!(:posting) do
    JobPosting.create!(branch: branch, slug: "notify-spec-role", title: "Synthetic Warehouse Driver",
                       employment_type: "full_time", summary: "Synthetic notification test role.", status: "open")
  end
  let!(:application) do
    JobApplication.create!(
      job_posting: posting, branch: branch,
      applicant_full_name: "Alex Rivera Synthetic", applicant_email: "alex-private@example.test",
      applicant_phone: "+1 (671) 000-0277", applicant_address: "123 Marine Corps Dr, Tamuning, GU",
      answers_json: [ { "key" => "secret_note", "label" => "Experience", "field_type" => "textarea",
                        "required" => false, "answer" => "Confidential applicant answer text" } ],
      consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now
    )
  end

  it "names the job, island and reference in plain words, links to the application, and carries no applicant details" do
    content = described_class.content(application, env: { "ADMIN_APP_URL" => "https://admin.example.test" })
    text = content[:lines].join("\n")

    expect(content[:subject]).to eq("New job application for Synthetic Warehouse Driver, Guam Notify Spec (#{application.public_reference})")
    expect(text).to include("Job: Synthetic Warehouse Driver", "Island: Guam Notify Spec", "Reference: #{application.public_reference}")
    expect(text).to include("https://admin.example.test/?section=applications&tab=applications&ref=#{application.public_reference}")
    expect(text).not_to match(/MFA|encrypted/i)

    combined = "#{content[:subject]}\n#{text}"
    [ "Alex Rivera Synthetic", "alex-private@example.test", "000-0277", "123 Marine Corps Dr", "Confidential applicant answer text" ]
      .each { |pii| expect(combined).not_to include(pii) }
  end
end
