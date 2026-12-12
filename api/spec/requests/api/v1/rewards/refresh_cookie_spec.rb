require "rails_helper"

# B-10: the member stays signed in across closed tabs through an httpOnly refresh cookie on the
# API host. Set, rotate, reuse, revoke, expiry, and requests from any other origin refused.
RSpec.describe "Rewards refresh cookie", type: :request do
  let(:phone) { demo_phone(1) }
  let(:app_origin) { RewardsAppOrigin.origin }

  before do
    stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => demo_phone(1), "PLATFORM_MODE" => nil)
    capture_sandbox_otps!
  end

  def set_cookie_lines
    Array(response.headers["Set-Cookie"]).flat_map { |value| value.to_s.split("\n") }
  end

  def refresh_set_cookie
    set_cookie_lines.find { |line| line.start_with?("#{RewardsRefreshCookie::PLAIN_NAME}=") }
  end

  def cleared?
    line = refresh_set_cookie
    line.present? && (line.start_with?("#{RewardsRefreshCookie::PLAIN_NAME}=;") || line.match?(/max-age=0/i))
  end

  def verify_from(origin)
    post "/api/v1/rewards/signup", params: signup_payload(birth_date: "1990-06-15", phone: phone).to_json,
                                   headers: json_headers
    code = response.parsed_body.fetch("sandbox_otp")
    headers = json_headers
    origin.nil? ? headers.delete("Origin") : headers["Origin"] = origin
    post "/api/v1/rewards/otp/verify", params: { phone: phone, code: code }.to_json, headers: headers
    expect(response).to have_http_status(:ok)
  end

  describe "sign-in" do
    it "sets the refresh token only as an httpOnly, SameSite=Lax cookie for 30 days, never in the body" do
      freeze_time do
        verify_from(app_origin)

        line = refresh_set_cookie
        expect(line).to match(/\A#{RewardsRefreshCookie::PLAIN_NAME}=cgr_/)
        expect(line).to match(/; path=\//i).and match(/; httponly/i).and match(/; samesite=lax/i)
        expect(line).not_to match(/domain=/i)
        expect(Time.httpdate(line[/expires=([^;]+)/i, 1])).to eq(30.days.from_now.change(usec: 0))
        expect(response.parsed_body["session"]).not_to have_key("refresh_token")
        expect(response.body).not_to include(refresh_cookie)
        expect(response.parsed_body.dig("session", "refresh_token_expires_at")).to eq(30.days.from_now.utc.iso8601)
      end
    end

    it "over https uses the __Host- name with Secure" do
      https!
      verify_from(app_origin)

      line = set_cookie_lines.find { |l| l.start_with?("#{RewardsRefreshCookie::SECURE_NAME}=") }
      expect(line).to match(/; secure/i).and match(/; path=\//i).and match(/; httponly/i)
      expect(line).not_to match(/domain=/i)
    end

    it "sets no cookie for a sign-in from any other origin, or none" do
      verify_from("https://evil.example.test")
      expect(refresh_set_cookie).to be_nil
      expect(response.parsed_body.dig("session", "access_token")).to be_present

      ConsumerAccount.delete_all
      verify_from(nil)
      expect(refresh_set_cookie).to be_nil
    end
  end

  describe "refresh" do
    it "rotates the cookie and returns a new access token" do
      verify_from(app_origin)
      first = refresh_cookie

      refresh_with(first)
      expect(response).to have_http_status(:ok)
      expect(refresh_cookie).to start_with("cgr_")
      expect(refresh_cookie).not_to eq(first)
      expect(response.parsed_body["session"]).to include("access_token")
      expect(response.parsed_body["session"]).not_to have_key("refresh_token")
      expect(ConsumerRefreshToken.current.sole.generation).to eq(2)
    end

    it "ignores a refresh token sent in the body" do
      verify_from(app_origin)
      token = refresh_cookie
      cookies.delete(RewardsRefreshCookie::PLAIN_NAME)

      post "/api/v1/rewards/token/refresh", params: { refresh_token: token }.to_json, headers: json_headers
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerRefreshToken.current.sole.generation).to eq(1)
    end

    it "gives a second tab a retryable 409 within the grace, then works with the new cookie" do
      verify_from(app_origin)
      first = refresh_cookie
      refresh_with(first)
      second = refresh_cookie

      refresh_with(first)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("refresh_in_progress")
      expect(refresh_set_cookie).to be_nil
      expect(ConsumerSession.sole).not_to be_revoked

      refresh_with(second)
      expect(response).to have_http_status(:ok)
    end

    it "revokes the family when an older generation comes back, even within the grace (only the previous one is a second tab)" do
      verify_from(app_origin)
      t1 = refresh_cookie
      refresh_with(t1)
      refresh_with(refresh_cookie) # T3 is now current; T1 is two generations back
      t3 = refresh_cookie

      refresh_with(t1)
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerSession.sole.revoked_reason).to eq("refresh_token_reuse")
      refresh_with(t3)
      expect(response).to have_http_status(:unauthorized)
    end

    it "gives no grace to a paused account: the replay revokes" do
      verify_from(app_origin)
      first = refresh_cookie
      refresh_with(first)
      ConsumerAccount.sole.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec")

      refresh_with(first)
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerSession.sole.revoked_reason).to eq("refresh_token_reuse")
    end

    it "revokes the whole session and clears the cookie when an old token comes back later" do
      verify_from(app_origin)
      first = refresh_cookie
      refresh_with(first)
      second = refresh_cookie

      travel ConsumerTokens::REUSE_GRACE + 1.second
      refresh_with(first)
      expect(response).to have_http_status(:unauthorized)
      expect(cleared?).to be(true)
      expect(ConsumerSession.sole.revoked_reason).to eq("refresh_token_reuse")

      refresh_with(second)
      expect(response).to have_http_status(:unauthorized)
    end

    it "signs out after 30 days with no visit, and slides while the member keeps coming back" do
      t0 = Time.utc(2026, 12, 10)
      travel_to(t0) { verify_from(app_origin) }

      travel_to(t0 + 29.days) { refresh_with(refresh_cookie) }
      expect(response).to have_http_status(:ok)
      travel_to(t0 + 58.days) { refresh_with(refresh_cookie) }
      expect(response).to have_http_status(:ok)

      travel_to(t0 + 88.days + 1.second) { refresh_with(refresh_cookie) }
      expect(response).to have_http_status(:unauthorized)
      expect(cleared?).to be(true)
    end

    it "refuses every other origin, and a missing one, without rotating (CSRF)" do
      verify_from(app_origin)
      token = refresh_cookie

      [ "https://evil.example.test", "http://localhost:5173", "http://localhost:5174", "http://localhost:5175.evil.test", "null", nil ].each do |origin|
        refresh_with(token, origin: origin)
        expect(response).to have_http_status(:forbidden), "origin #{origin.inspect} got #{response.status}"
        expect(response.parsed_body["error"]).to eq("forbidden")
      end
      expect(ConsumerRefreshToken.current.sole.generation).to eq(1)
      expect(ConsumerSession.sole).not_to be_revoked
    end

    it "is refused for a paused account" do
      verify_from(app_origin)
      ConsumerAccount.sole.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec")

      refresh_with(refresh_cookie)
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "sign-out and closure" do
    it "revokes the session on the server and clears the cookie" do
      verify_from(app_origin)
      token = refresh_cookie

      sign_out_with(token)
      expect(response).to have_http_status(:no_content)
      expect(cleared?).to be(true)
      expect(ConsumerSession.sole.revoked_reason).to eq("signed_out")

      refresh_with(token)
      expect(response).to have_http_status(:unauthorized)
    end

    def session_for(access)
      ConsumerSession.find_by!(public_id: JWT.decode(access, nil, false).first["sid"])
    end

    it "always revokes the Bearer session, even with a stale or unknown cookie" do
      verify_from(app_origin)
      access = response.parsed_body.dig("session", "access_token")

      sign_out_with("cgr_#{SecureRandom.urlsafe_base64(32)}", headers: bearer(access))
      expect(response).to have_http_status(:no_content)
      expect(session_for(access).revoked_reason).to eq("signed_out")
      expect(cleared?).to be(true)
    end

    it "revokes both when the cookie and the Bearer belong to different sessions" do
      verify_from(app_origin)
      cookie_session_token = refresh_cookie
      other_access = ConsumerAuthLock.for_account(ConsumerAccount.sole) { |locked| ConsumerTokens.issue!(locked) }.access_token

      sign_out_with(cookie_session_token, headers: bearer(other_access))
      expect(response).to have_http_status(:no_content)
      expect(ConsumerSession.where(revoked_at: nil)).to be_empty
    end

    it "signs out by cookie when the access token has expired" do
      verify_from(app_origin)
      access = response.parsed_body.dig("session", "access_token")
      token = refresh_cookie

      travel 20.minutes do
        sign_out_with(token, headers: bearer(access))
      end
      expect(response).to have_http_status(:no_content)
      expect(ConsumerSession.sole.revoked_reason).to eq("signed_out")
    end

    it "revokes the Bearer session but ignores the cookie from another origin" do
      verify_from(app_origin)
      access = response.parsed_body.dig("session", "access_token")
      other = ConsumerAuthLock.for_account(ConsumerAccount.sole) { |locked| ConsumerTokens.issue!(locked) }

      sign_out_with(other.refresh_token, headers: bearer(access).merge("Origin" => "https://evil.example.test"))
      expect(response).to have_http_status(:no_content)
      expect(session_for(access)).to be_revoked
      expect(session_for(other.access_token)).not_to be_revoked
    end

    it "refuses a cookie sign-out from another origin" do
      verify_from(app_origin)

      sign_out_with(refresh_cookie, headers: { "Origin" => "https://evil.example.test" })
      expect(response).to have_http_status(:forbidden)
      expect(ConsumerSession.sole).not_to be_revoked
    end

    it "closing the account revokes every session and clears the cookie" do
      verify_from(app_origin)
      access = response.parsed_body.dig("session", "access_token")
      token = refresh_cookie

      delete "/api/v1/rewards/me", headers: json_headers(bearer(access))
      expect(response).to have_http_status(:ok)
      expect(cleared?).to be(true)
      expect(ConsumerSession.sole.revoked_reason).to eq("account_closed")

      refresh_with(token)
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "credentialed CORS" do
    def preflight(path, origin)
      options path, headers: { "Origin" => origin, "Access-Control-Request-Method" => "POST",
                               "Access-Control-Request-Headers" => "content-type" }
    end

    it "allows credentials for the Current app's exact origin on Rewards routes only" do
      preflight("/api/v1/rewards/token/refresh", app_origin)
      expect(response.headers["Access-Control-Allow-Origin"]).to eq(app_origin)
      expect(response.headers["Access-Control-Allow-Credentials"]).to eq("true")

      preflight("/api/v1/public/announcements", app_origin)
      expect(response.headers["Access-Control-Allow-Credentials"]).to be_nil
    end

    it "uses apps/current's dev server (5175) in local development, never the admin app's (5174)" do
      expect(app_origin).to eq("http://localhost:5175")
      expect(app_origin).to eq(RewardShortLink::DEVELOPMENT_APP_URL)
    end

    it "never allows credentials for the staff admin origin, even if CURRENT_GUAM_APP_URL names it" do
      preflight("/api/v1/rewards/token/refresh", "http://localhost:5174")
      expect(response.headers["Access-Control-Allow-Credentials"]).to be_nil

      stub_env("CURRENT_GUAM_APP_URL" => "https://admin.example.test", "ADMIN_APP_URL" => "https://admin.example.test")
      expect(RewardsAppOrigin.origin).to be_nil
      preflight("/api/v1/rewards/token/refresh", "https://admin.example.test")
      expect(response.headers["Access-Control-Allow-Credentials"]).to be_nil
    end

    it "never allows credentials for another origin, even one allowed for plain requests" do
      preflight("/api/v1/rewards/token/refresh", "http://localhost:5173")
      expect(response.headers["Access-Control-Allow-Origin"]).to eq("http://localhost:5173")
      expect(response.headers["Access-Control-Allow-Credentials"]).to be_nil

      preflight("/api/v1/rewards/token/refresh", "https://evil.example.test")
      expect(response.headers["Access-Control-Allow-Origin"]).to be_nil
      expect(response.headers["Access-Control-Allow-Credentials"]).to be_nil
    end
  end
end
