require "rails_helper"

# Slice N3: confirming a member's email (EmailConfirmation). The link is the only way
# email_verified_at is set, and MarketingEligibility needs it before any marketing email.
RSpec.describe "Rewards email confirmation", type: :request do
  let(:phone) { demo_phone(61) }
  let(:email_version) { ConsentWording.version("email") }

  before do
    stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => phone, "PLATFORM_MODE" => nil,
             "EMAIL_DELIVERY_MODE" => nil, "RESEND_API_KEY" => "re_spec_key")
    capture_sandbox_otps!
  end

  def token_for_me
    sign_up_and_verify!(phone: phone).dig("session", "access_token")
  end

  def patch_me(token, payload)
    patch "/api/v1/rewards/me", params: payload.to_json, headers: json_headers(bearer(token))
  end

  def account = ConsumerAccount.sole

  # Sends the queued confirm emails and returns the link path from the newest one.
  def emailed_link_path(sent)
    run_member_email_jobs!("email_confirmation")
    url = sent.last.fetch(:text)[%r{https?://\S+/api/v1/public/email_confirmation/\S+}]
    URI.parse(url).path
  end

  it "emails a link when the member adds an email; the link page changes nothing, the button confirms" do
    sent = capture_member_emails!
    token = token_for_me
    patch_me(token, { email: "member@example.test" })
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("consumer", "email_verified")).to be(false)

    path = emailed_link_path(sent)
    # The test site sends it to the test inbox, without the member's address; live, it goes to them.
    expect(sent.sole[:subject]).to eq("[Test site] #{EmailConfirmation::SUBJECT}")
    expect(sent.sole[:text]).to include("The link works for 48 hours", "would go to the member's own email")
    expect(sent.sole[:text]).not_to include("member@example.test")
    expect(StaffAlertEmail.route_for("email_confirmation", account).addresses).to eq([ "member@example.test" ])

    get path
    expect(response).to have_http_status(:ok)
    expect(response.body).to include("Confirm your email?", ">Confirm</button>")
    expect(account.email_verified_at).to be_nil

    post path
    expect(response).to have_http_status(:ok)
    expect(response.body).to include("Your email is confirmed")
    expect(account.email_verified_at).to be_present

    post path
    expect(response).to have_http_status(:ok)
    get "/api/v1/rewards/me", headers: json_headers(bearer(token))
    expect(response.parsed_body.dig("consumer", "email_verified")).to be(true)
  end

  it "emails a link when the member turns emails on, and an email given at signup gets one too" do
    sent = capture_member_emails!
    sign_up_and_verify!(phone: phone, email: "joined@example.test", email_marketing_opt_in: true)
    run_member_email_jobs!("email_confirmation")
    expect(sent.size).to eq(1)
    expect(NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: account.id).sole.status).to eq("delivered")
    expect(MarketingEligibility.check(account, "email").reason).to eq(:email_unverified)

    post emailed_link_path(sent)
    expect(MarketingEligibility.allowed?(account.reload, "email")).to be(true)
  end

  it "clears the confirmation when the email changes, and the old link can't confirm the new address" do
    sent = capture_member_emails!
    token = token_for_me
    patch_me(token, { email: "first@example.test" })
    old_path = emailed_link_path(sent)
    post old_path
    expect(account.email_verified_at).to be_present

    travel 2.minutes
    patch_me(token, { email: "second@example.test" })
    expect(account.email_verified_at).to be_nil

    post old_path
    expect(response).to have_http_status(:gone)
    expect(response.body).to include("This link is for an old email")
    expect(account.email_verified_at).to be_nil

    post emailed_link_path(sent)
    expect(account.reload).to have_attributes(email: "second@example.test")
    expect(account.email_verified_at).to be_present
  end

  it "refuses a forged or edited token" do
    sent = capture_member_emails!
    patch_me(token_for_me, { email: "member@example.test" })
    path = emailed_link_path(sent)
    real = path.split("/").last

    forged = EmailConfirmation.verifier.generate({ "a" => account.id, "h" => "0" * 64, "x" => 1.day.from_now.to_i },
                                                 purpose: "other")
    other_key = ActiveSupport::MessageVerifier.new("x" * 32, digest: "SHA256", serializer: JSON, url_safe: true)
                                              .generate({ "a" => account.id, "h" => ConsentEvent.contact_hmac("email", "member@example.test"),
                                                          "x" => 1.day.from_now.to_i }, purpose: EmailConfirmation::PURPOSE)
    [ forged, other_key, real.reverse, "#{real}x", "nonsense" ].each do |bad|
      post "/api/v1/public/email_confirmation/#{bad}"
      expect(response).to have_http_status(:not_found)
      expect(response.body).to include("This link doesn’t work")
    end
    expect(account.email_verified_at).to be_nil
  end

  it "refuses a link after 48 hours" do
    sent = capture_member_emails!
    patch_me(token_for_me, { email: "member@example.test" })
    path = emailed_link_path(sent)

    travel EmailConfirmation::TOKEN_TTL + 1.second
    get path
    expect(response).to have_http_status(:gone)
    post path
    expect(response).to have_http_status(:gone)
    expect(response.body).to include("This link has expired")
    expect(account.email_verified_at).to be_nil
  end

  it "limits Send the link again" do
    capture_member_emails!
    token = token_for_me
    patch_me(token, { email: "member@example.test" })
    expect(NotificationDelivery.where(alert_kind: "email_confirmation").count).to eq(1)

    post "/api/v1/rewards/me/email_confirmation", headers: json_headers(bearer(token))
    expect(response).to have_http_status(:too_many_requests)
    expect(response.parsed_body).to include("code" => "confirmation_rate_limited")
    expect(response.parsed_body["retry_after_seconds"]).to be_between(1, 60)

    (EmailConfirmation::DAILY_LIMIT - 1).times do
      travel EmailConfirmation::RESEND_GAP + 1.second
      post "/api/v1/rewards/me/email_confirmation", headers: json_headers(bearer(token))
      expect(response).to have_http_status(:accepted)
    end
    travel EmailConfirmation::RESEND_GAP + 1.second
    post "/api/v1/rewards/me/email_confirmation", headers: json_headers(bearer(token))
    expect(response).to have_http_status(:too_many_requests)
    expect(NotificationDelivery.where(alert_kind: "email_confirmation").count).to eq(EmailConfirmation::DAILY_LIMIT)
  end

  it "skips a queued link once the address is confirmed or removed" do
    sent = capture_member_emails!
    token = token_for_me
    patch_me(token, { email: "member@example.test" })
    patch_me(token, { email: "" })
    run_member_email_jobs!("email_confirmation")
    expect(sent).to be_empty
    expect(NotificationDelivery.where(alert_kind: "email_confirmation").sole)
      .to have_attributes(status: "skipped", error_code: "no_member_email")
  end
end
