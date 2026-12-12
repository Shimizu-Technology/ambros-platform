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

    forged = EmailConfirmation.encryptor.encrypt_and_sign(
      { "a" => account.id, "h" => "0" * 64, "x" => 1.day.from_now.to_i }, purpose: "other"
    )
    other_key = ActiveSupport::MessageEncryptor.new("x" * 32, cipher: "aes-256-gcm", serializer: JSON, url_safe: true)
                                               .encrypt_and_sign({ "a" => account.id, "h" => ConsentEvent.contact_hmac("email", "member@example.test"),
                                                                   "x" => 1.day.from_now.to_i }, purpose: EmailConfirmation::PURPOSE)
    # Opaque: nothing about the account can be read from the link. Checked structurally (no JSON
    # payload or address in plain form, unreadable without the key): random ciphertext bytes can
    # hold the id's digits by chance. The parts are split the way MessageEncryptor splits them, by
    # their fixed lengths from the end: url-safe base64 can itself hold "--".
    data, iv, auth_tag = EmailConfirmation.encryptor.send(:extract_parts, real)
    expect([ iv.bytesize, auth_tag.bytesize ]).to eq([ 12, 16 ])
    expect(data.b).not_to match(/"a"\s*:\s*#{account.id}\b/n)
    expect(data.b).not_to include("member@example.test".b)
    wrong_key = ActiveSupport::MessageEncryptor.new("y" * 32, cipher: "aes-256-gcm", serializer: JSON, url_safe: true)
    expect { wrong_key.decrypt_and_verify(real, purpose: EmailConfirmation::PURPOSE) }
      .to raise_error(ActiveSupport::MessageEncryptor::InvalidMessage)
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

  it "sends a link for a corrected address within the minute, and says whether one was sent" do
    capture_member_emails!
    token = token_for_me
    patch_me(token, { email: "typo@example.test" })
    expect(response.parsed_body["email_confirmation_queued"]).to be(true)
    patch_me(token, { email: "member@example.test" })
    expect(response.parsed_body["email_confirmation_queued"]).to be(true)
    expect(NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: account.id).count).to eq(2)

    # Nothing about the address changed: no link, and the answer says so.
    patch_me(token, { sms_marketing_opt_in: false })
    expect(response.parsed_body["email_confirmation_queued"]).to be(false)

    # The daily limit still holds for new addresses.
    (EmailConfirmation::DAILY_LIMIT - 2).times { |n| patch_me(token, { email: "fix-#{n}@example.test" }) }
    patch_me(token, { email: "one-more@example.test" })
    expect(response.parsed_body["email_confirmation_queued"]).to be(false)
    expect(NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: account.id).count)
      .to eq(EmailConfirmation::DAILY_LIMIT)
  end

  it "refuses a link that expires while the member's lock is being waited for" do
    sent = capture_member_emails!
    patch_me(token_for_me, { email: "member@example.test" })
    path = emailed_link_path(sent)
    late = Time.current + EmailConfirmation::TOKEN_TTL + 1.second
    # The lock is held only at `late` (another change kept it busy until then).
    allow(ConsumerAuthLock).to receive(:for_account).and_wrap_original do |original, acct, **, &block|
      original.call(acct, now: late, &block)
    end
    # The check before the lock still sees a live link; the one under it doesn't.
    expect(EmailConfirmation.resolve(path.split("/").last).first).to eq(:ok)
    status = EmailConfirmation.confirm!(path.split("/").last)
    expect(status).to eq(:expired)
    expect(account.reload.email_verified_at).to be_nil
  end

  it "says when a link couldn't be lined up, and doesn't count it against the limits" do
    capture_member_emails!
    token = token_for_me
    allow(StaffAlertJob).to receive(:perform_later).and_raise(StandardError, "queue down")
    patch_me(token, { email: "member@example.test" })
    expect(response.parsed_body["email_confirmation_queued"]).to be(false)

    post "/api/v1/rewards/me/email_confirmation", headers: json_headers(bearer(token))
    expect(response).to have_http_status(:service_unavailable)
    expect(response.parsed_body["code"]).to eq("confirmation_not_sent")

    allow(NotificationDelivery).to receive(:queue_for!).and_return(nil)
    post "/api/v1/rewards/me/email_confirmation", headers: json_headers(bearer(token))
    expect(response).to have_http_status(:service_unavailable)

    allow(NotificationDelivery).to receive(:queue_for!).and_call_original
    allow(StaffAlertJob).to receive(:perform_later).and_call_original
    post "/api/v1/rewards/me/email_confirmation", headers: json_headers(bearer(token))
    expect(response).to have_http_status(:accepted)
  end

  it "refuses to confirm for a paused or closed account" do
    sent = capture_member_emails!
    patch_me(token_for_me, { email: "member@example.test" })
    path = emailed_link_path(sent)

    account.update!(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec pause")
    post path
    expect(response).to have_http_status(:forbidden)
    expect(account.reload.email_verified_at).to be_nil

    account.update!(status: "active", suspended_at: nil, suspended_reason: nil)
    ConsumerAccountClosure.call(account: account)
    post path
    expect(response).not_to have_http_status(:ok)
    expect(account.reload.email_verified_at).to be_nil
  end

  describe "rate limits" do
    around do |example|
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      example.run
    ensure
      Rack::Attack.cache.store = original_store
    end

    it "limits bad confirm tokens per connection, trailing slash included, and lets a genuine one through" do
      sent = capture_member_emails!
      patch_me(token_for_me, { email: "member@example.test" })
      path = emailed_link_path(sent)
      stub_const("Rack::Attack::EMAIL_CONFIRMATION_INVALID_LIMIT", 2)
      headers = { "REMOTE_ADDR" => "198.51.100.40" }
      2.times do
        post "/api/v1/public/email_confirmation/forged-token/", headers: headers
        expect(response).to have_http_status(:not_found)
      end
      post "/api/v1/public/email_confirmation/forged-token", headers: headers
      expect(response).to have_http_status(:too_many_requests)
      post path, headers: headers
      expect(response).to have_http_status(:ok)
    end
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
