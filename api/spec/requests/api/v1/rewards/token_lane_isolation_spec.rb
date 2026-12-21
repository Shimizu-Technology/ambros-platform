require "rails_helper"

# Staff (Clerk, Lane 1) and consumer (Rewards OTP, Lane 2) tokens are refused on each other's routes.
RSpec.describe "Staff and consumer token lane isolation", type: :request do
  let!(:super_admin) do
    user = StaffUser.create!(clerk_user_id: "user_lane_super_admin", email: "lane-admin@example.test",
                             full_name: "Synthetic Lane Admin")
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end
  let!(:rewards_ops) do
    store = PickupStore.find_or_create_by!(slug: "lane-test-store") do |s|
      s.name = "Lane Test Pickup Point"
      s.village = "Tamuning"
    end
    user = StaffUser.create!(clerk_user_id: "user_lane_rewards_ops", email: "lane-ops@example.test",
                             full_name: "Synthetic Lane Clerk")
    LegacyStaffRoles.assign!(user, "rewards_ops", pickup_store: store)
    user
  end

  let(:staff_token) { build_staff_jwt(sub: super_admin.clerk_user_id, mfa: true) }
  let(:rewards_ops_token) { build_staff_jwt(sub: rewards_ops.clerk_user_id, mfa: true) }
  let(:consumer_session) { sign_up_and_verify!(phone: demo_phone(1))["session"] }

  before do
    configure_test_clerk_jwks!
    stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => demo_phone(1), "PLATFORM_MODE" => nil)
    capture_sandbox_otps!
  end

  it "accepts each lane's own token on its own routes (control)" do
    get "/api/v1/admin/me", headers: bearer(staff_token)
    expect(response).to have_http_status(:ok)

    get "/api/v1/rewards/me", headers: bearer(consumer_session["access_token"])
    expect(response).to have_http_status(:ok)
  end

  it "refuses signed member tokens with invalid issuer, audience or timestamps" do
    claims = JWT.decode(consumer_session["access_token"], nil, false).first
    key = ConsumerTokens.send(:signing_key)
    invalid_claims = {
      "iss" => "other-issuer", "aud" => "other-audience", "exp" => 1.minute.ago.to_i,
      "nbf" => 1.minute.from_now.to_i, "iat" => 1.minute.from_now.to_i
    }

    invalid_claims.each do |claim, value|
      token = JWT.encode(claims.merge(claim => value), key, ConsumerTokens::ALGORITHM)
      get "/api/v1/rewards/me", headers: bearer(token)
      expect(response).to have_http_status(:unauthorized), "expected 401 for invalid #{claim}"
      expect(response.parsed_body["code"]).to eq("invalid_consumer_token")
    end
  end

  describe "staff JWTs on /rewards/*" do
    it "refuses a valid super_admin and a valid rewards_ops Clerk token with 401" do
      [ staff_token, rewards_ops_token ].each do |token|
        get "/api/v1/rewards/me", headers: bearer(token)
        expect(response).to have_http_status(:unauthorized)
        expect(response.parsed_body["code"]).to eq("invalid_consumer_token")

        delete "/api/v1/rewards/me", headers: bearer(token)
        expect(response).to have_http_status(:unauthorized)
      end
    end

    it "refuses a Clerk token that claims the consumer lane and copies the consumer claims" do
      consumer_reference = ConsumerAccount.find_by!(public_reference: JWT.decode(consumer_session["access_token"], nil, false).first["sub"]).public_reference
      forged = build_staff_jwt(
        sub: consumer_reference, lane: "consumer", iss: ConsumerTokens::ISSUER,
        extra: { "aud" => ConsumerTokens::AUDIENCE, "typ" => "access", "sid" => ConsumerSession.sole.public_id }
      )

      get "/api/v1/rewards/me", headers: bearer(forged)
      expect(response).to have_http_status(:unauthorized)
    end

    it "refuses an HS256 token with the right claims but the wrong key, an unsigned token and a refresh token" do
      claims = JWT.decode(consumer_session["access_token"], nil, false).first
      wrong_key = JWT.encode(claims, SecureRandom.hex(32), "HS256")
      unsigned = JWT.encode(claims, nil, "none")

      [ wrong_key, unsigned, consumer_session["refresh_token"], "" ].each do |token|
        get "/api/v1/rewards/me", headers: bearer(token)
        expect(response).to have_http_status(:unauthorized)
      end

      get "/api/v1/rewards/me"
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("missing_consumer_token")
    end
  end

  describe "consumer tokens on /admin/*" do
    it "refuses a live consumer access token with 401 on every admin route tried" do
      token = consumer_session["access_token"]

      %w[/api/v1/admin/me /api/v1/admin/staff_users /api/v1/admin/brands /api/v1/admin/audit_logs
         /api/v1/admin/job_applications].each do |path|
        get path, headers: bearer(token)
        expect(response).to have_http_status(:unauthorized), "expected 401 on #{path}, got #{response.status}"
        expect(response.parsed_body["code"]).to eq("invalid_staff_token")
      end
    end

    it "refuses a consumer refresh token on /admin/*" do
      get "/api/v1/admin/me", headers: bearer(consumer_session["refresh_token"])
      expect(response).to have_http_status(:unauthorized)
    end
  end
end
