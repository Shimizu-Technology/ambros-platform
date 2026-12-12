require "rails_helper"

# LC-18: the equal opportunity statement and the way to ask for an accommodation are site settings
# (Legal pages screen), shown on the Careers page, every apply page and the printable application.
RSpec.describe "Equal opportunity statement and accommodation contact (LC-18)", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let(:setting) { SiteSetting.current }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  it "starts from the legal-compliance §6.6 wording" do
    statement = LegalPageDefaults::EEO_STATEMENT
    expect(statement).to start_with("Ambros Inc. is an equal opportunity employer.")
    expect(statement).to include("honorably discharged veteran or military status", "only after a conditional job offer",
                                 "We never ask for your social media or personal email passwords.",
                                 "disability, pregnancy or religious practice")
    expect(SiteSetting::DEFAULT_ATTRIBUTES[:eeo_statement]).to eq(statement)
  end

  it "gives the public site the statement and a contact, falling back to the headquarters phone" do
    setting.update!(eeo_statement: LegalPageDefaults::EEO_STATEMENT, accommodation_contact: nil)
    hq = Branch.find_by(slug: SiteSetting::HEADQUARTERS_BRANCH_SLUG)
    get "/api/v1/public/site_settings"
    expect(response).to have_http_status(:ok)
    body = response.parsed_body["site_settings"]
    expect(body["eeo_statement"]).to eq(LegalPageDefaults::EEO_STATEMENT)
    expected = hq&.active? && hq.phone.present? ? "Call Ambros Inc. at #{hq.phone} and ask for Human Resources." : "Ask for Human Resources at Ambros Inc. headquarters."
    expect(body["accommodation_contact"]).to eq(expected)

    setting.update!(accommodation_contact: "Email hr@example.test or call (671) 000-0188.")
    get "/api/v1/public/site_settings"
    expect(response.parsed_body.dig("site_settings", "accommodation_contact")).to eq("Email hr@example.test or call (671) 000-0188.")
  end

  it "lets Legal pages staff edit both, audited by field name" do
    patch "/api/v1/admin/site_settings", as: :json, headers: staff_headers(owner),
          params: { eeo_statement: "Synthetic equal opportunity words.", accommodation_contact: "  Synthetic HR desk  " }
    expect(response).to have_http_status(:ok)
    body = response.parsed_body["site_settings"]
    expect(body).to include("eeo_statement" => "Synthetic equal opportunity words.",
                            "accommodation_contact" => "Synthetic HR desk",
                            "accommodation_contact_line" => "Synthetic HR desk")
    entry = AuditLog.where(action: "site_settings.updated").last
    expect(entry.metadata_json["updated_fields"]).to include("eeo_statement", "accommodation_contact")
  end

  it "refuses an empty statement or one that's too long" do
    patch "/api/v1/admin/site_settings", as: :json, headers: staff_headers(owner), params: { eeo_statement: "  " }
    expect(response).to have_http_status(:unprocessable_content)
    patch "/api/v1/admin/site_settings", as: :json, headers: staff_headers(owner),
          params: { eeo_statement: "x" * (SiteSetting::EEO_STATEMENT_LIMIT + 1) }
    expect(response).to have_http_status(:unprocessable_content)
    patch "/api/v1/admin/site_settings", as: :json, headers: staff_headers(owner),
          params: { accommodation_contact: "x" * (SiteSetting::ACCOMMODATION_CONTACT_LIMIT + 1) }
    expect(response).to have_http_status(:unprocessable_content)
  end

  it "prints both on the application PDF, before the privacy notice" do
    branch = Branch.create!(slug: "lc18-guam", name: "LC18 Guam", territory_code: "GU", timezone: "Pacific/Guam")
    job = JobPosting.create!(branch: branch, title: "Synthetic LC18 Role", employment_type: "full_time", summary: "S.", status: "open")
    setting.update!(eeo_statement: "Synthetic EEO statement for the printout.", accommodation_contact: "Call (671) 000-0188.")

    pdf = CareersApplicationPdfBuilder.build(job_posting: job, privacy_notice: "Synthetic notice.", apply_url: nil)
    drawn = pdf.scan(/\((.*?)\) Tj/).flatten.map { |s| s.gsub("\\(", "(").gsub("\\)", ")") }
    heading = drawn.index("EQUAL OPPORTUNITY EMPLOYER")
    expect(heading).not_to be_nil
    expect(drawn).to include("Synthetic EEO statement for the printout.", "To ask for an accommodation: Call (671) 000-0188.")
    expect(drawn.index("Synthetic notice.")).to be > heading
  end
end
