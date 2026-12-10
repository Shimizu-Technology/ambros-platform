require "rails_helper"

# Admin UX slice 1b: the legal pages are formatted text. Raw HTML pasted around the editor is
# refused with a plain sentence, the seeded text saves back unchanged, and the "ask visitors to
# confirm their age again" date comes from the audit log.
RSpec.describe "Admin legal pages rich text", type: :request do
  let!(:owner) do
    user = StaffUser.create!(
      clerk_user_id: "user_legal_rich_text_owner",
      email: "legal-rich-text-owner@example.test",
      full_name: "Synthetic Legal Owner"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end
  let(:headers) { auth_headers(build_staff_jwt(sub: owner.clerk_user_id, fva: [ 1, 1 ])) }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  {
    "terms_markdown" => "Terms of use",
    "privacy_markdown" => "Privacy policy",
    "applicant_privacy_notice" => "Applicant privacy notice"
  }.each do |field, label|
    it "refuses raw HTML in #{field} with 422 and a plain sentence, and saves nothing" do
      before = SiteSetting.current.public_send(field)

      expect do
        patch "/api/v1/admin/site_settings",
              params: { field => "# Heading\n\nHello <span style=\"color:red\">there</span>" },
              as: :json,
              headers: headers
      end.not_to change(AuditLog, :count)

      expect(response).to have_http_status(:unprocessable_content)
      body = response.parsed_body
      expect(body["code"]).to eq("validation_failed")
      expect(body["message"]).to eq(
        "#{label} has formatting pasted as code (text between < and >). Use the formatting buttons instead."
      )
      expect(body["message"]).not_to match(/markdown|html|_/i)
      expect(SiteSetting.current.reload.public_send(field)).to eq(before)
    end
  end

  it "refuses scripts, comments and self-closing tags" do
    [ "<script>alert(1)</script>", "Hidden <!-- note -->", "Line<br/>break", "<img src=x onerror=alert(1)>" ].each do |value|
      patch "/api/v1/admin/site_settings", params: { terms_markdown: value }, as: :json, headers: headers
      expect(response).to have_http_status(:unprocessable_content), value
    end
  end

  it "refuses the HTML5 slash forms, doctypes and processing instructions (no whitespace needed)" do
    [
      "<svg/onload=alert(1)>",
      "<img/src=x onerror=alert(1)>",
      "<input/onfocus=alert(1)/autofocus>",
      "<a/href=\"javascript:alert(1)\">x",
      "<!DOCTYPE html>",
      "<?xml version=\"1.0\"?>",
      "<img alt=\"<\" src=x onerror=alert(1)>",
      "<svg title=\"<\" onload=alert(1)>",
      "<iframe src=\"javascript:alert(1)\" title=\"<\">",
      "<img/alt=\"<\"/onerror=alert(1)>"
    ].each do |value|
      patch "/api/v1/admin/site_settings", params: { terms_markdown: "Text #{value} more" }, as: :json, headers: headers
      expect(response).to have_http_status(:unprocessable_content), value
    end
  end

  it "still accepts autolinks with paths, email autolinks and comparisons" do
    markdown = "See <https://ambros.com/a/b> or <hr@example.com>. 1 < 2 and 3 > 2."
    patch "/api/v1/admin/site_settings", params: { terms_markdown: markdown }, as: :json, headers: headers

    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("site_settings", "terms_markdown")).to eq(markdown)
  end

  it "accepts the toolbar's formatting, autolinks and escaped angle brackets" do
    markdown = "# Terms\n\n## Section\n\n**Bold** and *italic* with [a link](https://ambros.com) " \
               "and <https://ambros.com/careers>.\n\n- one\n- two\n\n1. first\n\nAges 1 &lt; 2 & Co."
    patch "/api/v1/admin/site_settings", params: { terms_markdown: markdown }, as: :json, headers: headers

    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("site_settings", "terms_markdown")).to eq(markdown)
  end

  it "saves the seeded legal text back unchanged" do
    seeded = SiteSetting::DEFAULT_ATTRIBUTES.slice(:terms_markdown, :privacy_markdown, :applicant_privacy_notice)
    patch "/api/v1/admin/site_settings", params: seeded, as: :json, headers: headers

    expect(response).to have_http_status(:ok)
    seeded.each { |field, value| expect(response.parsed_body.dig("site_settings", field.to_s)).to eq(value) }
  end

  it "never blocks an unrelated save because older text already holds a tag" do
    SiteSetting.current.update_columns(privacy_markdown: "Legacy <b>text</b> saved before the rule")

    patch "/api/v1/admin/site_settings",
          params: { responsible_drinking_notice: "21+ · Enjoy responsibly" },
          as: :json,
          headers: headers

    expect(response).to have_http_status(:ok)
  end

  it "reports when visitors were last asked to confirm their age again" do
    get "/api/v1/admin/site_settings", headers: headers
    expect(response.parsed_body.dig("site_settings", "age_gate_last_asked_at")).to be_nil

    patch "/api/v1/admin/site_settings",
          params: { responsible_drinking_notice: "21+ · Not an age-check change" },
          as: :json,
          headers: headers
    expect(response.parsed_body.dig("site_settings", "age_gate_last_asked_at")).to be_nil

    version = SiteSetting.current.age_gate_copy_version
    patch "/api/v1/admin/site_settings", params: { age_gate_copy_version: version + 1 }, as: :json, headers: headers

    expect(response).to have_http_status(:ok)
    body = response.parsed_body["site_settings"]
    expect(body["age_gate_copy_version"]).to eq(version + 1)
    expect(Time.iso8601(body["age_gate_last_asked_at"])).to be_within(1.minute).of(Time.current)
  end
end
