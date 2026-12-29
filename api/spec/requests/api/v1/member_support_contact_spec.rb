require "rails_helper"

# Current Guam's member support contact: saved on the Legal pages screen, served on both public
# payloads as `member_support`, and named in every "Contact Current Guam" message. The Official
# Rules name the headquarters mailing address instead of a bracketed placeholder.
RSpec.describe "Current Guam member support contact and legal facts", type: :request do
  let!(:owner) do
    user = StaffUser.create!(
      clerk_user_id: "user_member_support_owner",
      email: "member-support-owner@example.test",
      full_name: "Synthetic Support Owner"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end
  let(:headers) { auth_headers(build_staff_jwt(sub: owner.clerk_user_id, fva: [ 1, 1 ])) }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  it "defaults to the main line on both public payloads" do
    get "/api/v1/public/site_settings"
    expect(response.parsed_body.dig("site_settings", "member_support"))
      .to eq("email" => nil, "phone" => "+1 (671) 477-1826", "label" => "Ambros HQ")

    get "/api/v1/public/current_legal_pages"
    expect(response.parsed_body["member_support"]).to eq("email" => nil, "phone" => "+1 (671) 477-1826", "label" => "Ambros HQ")
  end

  it "saves the contact on the Legal pages screen and uses it in member messages" do
    patch "/api/v1/admin/site_settings",
          params: { current_support_email: " Help@Example.TEST ", current_support_phone: "+1 (671) 000-0100",
                    current_support_label: "Rewards help" },
          as: :json, headers: headers
    expect(response).to have_http_status(:ok)
    body = response.parsed_body.fetch("site_settings")
    expect(body).to include("current_support_email" => "help@example.test", "current_support_label" => "Rewards help")
    expect(AuditLog.order(:id).last.metadata_json["updated_fields"])
      .to eq(%w[current_support_email current_support_label current_support_phone])

    get "/api/v1/public/current_legal_pages"
    expect(response.parsed_body["member_support"])
      .to eq("email" => "help@example.test", "phone" => "+1 (671) 000-0100", "label" => "Rewards help")
    expect(ConsumerAuthError.new(:account_suspended).message)
      .to eq("This account is paused. Contact Current Guam at help@example.test or +1 (671) 000-0100.")
    expect(ConsumerAuthError.new(:email_is_sign_in).message).to include("Contact Current Guam at help@example.test")
  end

  it "follows phone-only and email-only settings in unedited Terms and keeps staff edits" do
    setting = SiteSetting.current
    setting.update!(current_support_phone: "671-000-0100")
    expect(setting.member_support).to eq(email: nil, phone: "671-000-0100", label: nil)
    expect(setting.current_terms_markdown).to include("(tel:6710000100)")
    setting.update!(current_support_email: "support@example.test", current_support_phone: nil)
    expect(setting.current_terms_markdown).to include("(mailto:support@example.test)")
    setting.update!(current_terms_markdown: "# Staff terms")
    setting.update!(current_support_email: nil)
    expect(setting.reload.current_terms_markdown).to eq("# Staff terms")
  end

  it "refuses a malformed support email or phone" do
    patch "/api/v1/admin/site_settings", params: { current_support_email: "not-an-email" }, as: :json, headers: headers
    expect(response).to have_http_status(:unprocessable_content)
    patch "/api/v1/admin/site_settings", params: { current_support_phone: "call <script>" }, as: :json, headers: headers
    expect(response).to have_http_status(:unprocessable_content)
    expect(SiteSetting.current.current_support_email).to be_nil
  end

  describe "the allowlists (the values go into Markdown links and mailto:/tel: hrefs)" do
    let(:setting) { SiteSetting.current }

    [
      "help@ambrosguam.com?bcc=attacker@evil.test",
      "help@x.test)[click](https://evil.test",
      "<help@example.test>",
      "help@example.test>",
      "\"help\"@example.test",
      "help@exa\tmple.test",
      "help@example.test\u0000",
      "help&me@example.test",
      "help@[127.0.0.1]"
    ].each do |email|
      it "refuses the email #{email.inspect}" do
        setting.current_support_email = email
        expect(setting).not_to be_valid
        expect(setting.errors[:current_support_email]).to be_present
        expect(MemberSupportContact.current(setting)).to eq(MemberSupportContact::DEFAULT)
      end
    end

    it "accepts an ordinary address" do
      setting.current_support_email = "Rewards.Help+gu@mail.example-isle.test"
      expect(setting).to be_valid
    end

    [ "() - .", "671?000", "(671) 000-0100)[x](https://evil.test", "671\n0000100", "<671>" ].each do |phone|
      it "refuses the phone #{phone.inspect}" do
        setting.current_support_phone = phone
        expect(setting).not_to be_valid
        expect(MemberSupportContact.current(setting)).to eq(MemberSupportContact::DEFAULT)
      end
    end

    it "refuses control characters in the label" do
      setting.current_support_label = "Help\u0007desk"
      expect(setting).not_to be_valid
    end

    it "links the phone as tel: in the Terms paragraph" do
      paragraph = LegalPageDefaults.support_paragraph(email: "help@example.test", phone: "+1 (671) 000-0100")
      expect(paragraph).to eq("Questions about your account, points or a pickup? Email Current Guam at " \
                              "[help@example.test](mailto:help@example.test) or call [+1 (671) 000-0100](tel:+16710000100).")
    end
  end

  it "names the phone in the sign-in notice email too" do
    SiteSetting.current.update!(current_support_email: "help@example.test", current_support_phone: "(671) 000-0100")
    expect(MemberSupportContact.reach).to eq("help@example.test or (671) 000-0100")
    expect(MemberSupportContact.fill("x %{contact} y")).to eq("x Contact Current Guam at help@example.test or (671) 000-0100 y")
  end

  describe "starting legal wording" do
    before { SiteSetting.delete_all }

    it "names the headquarters mailing address and the support contact, never a bracket" do
      Branch.find_or_initialize_by(slug: "guam-hq").tap do |branch|
        branch.assign_attributes(name: "Synthetic Guam HQ", territory_code: "GU", timezone: "Pacific/Guam",
                                 sort_order: 0, address: "1 Synthetic Way\nTamuning, GU 96913")
        branch.save!
      end
      setting = SiteSetting.ensure_defaults!
      expect(setting.current_official_rules_markdown)
        .to include("Mail it in a sealed envelope to Ambros Inc., 1 Synthetic Way, Tamuning, GU 96913, postmarked")
      expect(setting.current_terms_markdown)
        .to include("# Contact us", "[+1 (671) 477-1826](tel:+16714771826)")
      [ setting.current_official_rules_markdown, setting.current_terms_markdown, setting.current_privacy_markdown,
        setting.privacy_markdown ].each do |text|
        expect(text).not_to include("[Mailing address", "cg_age", "ambros_age")
        expect(text).not_to match(/multi-factor|\bMFA\b|two-step/i)
      end
      expect(PromotionComplianceTemplate.as_json[:mailing_address_placeholder])
        .to eq("Ambros Inc., 1 Synthetic Way, Tamuning, GU 96913")
    end

    it "points to the website when the headquarters has no usable address" do
      Branch.where(slug: "guam-hq").update_all(address: "Sample address")
      setting = SiteSetting.ensure_defaults!
      expect(setting.current_official_rules_markdown).to include(HeadquartersMailingAddress::FALLBACK)
      expect(setting.current_official_rules_markdown).not_to include("[")
      expect(PromotionComplianceTemplate.as_json[:mailing_address_placeholder]).to eq(HeadquartersMailingAddress::FALLBACK)
    end
  end
end
