require "rails_helper"

RSpec.describe "Rewards availability", type: :request do
  include ActiveJob::TestHelper

  def expect_closed
    expect(response).to have_http_status(:service_unavailable)
    expect(response.parsed_body).to include("code" => "rewards_closed")
  end

  it "stops signup before writing or queuing delivery" do
    stub_env("CURRENT_REWARDS_API_ENABLED" => "false", "OTP_DELIVERY_MODE" => "sandbox",
             "SANDBOX_OTP_ALLOWLIST" => demo_phone(1))
    capture_sandbox_otps!
    payload = signup_payload(birth_date: "1990-01-01", phone: demo_phone(1), email: "member@example.com")
    expect {
      post "/api/v1/rewards/signup", params: payload.to_json, headers: json_headers
      expect_closed
    }.not_to change {
      [ ConsumerAccount.count, ConsentEvent.count, ConsumerOtpChallenge.count, ConsumerSession.count,
        enqueued_jobs.size, sandbox_outbox.size ]
    }
  end

  it "allows signup and queues a code when explicitly open" do
    stub_env("CURRENT_REWARDS_API_ENABLED" => "true", "OTP_DELIVERY_MODE" => "sandbox",
             "SANDBOX_OTP_ALLOWLIST" => demo_phone(1))
    capture_sandbox_otps!
    payload = signup_payload(birth_date: "1990-01-01", phone: demo_phone(1))
    expect {
      post "/api/v1/rewards/signup", params: payload.to_json, headers: json_headers
    }.to change(ConsumerAccount, :count).by(1).and change(ConsumerOtpChallenge, :count).by(1)
    expect(response).to have_http_status(:accepted)
  end

  it "closes every member action before authentication, including printed claims" do
    stub_env("CURRENT_REWARDS_API_ENABLED" => "false")
    {
      get: %w[me history redemptions visit_days notify_interests],
      post: %w[otp otp/verify token/refresh me/email_confirmation notify_interests claims redemptions
               redemptions/abc/cancel redemptions/abc/reschedule wins/1/pickup],
      patch: %w[me],
      delete: %w[session me notify_interests/promotion/1]
    }.each do |verb, paths|
      paths.each do |path|
        public_send(verb, "/api/v1/rewards/#{path}", headers: json_headers)
        expect_closed
      end
    end
    post "/api/v1/rewards/claims", params: { source: "legacy", code: "SYN-aBc123456789" }, as: :json
    expect_closed
  end

  it "returns a private HTML page for confirmation links and submissions while closed" do
    stub_env("CURRENT_REWARDS_API_ENABLED" => "false")
    %i[get post].each do |verb|
      public_send(verb, "/api/v1/public/email_confirmation/example")
      expect(response).to have_http_status(:service_unavailable)
      expect(response.media_type).to eq("text/html")
      expect(response.body).to include(ERB::Util.html_escape("Rewards isn't open yet"))
      expect(response.body).not_to include("<form")
      expect(response.headers["Cache-Control"]).to include("no-store")
      expect(response.headers["Referrer-Policy"]).to eq("no-referrer")
      expect(response.headers["X-Robots-Tag"]).to include("noindex")
      expect(response.headers["Content-Security-Policy"]).to include("frame-ancestors 'none'")
    end
  end

  it "keeps public browsing and inbound STOP available while closed" do
    token = SecureRandom.hex(24)
    stub_env("CURRENT_REWARDS_API_ENABLED" => "false", "CLICKSEND_INBOUND_TOKEN" => token,
             "SMS_KEYWORD_REPLIES_ENABLED" => "0", "SMS_PROVIDER" => "test")
    %w[rewards_catalog current_legal_pages].each do |resource|
      get "/api/v1/public/#{resource}"
      expect(response).to have_http_status(:ok)
    end
    post "/api/v1/webhooks/clicksend/inbound?token=#{token}",
         params: { from: demo_phone(61), body: "STOP", message_id: "stop-closed", timestamp: Time.current.to_i.to_s }
    expect(response).to have_http_status(:ok)
    expect(SmsOptOut.count).to eq(1)
  end

  it "defaults open on preview running production Rails" do
    stub_env("PLATFORM_MODE" => "preview", "CURRENT_REWARDS_API_ENABLED" => nil)
    allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
    get "/api/v1/rewards/me"
    expect(response).to have_http_status(:unauthorized)
    expect(response.parsed_body["code"]).to eq("missing_consumer_token")
  end

  it "leaves staff reporting, opt-outs and the lookup-free redirect available" do
    stub_env("CURRENT_REWARDS_API_ENABLED" => "false", "CURRENT_GUAM_APP_URL" => "https://current.example.com")
    configure_test_clerk_jwks!
    get "/api/v1/admin/rewards_report", headers: staff_headers(staff_with_roles!("owner"), mfa: true)
    expect(response).to have_http_status(:ok)
    get "/s/example"
    expect(response).to have_http_status(:see_other)
    post "/api/v1/public/unsubscribe/example"
    expect(response).to have_http_status(:not_found)
  end

  it "defaults closed with just the production Rails environment" do
    stub_env("PLATFORM_MODE" => nil, "CURRENT_REWARDS_API_ENABLED" => nil)
    allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
    get "/api/v1/rewards/me"
    expect_closed
  end

  it "requires exact true in production and exact false to close preview" do
    { "production" => [ nil, "TRUE", "1", "true ", "false" ], "preview" => [ "false" ] }.each do |mode, values|
      values.each do |value|
        stub_env("PLATFORM_MODE" => mode, "CURRENT_REWARDS_API_ENABLED" => value)
        get "/api/v1/rewards/me"
        expect_closed
      end
    end
  end

  it "reaches member authentication when enabled or open by default" do
    { "production" => [ "true" ], "preview" => [ nil, "FALSE", "0" ], "development" => [ nil ], "test" => [ nil ] }.each do |mode, values|
      values.each do |value|
        stub_env("PLATFORM_MODE" => mode, "CURRENT_REWARDS_API_ENABLED" => value)
        get "/api/v1/rewards/me"
        expect(response).to have_http_status(:unauthorized)
        expect(response.parsed_body["code"]).to eq("missing_consumer_token")
      end
    end
  end
end
