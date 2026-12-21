require "rails_helper"

RSpec.describe "Rewards consumer auth (Lane 2)", type: :request do
  before { stub_env("CURRENT_REWARDS_API_ENABLED" => "true") }

  let(:phone) { demo_phone(1) }
  let(:adult_dob) { "1990-06-15" }

  before do
    stub_env(
      "OTP_DELIVERY_MODE" => "sandbox",
      "SANDBOX_OTP_ALLOWLIST" => "#{demo_phone(1)}, #{demo_phone(2)} #{demo_phone(3)}",
      "PLATFORM_MODE" => nil
    )
    capture_sandbox_otps!
  end

  def post_json(path, payload, headers = {})
    post path, params: payload.to_json, headers: json_headers(headers)
  end

  # A new code during Join is a new Join submission (/otp sends nothing to a signup that hasn't
  # entered its code; Neon r3 B-1).
  def resend_signup(target_phone = phone)
    post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: target_phone)
  end

  def request_code(target_phone = phone)
    post_json "/api/v1/rewards/otp", { phone: target_phone }
  end

  def verify(code, target_phone = phone)
    post_json "/api/v1/rewards/otp/verify", { phone: target_phone, code: code }
  end

  describe "signup" do
    it "creates a pending account with encrypted PII, attestations and age_verified_at, and sends one sandbox OTP" do
      travel_to Time.utc(2026, 12, 10, 0, 0) do
        post_json "/api/v1/rewards/signup",
                  signup_payload(birth_date: adult_dob, phone: "(#{phone[2..4]}) #{phone[5..7]}-#{phone[8..]}",
                                 email: "Member@Example.test")
      end

      expect(response).to have_http_status(:accepted)
      body = response.parsed_body
      expect(body).to include("status" => "otp_sent", "preview_mode" => true, "expires_in_seconds" => 600)
      expect(body["sandbox_otp"]).to match(/\A\d{6}\z/)

      account = ConsumerAccount.sole
      expect(account).to have_attributes(
        status: "pending_verification",
        phone_e164: phone,
        email: "member@example.test",
        age_verification_method: "self_attested_dob",
        sms_marketing_opt_in: false,
        sms_consent_at: nil
      )
      expect(account.age_verified_at).to eq(Time.utc(2026, 12, 10))
      expect(account.exclusion_attested_at).to be_present
      expect(account.residency_attested_at).to be_present

      challenge = ConsumerOtpChallenge.sole
      expect(challenge).to have_attributes(purpose: "signup", delivery_mode: "sandbox", attempts: 0)
      expect(challenge.code_hash).not_to include(body["sandbox_otp"])

      expect(sandbox_outbox.size).to eq(1)
      email = sandbox_outbox.first
      expect(email[:to]).to eq([ "admin@shimizu-technology.com" ])
      expect(email[:subject]).to start_with("[PREVIEW SANDBOX]")
      expect(email[:text]).to include(body["sandbox_otp"], "ending #{phone[-4..]}")
      expect(email[:text]).not_to include(phone)
      expect(email[:text]).not_to include(adult_dob)
    end

    it "records the separate TCPA SMS consent only when the box is checked" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, sms_marketing_opt_in: true)

      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.sole).to have_attributes(sms_marketing_opt_in: true)
      expect(ConsumerAccount.sole.sms_consent_at).to be_present
    end

    it "refuses unchecked exclusion or Guam residency attestations with zero rows" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, exclusion_attested: false)
      expect(response).to have_http_status(:unprocessable_content)

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob).except(:guam_residency_attested)
      expect(response).to have_http_status(:unprocessable_content)

      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
      expect(sandbox_outbox).to be_empty
    end

    it "refuses invalid phone and email with zero rows" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: "not-a-number")
      expect(response).to have_http_status(:unprocessable_content)

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, email: "nope")
      expect(response).to have_http_status(:unprocessable_content)

      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
    end

    it "requires Turnstile when it is configured" do
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: false, code: "turnstile_verification_failed") }

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("turnstile_failed")
      expect(consumer_row_counts[:accounts]).to eq(0)
    end

    it "re-signup of an unverified number replaces its pending details and re-records age verification" do
      travel_to Time.utc(2026, 12, 10, 0, 0) do
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, email: "first@example.test")
      end
      travel_to Time.utc(2026, 12, 10, 0, 5) do
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: "1985-01-02", email: "second@example.test")
      end

      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.sole).to have_attributes(email: "second@example.test",
                                                      age_verified_at: Time.utc(2026, 12, 10, 0, 5))
    end

    it "never stores the date of birth: no column, no attribute, nothing in any consumer row, log or response" do
      dob = "1987-11-23"
      log = capture_rails_log do
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: dob, email: "member@example.test")
        @signup_body = response.body
        verify(response.parsed_body["sandbox_otp"])
      end

      expect(response).to have_http_status(:ok)
      tables = %w[consumer_accounts consumer_otp_challenges consumer_sessions]
      tables.each do |table|
        columns = ApplicationRecord.connection.columns(table).map(&:name)
        expect(columns.grep(/birth|dob|age\z|year/)).to be_empty, "#{table} has a DOB-like column: #{columns}"
        rows = ApplicationRecord.connection.select_all("SELECT * FROM #{table}").to_a
        expect(rows.to_json).not_to include(dob)
      end
      expect(ConsumerAccount.attribute_names.grep(/birth|dob/)).to be_empty
      expect(ConsumerAccount.sole).to have_attributes(age_verification_method: "self_attested_dob", status: "active")
      expect(ConsumerAccount.sole.age_verified_at).to be_present

      expect(@signup_body).not_to include(dob)
      expect(response.body).not_to include(dob)
      expect(log).to include("INSERT INTO \"consumer_accounts\"")
      expect(log).not_to include(dob)
      expect(sandbox_outbox.to_json).not_to include(dob)
    end

    it "signup with an existing member's number sends a sign-in code and changes nothing" do
      sign_up_and_verify!(phone: phone, email: "member@example.test")
      account = ConsumerAccount.sole

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: "1980-01-01", phone: phone, email: "hijack@example.test")

      expect(response).to have_http_status(:accepted)
      expect(response.parsed_body["sandbox_otp"]).to be_present
      expect(account.reload).to have_attributes(email: "member@example.test", status: "active")
      expect(ConsumerOtpChallenge.order(:id).last.purpose).to eq("sign_in")
    end
  end

  describe "sandbox OTP allowlist" do
    it "refuses a number that is not on SANDBOX_OTP_ALLOWLIST with 422 and zero rows" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(9))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "sandbox_number_not_allowed",
                                              "message" => "Preview mode only accepts reserved demo numbers.")
      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
      expect(sandbox_outbox).to be_empty
    end

    it "ignores allowlist entries outside the reserved 555-01xx demo range" do
      non_demo = "+16710001234" # invalid NANP exchange, so it can never be a real line
      stub_env("SANDBOX_OTP_ALLOWLIST" => "#{non_demo},#{demo_phone(1)}")

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: non_demo)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sandbox_number_not_allowed")
      expect(ConsumerOtpDelivery.sandbox_allowlist).to eq([ demo_phone(1) ])
    end

    it "fails closed when the allowlist is unset" do
      stub_env("SANDBOX_OTP_ALLOWLIST" => nil)

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sandbox_number_not_allowed")
    end

    it "refuses non-allowlisted numbers on the sign-in code endpoint too" do
      request_code(demo_phone(9))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sandbox_number_not_allowed")
    end
  end

  describe "production never returns an OTP" do
    let(:sms_sent) { [] }

    before do
      stub_env("PLATFORM_MODE" => "production", "OTP_DELIVERY_MODE" => "sms", "SANDBOX_OTP_ALLOWLIST" => nil)
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }
      sent = sms_sent
      ConsumerOtpDelivery.sms_adapter = ->(phone_e164:, code:) { sent << code }
    end

    it "sends by SMS and leaves the code out of signup, sign-in and verify responses" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:accepted)
      expect(response.parsed_body).not_to have_key("sandbox_otp")
      expect(response.parsed_body["preview_mode"]).to be(false)
      expect(sms_sent.size).to eq(1)
      expect(response.body).not_to include(sms_sent.last)
      expect(sandbox_outbox).to be_empty

      verify(sms_sent.last)
      expect(response).to have_http_status(:ok)
      expect(response.body).not_to include(sms_sent.last)

      request_code
      expect(response).to have_http_status(:accepted)
      expect(response.parsed_body).not_to have_key("sandbox_otp")
      expect(response.body).not_to include(sms_sent.last)
    end

    it "fails closed with 503 and rolls back every row when no SMS provider is configured" do
      ConsumerOtpDelivery.sms_adapter = nil

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:service_unavailable)
      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
    end

    it "refuses sandbox delivery and the inline code when PLATFORM_MODE=production" do
      stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => demo_phone(1))

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:service_unavailable)
      expect(response.parsed_body).not_to have_key("sandbox_otp")
      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
      expect(sandbox_outbox).to be_empty
    end
  end

  describe "OTP verification" do
    it "activates the account and issues a consumer session" do
      body = sign_up_and_verify!(phone: phone)

      expect(body["age_verified"]).to be(true)
      expect(body["consumer"]).to include("status" => "active", "age_verified" => true, "phone_masked" => "•••-•••-#{phone[-4..]}")
      expect(body["consumer"]).not_to have_key("birth_date")
      expect(body["session"]).to include("token_type" => "Bearer", "expires_in" => 900)
      expect(body["session"]["refresh_token"]).to start_with("cgr_") # from the cookie, never the body
      expect(ConsumerAccount.sole.phone_verified_at).to be_present
      expect(ConsumerOtpChallenge.sole.consumed_at).to be_present
    end

    it "refuses a used code, an expired code and a wrong number" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      code = response.parsed_body["sandbox_otp"]

      verify(code, demo_phone(2))
      expect(response).to have_http_status(:unprocessable_content)

      verify(code)
      expect(response).to have_http_status(:ok)
      verify(code)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("otp_invalid")

      request_code
      fresh = response.parsed_body["sandbox_otp"]
      travel 11.minutes do
        verify(fresh)
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("otp_invalid")
      end
    end

    it "locks the phone for 15 minutes after 5 wrong codes, even for the right code or a new code" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      code = response.parsed_body["sandbox_otp"]
      wrong = code == "000000" ? "111111" : "000000"

      4.times do
        verify(wrong)
        expect(response).to have_http_status(:unprocessable_content)
      end
      verify(wrong)
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("otp_locked")

      verify(code)
      expect(response).to have_http_status(:too_many_requests)

      resend_signup
      expect(response).to have_http_status(:too_many_requests)
      expect(ConsumerAccount.sole.status).to eq("pending_verification")

      travel 16.minutes do
        resend_signup
        expect(response).to have_http_status(:accepted)
        verify(response.parsed_body["sandbox_otp"])
        expect(response).to have_http_status(:ok)
      end
    end

    it "only the newest code works after a resend" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      first = response.parsed_body["sandbox_otp"]
      resend_signup
      second = response.parsed_body["sandbox_otp"]

      verify(first) unless first == second
      expect(response).to have_http_status(:unprocessable_content) unless first == second
      verify(second)
      expect(response).to have_http_status(:ok)
    end
  end

  describe "sign-in code requests" do
    it "sends a sign-in code to an existing member" do
      sign_up_and_verify!(phone: phone)

      request_code
      expect(response).to have_http_status(:accepted)
      expect(ConsumerOtpChallenge.order(:id).last.purpose).to eq("sign_in")

      verify(response.parsed_body["sandbox_otp"])
      expect(response).to have_http_status(:ok)
      expect(ConsumerSession.count).to eq(2)
    end

    it "answers an unknown number with the same 202, sends nothing and writes only the HMAC throttle row" do
      request_code(demo_phone(3))

      expect(response).to have_http_status(:accepted)
      expect(response.parsed_body).to include("status" => "otp_sent")
      expect(response.parsed_body).not_to have_key("sandbox_otp")
      # Only the per-number throttle row is written, holding an HMAC of the number and nothing else.
      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 1)
      expect(ConsumerPhoneGuard.sole.attributes.to_json).not_to include(demo_phone(3).delete("+"))
      expect(sandbox_outbox).to be_empty
    end
  end

  describe "rate limits" do
    it "allows at most 3 codes per number per 15 minutes" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      2.times do
        resend_signup
        expect(response).to have_http_status(:accepted)
      end

      resend_signup
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body).to include("error" => "rate_limited", "code" => "otp_rate_limited")
      expect(ConsumerOtpChallenge.count).to eq(3)
    end

    context "with Rack::Attack per-IP throttles" do
      around do |example|
        previous_store = Rack::Attack.cache.store
        Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
        example.run
      ensure
        Rack::Attack.cache.store = previous_store
      end

      {
        "/api/v1/rewards/signup" => 5,
        "/api/v1/rewards/otp" => 5,
        "/api/v1/rewards/otp/verify" => 10,
        "/api/v1/rewards/token/refresh" => 30
      }.each do |path, limit|
        it "throttles #{path} after #{limit} requests (including .json and trailing slash)" do
          limit.times { post_json path, {} }
          expect(response).not_to have_http_status(:too_many_requests)

          post_json "#{path}.json", {}
          expect(response).to have_http_status(:too_many_requests)
          expect(response.parsed_body["error"]).to eq("rate_limited")

          post_json "#{path}/", {}
          expect(response).to have_http_status(:too_many_requests)
        end

        it "counts any suffixed #{path} (even ones that 404) against its limit, so the plain path is throttled after" do
          suffixes = [ ".xml", ".json", ".foo_bar", ".foo-bar", ".%6a%73%6f%6e", ".xml/" ]
          limit.times { |i| post_json "#{path}#{suffixes[i % suffixes.size]}", {} }
          expect(response).not_to have_http_status(:too_many_requests)

          post_json path, {}
          expect(response).to have_http_status(:too_many_requests)
        end

        it "counts double-slash variants of #{path} (which the router still routes) against its limit" do
          variants = [ path.sub("/rewards/", "/rewards//"), "/#{path}", path.gsub("/", "//") ]
          variants.each do |variant|
            status, = raw_rack_post(variant, {})
            expect(status).not_to eq(404), "#{variant} should still route, got #{status}"
          end
          (limit - variants.size).times { raw_rack_post(path, {}) }

          variants.each do |variant|
            status, body = raw_rack_post(variant, {})
            expect(status).to eq(429), "#{variant} got #{status}"
            expect(body["error"]).to eq("rate_limited")
          end
        end

        it "404s every suffixed #{path} at the router (format: false) and still routes the plain and trailing-slash paths" do
          [ ".foo_bar", ".foo-bar", ".%6a%73%6f%6e", ".json", ".xml" ].each do |suffix|
            post_json "#{path}#{suffix}", {}
            expect(response).to have_http_status(:not_found), "expected 404 for #{path}#{suffix}, got #{response.status}"
          end

          post_json path, {}
          expect(response).not_to have_http_status(:not_found)
          post_json "#{path}/", {}
          expect(response).not_to have_http_status(:not_found)
        end
      end

      it "404s suffixed sign-out, profile and closure paths too" do
        delete "/api/v1/rewards/session.json"
        expect(response).to have_http_status(:not_found)
        get "/api/v1/rewards/me.foo_bar"
        expect(response).to have_http_status(:not_found)
        delete "/api/v1/rewards/me.%6a%73%6f%6e"
        expect(response).to have_http_status(:not_found)
      end

      it "throttles every other Rewards write (sign-out, closure) with the catch-all, any suffix" do
        limit = Rack::Attack::REWARDS_WRITE_LIMIT
        limit.times { |i| delete(i.even? ? "/api/v1/rewards/session" : "/api/v1/rewards/me.xml") }
        expect(response).not_to have_http_status(:too_many_requests)

        delete "/api/v1/rewards/session.json"
        expect(response).to have_http_status(:too_many_requests)
      end

      it "never puts a Rewards path in the wider public-read bucket" do
        stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 2)
        2.times { get "/api/v1/rewards/me" }
        expect(response).to have_http_status(:unauthorized)

        get "/api/v1/rewards/me.json"
        expect(response).to have_http_status(:too_many_requests)
      end
    end

    describe "throttle settings" do
      it "parses every Rewards limit once at boot with positive_int_env" do
        expect(Rack::Attack::REWARDS_THROTTLES.transform_values(&:last)).to eq(
          "rewards/signup/ip" => 5, "rewards/otp/ip" => 5, "rewards/otp_verify/ip" => 10, "rewards/token_refresh/ip" => 30,
          "rewards/claims/ip" => 20
        )
        expect(Rack::Attack::REWARDS_WRITE_LIMIT).to eq(30)
        expect(Rack::Attack::REWARDS_RATE_PERIOD).to eq(600.seconds)
        Rack::Attack::REWARDS_THROTTLES.each_key do |name|
          expect(Rack::Attack.throttles.fetch(name).limit).to eq(Rack::Attack::REWARDS_THROTTLES[name].last)
        end
      end

      it "keeps the default for a blank value and refuses zero or garbage instead of throttling everything" do
        stub_env("REWARDS_OTP_RATE_LIMIT" => " ")
        expect(Rack::Attack.positive_int_env("REWARDS_OTP_RATE_LIMIT", 5)).to eq(5)

        [ "0", "-3", "five", "1.5" ].each do |bad|
          stub_env("REWARDS_OTP_RATE_LIMIT" => bad)
          expect { Rack::Attack.positive_int_env("REWARDS_OTP_RATE_LIMIT", 5) }.to raise_error(ArgumentError, /REWARDS_OTP_RATE_LIMIT/)
        end
      end
    end
  end

  describe "token refresh, sign-out and /rewards/me" do
    it "returns age_verified: true and never the birth date or full phone" do
      session = sign_up_and_verify!(phone: phone, email: "member@example.test")["session"]

      get "/api/v1/rewards/me", headers: bearer(session["access_token"])

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["age_verified"]).to be(true)
      expect(response.parsed_body["consumer"]).to include("age_verified" => true, "email" => "member@example.test")
      expect(response.body).not_to include(adult_dob)
      expect(response.body).not_to include(phone)
    end

    it "rotates the refresh token and revokes the session when a rotated token is replayed" do
      session = sign_up_and_verify!(phone: phone)["session"]
      first_refresh = session["refresh_token"]

      refresh_with(first_refresh)
      expect(response).to have_http_status(:ok)
      rotated = response.parsed_body["session"]
      rotated_refresh = refresh_cookie
      expect(rotated_refresh).not_to eq(first_refresh)

      get "/api/v1/rewards/me", headers: bearer(rotated["access_token"])
      expect(response).to have_http_status(:ok)

      travel ConsumerTokens::REUSE_GRACE + 1.second
      refresh_with(first_refresh)
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerSession.sole.revoked_reason).to eq("refresh_token_reuse")

      refresh_with(rotated_refresh)
      expect(response).to have_http_status(:unauthorized)
      get "/api/v1/rewards/me", headers: bearer(rotated["access_token"])
      expect(response).to have_http_status(:unauthorized)
    end

    it "refuses an expired access token and an expired refresh token" do
      session = sign_up_and_verify!(phone: phone)["session"]

      travel 16.minutes do
        get "/api/v1/rewards/me", headers: bearer(session["access_token"])
        expect(response).to have_http_status(:unauthorized)
      end

      travel 31.days do
        refresh_with(session["refresh_token"])
        expect(response).to have_http_status(:unauthorized)
      end
    end

    it "signs out by revoking the session" do
      session = sign_up_and_verify!(phone: phone)["session"]

      sign_out_with(session["refresh_token"])
      expect(response).to have_http_status(:no_content)

      get "/api/v1/rewards/me", headers: bearer(session["access_token"])
      expect(response).to have_http_status(:unauthorized)
      refresh_with(session["refresh_token"])
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "account closure" do
    it "anonymizes every PII column, ends every session and records a PII-free audit entry" do
      session = sign_up_and_verify!(phone: phone, email: "member@example.test", sms_marketing_opt_in: true)["session"]
      account = ConsumerAccount.sole

      delete "/api/v1/rewards/me", headers: bearer(session["access_token"])

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("status" => "closed", "public_reference" => account.public_reference)

      raw = ConsumerAccount.connection.select_one(
        "SELECT phone_e164, email, status, sms_marketing_opt_in, sms_consent_at, closed_at, anonymized_at " \
        "FROM consumer_accounts WHERE id = #{account.id}"
      )
      expect(raw).to include("phone_e164" => nil, "email" => nil, "status" => "closed",
                             "sms_marketing_opt_in" => false, "sms_consent_at" => nil)
      expect(raw["closed_at"]).to be_present
      expect(raw["anonymized_at"]).to be_present
      expect(ConsumerOtpChallenge.count).to eq(0)
      expect(ConsumerSession.live.count).to eq(0)

      get "/api/v1/rewards/me", headers: bearer(session["access_token"])
      expect(response).to have_http_status(:unauthorized)

      audit = AuditLog.find_by!(action: "consumer.account_closed", target_id: account.id.to_s)
      expect(audit.target_id).to eq(account.id.to_s)
      expect(audit.metadata_json.to_json).not_to include("member@example.test")

      # The number is free to join again as a new account.
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.count).to eq(2)
    end
  end

  describe "absolute session lifetime" do
    def refresh(token)
      refresh_with(token)
      refresh_cookie
    end

    it "caps sliding refreshes at 90 days from sign-in" do
      t0 = Time.utc(2026, 12, 10, 0, 0, 0)
      token = travel_to(t0) { sign_up_and_verify!(phone: phone)["session"]["refresh_token"] }

      [ 25, 50, 75, 89 ].each do |day|
        token = travel_to(t0 + day.days) { refresh(token) }
        expect(response).to have_http_status(:ok)
      end
      expect(ConsumerSession.sole.refresh_expires_at).to eq(t0 + 90.days)
      expect(response.parsed_body.dig("session", "refresh_token_expires_at")).to eq((t0 + 90.days).iso8601)

      # Five minutes before the cap, the access token also stops at the cap (not 15 minutes later).
      travel_to(t0 + 90.days - 5.minutes) do
        token = refresh(token)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["session"]).to include(
          "access_token_expires_at" => (t0 + 90.days).iso8601, "expires_in" => 300
        )
        access = response.parsed_body.dig("session", "access_token")
        expect(JWT.decode(access, nil, false).first["exp"]).to eq((t0 + 90.days).to_i)
      end

      travel_to(t0 + 90.days + 1.minute) do
        refresh(token)
        expect(response).to have_http_status(:unauthorized)
      end
    end
  end

  describe "refresh token generations" do
    def refresh(token)
      refresh_with(token)
      refresh_cookie
    end

    it "T0 -> T1 -> T2, then T0 reused, revokes the whole session so T2 fails" do
      t0 = sign_up_and_verify!(phone: phone)["session"]["refresh_token"]
      t1 = refresh(t0)
      t2 = refresh(t1)
      expect([ t0, t1, t2 ].uniq.size).to eq(3)
      expect(ConsumerRefreshToken.order(:generation).pluck(:generation)).to eq([ 1, 2, 3 ])

      travel ConsumerTokens::REUSE_GRACE + 1.second
      refresh(t0)
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerSession.sole.revoked_reason).to eq("refresh_token_reuse")

      refresh(t2)
      expect(response).to have_http_status(:unauthorized)
    end

    it "any superseded generation (not just the previous one) is detected" do
      t0 = sign_up_and_verify!(phone: phone)["session"]["refresh_token"]
      t1 = refresh(t0)
      t2 = refresh(t1)
      refresh(t2)

      travel ConsumerTokens::REUSE_GRACE + 1.second
      refresh(t1)
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerSession.sole).to be_revoked
    end
  end

  describe "sign-out without a refresh token" do
    it "falls back to the Bearer access token and revokes that session" do
      session = sign_up_and_verify!(phone: phone)["session"]

      cookies.delete(RewardsRefreshCookie::PLAIN_NAME)
      delete "/api/v1/rewards/session", headers: bearer(session["access_token"])
      expect(response).to have_http_status(:no_content)
      expect(ConsumerSession.sole.revoked_reason).to eq("signed_out")

      refresh_with(session["refresh_token"])
      expect(response).to have_http_status(:unauthorized)
    end

    it "returns 401 when neither a refresh token nor an access token is sent" do
      sign_up_and_verify!(phone: phone)
      cookies.delete(RewardsRefreshCookie::PLAIN_NAME)

      delete "/api/v1/rewards/session"
      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerSession.sole).not_to be_revoked
    end
  end

  describe "no enumeration through /otp and /otp/verify" do
    let(:unknown) { demo_phone(3) }

    def otp_statuses(target)
      Array.new(4) do
        request_code(target)
        [ response.status, response.parsed_body.except("sandbox_otp").keys.sort ]
      end
    end

    def verify_statuses(target)
      Array.new(6) do
        verify("000000", target)
        [ response.status, response.parsed_body["code"] ]
      end
    end

    it "gives a known and an unknown number the same /otp status sequence and response keys" do
      sign_up_and_verify!(phone: phone)

      travel 16.minutes do
        known = otp_statuses(phone)
        unknown_sequence = otp_statuses(unknown)

        expect(known.map(&:first)).to eq([ 202, 202, 202, 429 ])
        expect(unknown_sequence).to eq(known)
      end
    end

    it "locks a known and an unknown number after the same number of wrong codes" do
      sign_up_and_verify!(phone: phone)
      request_code(phone)

      known = verify_statuses(phone)
      unknown_sequence = verify_statuses(unknown)

      expect(known.map(&:first)).to eq([ 422, 422, 422, 422, 429, 429 ])
      expect(unknown_sequence).to eq(known)
    end

    it "checks Turnstile before the sandbox allowlist" do
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: false) }

      request_code(demo_phone(9))
      expect(response.parsed_body["error"]).to eq("turnstile_failed")
    end
  end

  describe "lockout counts only fresh misses" do
    def wrong_code_for(code)
      code == "000000" ? "111111" : "000000"
    end

    it "never clears an active lockout when the miss window runs out (1 miss at 00:00, 4 at 14:55)" do
      t0 = Time.utc(2026, 12, 10, 0, 0, 0)
      code = nil
      travel_to(t0) do
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
        code = response.parsed_body["sandbox_otp"]
        verify(wrong_code_for(code))
        expect(response).to have_http_status(:unprocessable_content)
      end

      travel_to(t0 + 14.minutes + 55.seconds) do
        3.times do
          verify(wrong_code_for(code))
          expect(response).to have_http_status(:unprocessable_content)
        end
        verify(wrong_code_for(code))
        expect(response).to have_http_status(:too_many_requests)
      end

      # The miss window (from 00:00) has ended, but the lockout runs until 29:55.
      travel_to(t0 + 15.minutes) do
        resend_signup
        expect(response).to have_http_status(:too_many_requests)
        expect(response.parsed_body["code"]).to eq("otp_locked")
        verify(code)
        expect(response).to have_http_status(:too_many_requests)
      end

      travel_to(t0 + 29.minutes + 54.seconds) do
        resend_signup
        expect(response).to have_http_status(:too_many_requests)
      end

      travel_to(t0 + 29.minutes + 56.seconds) do
        resend_signup
        expect(response).to have_http_status(:accepted)
        verify(response.parsed_body["sandbox_otp"])
        expect(response).to have_http_status(:ok)
      end
    end

    it "does not re-lock on the first miss after a lockout has expired" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      code = response.parsed_body["sandbox_otp"]
      5.times { verify(wrong_code_for(code)) }
      expect(response).to have_http_status(:too_many_requests)

      travel 16.minutes do
        resend_signup
        fresh = response.parsed_body["sandbox_otp"]
        4.times do
          verify(wrong_code_for(fresh))
          expect(response).to have_http_status(:unprocessable_content)
        end
        verify(fresh)
        expect(response).to have_http_status(:ok)
      end
    end

    it "forgets misses made before a successful verification" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      code = response.parsed_body["sandbox_otp"]
      4.times { verify(wrong_code_for(code)) }
      verify(code)
      expect(response).to have_http_status(:ok)
      expect(ConsumerOtpChallenge.sole.verified_at).to be_present

      request_code
      fresh = response.parsed_body["sandbox_otp"]
      verify(wrong_code_for(fresh))
      expect(response).to have_http_status(:unprocessable_content)
      verify(fresh)
      expect(response).to have_http_status(:ok)
    end

    it "keeps verified_at separate from consumed_at (a superseded code is consumed, never verified)" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      resend_signup

      first, second = ConsumerOtpChallenge.order(:id).to_a
      expect(first.consumed_at).to be_present
      expect(first.verified_at).to be_nil
      expect(second.consumed_at).to be_nil
    end
  end

  describe "delivery runs after commit and never holds the request" do
    it "returns 202 with the challenge committed and the send only enqueued" do
      ConsumerOtpDeliveryJob.queue_adapter = :test

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:accepted)
      expect(ConsumerOtpChallenge.count).to eq(1)
      expect(sandbox_outbox).to be_empty
      jobs = ConsumerOtpDeliveryJob.queue_adapter.enqueued_jobs
      expect(jobs.size).to eq(1)
      expect(jobs.first[:job] || jobs.first["job_class"]).to eq(ConsumerOtpDeliveryJob).or eq("ConsumerOtpDeliveryJob")
      # The code is sealed in the job arguments, never plaintext.
      sealed = jobs.first[:args].last
      code = response.parsed_body["sandbox_otp"]
      expect(sealed).not_to eq(code)
      expect(ConsumerOtpDeliveryJob.encryptor.decrypt_and_verify(sealed, purpose: ConsumerOtpDeliveryJob::SEAL_PURPOSE)).to eq(code)
    end

    it "a failed send leaves no usable code and the response shape is unchanged" do
      stub_env("PLATFORM_MODE" => "production", "OTP_DELIVERY_MODE" => "sms", "SANDBOX_OTP_ALLOWLIST" => nil)
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }
      sent = []
      ConsumerOtpDelivery.sms_adapter = lambda do |phone_e164:, code:|
        sent << code
        raise ConsumerOtpDelivery::DeliveryUnavailable, "provider down"
      end

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:accepted)
      expect(response.parsed_body.keys).to contain_exactly("status", "message", "preview_mode", "expires_in_seconds")
      challenge = ConsumerOtpChallenge.sole
      expect(challenge.delivery_failed_at).to be_present
      expect(challenge).not_to be_usable

      verify(sent.last)
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "each Rewards form asks the bot check for its own action" do
    it "uses signup for Join and signin for a sign-in code" do
      actions = []
      TurnstileVerifier.custom_verifier = lambda do |action:, **|
        actions << action
        TurnstileVerifier::Result.new(success: false, code: "turnstile_verification_failed")
      end

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
      expect(response).to have_http_status(:unprocessable_content)
      post_json "/api/v1/rewards/otp", { phone: phone }
      expect(response).to have_http_status(:unprocessable_content)

      expect(actions).to eq(%w[signup signin])
    end
  end

  describe "a lost first-signup race is a clean 409, never a 500" do
    it "maps the phone-taken validation error to signup_conflict" do
      sign_up_and_verify!(phone: phone)
      allow(ConsumerAccount).to receive(:lock).and_return(ConsumerAccount.none)

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)

      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("signup_conflict")
    end
  end

  # Simulates waiting on the advisory lock itself: the clock moves on while pg_advisory_xact_lock
  # blocks, i.e. after the caller entered ConsumerAuthLock and before the locked block runs.
  def wait_for_lock(by:)
    allow(ConsumerAuthLock).to receive(:acquire!).and_wrap_original do |original, *args|
      travel by
      original.call(*args)
    end
  end

  describe "time is read after the lock is held" do
    it "refuses a code that expired while the verify waited for the phone lock" do
      t0 = Time.utc(2026, 12, 10, 0, 0, 0)
      code = travel_to(t0) do
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob)
        response.parsed_body["sandbox_otp"]
      end

      travel_to(t0 + ConsumerOtpChallenge::TTL - 1.second)
      wait_for_lock(by: 2.seconds)
      verify(code)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("otp_invalid")
      expect(ConsumerSession.count).to eq(0)
    end

    it "refuses a refresh whose window ended while it waited for the account lock" do
      t0 = Time.utc(2026, 12, 10, 0, 0, 0)
      token = travel_to(t0) { sign_up_and_verify!(phone: phone)["session"]["refresh_token"] }

      travel_to(t0 + ConsumerTokens::REFRESH_TTL - 1.second)
      wait_for_lock(by: 2.seconds)
      refresh_with(token)

      expect(response).to have_http_status(:unauthorized)
      expect(ConsumerRefreshToken.current.count).to eq(1)
      expect(ConsumerSession.sole.refresh_expires_at).to eq(t0 + ConsumerTokens::REFRESH_TTL)
    end
  end

  describe "the 90-day deadline on bearer requests" do
    it "accepts GET /me one second before the stored deadline and refuses it one second after, despite JWT leeway" do
      t0 = Time.utc(2026, 12, 10, 0, 0, 0)
      session = travel_to(t0) { sign_up_and_verify!(phone: phone)["session"] }
      deadline = ConsumerSession.sole.absolute_expires_at
      expect(deadline).to eq(t0 + 90.days)

      [ 25, 50, 75 ].each do |day|
        session = travel_to(t0 + day.days) do
          refresh_with(session["refresh_token"])
          response.parsed_body["session"].merge("refresh_token" => refresh_cookie)
        end
      end
      access = travel_to(deadline - 5.minutes) do
        refresh_with(session["refresh_token"])
        response.parsed_body.dig("session", "access_token")
      end

      travel_to(deadline - 1.second) do
        get "/api/v1/rewards/me", headers: bearer(access)
        expect(response).to have_http_status(:ok)
      end
      travel_to(deadline + 1.second) do
        get "/api/v1/rewards/me", headers: bearer(access)
        expect(response).to have_http_status(:unauthorized)
      end
    end
  end

  describe "refresh-token lookup" do
    it "loads token, session and account in one joined query" do
      session = sign_up_and_verify!(phone: phone)["session"]
      queries = capture_queries(matching: "consumer_refresh_tokens") do
        refresh_with(session["refresh_token"])
      end

      expect(response).to have_http_status(:ok)
      lookup = queries.find { |sql| sql.include?("token_digest") }
      expect(lookup).to include("INNER JOIN \"consumer_sessions\"").and include("INNER JOIN \"consumer_accounts\"")
    end

    it "treats a token whose session is gone as unknown on refresh and on sign-out (no 500)" do
      session = sign_up_and_verify!(phone: phone)["session"]
      ConsumerSession.delete_all

      refresh_with(session["refresh_token"])
      expect(response).to have_http_status(:unauthorized)

      sign_out_with(session["refresh_token"])
      expect(response).to have_http_status(:no_content)
    end
  end

  describe "a delivery job that cannot be enqueued" do
    [ :returns_false, :raises ].each do |failure|
      it "makes the code unusable and keeps the unknown-number response shape when enqueue #{failure.to_s.tr('_', ' ')}" do
        sign_up_and_verify!(phone: phone)
        unknown_keys = begin
          request_code(demo_phone(3))
          response.parsed_body.keys.sort
        end

        if failure == :raises
          allow(ConsumerOtpDeliveryJob).to receive(:perform_later).and_raise(ArgumentError, "queue down")
        else
          # The adapter reports EnqueueError; ActiveJob catches it and perform_later returns false.
          allow(ConsumerOtpDeliveryJob.queue_adapter).to receive(:enqueue).and_raise(ActiveJob::EnqueueError, "queue down")
        end

        log = capture_rails_log { request_code }
        expected_class = failure == :raises ? "ArgumentError" : "ActiveJob::EnqueueError"
        # Our own line carries the class only (ActiveJob's enqueue-failure line is framework output).
        expect(log).to include("[ConsumerOtpIssuer] Delivery enqueue failed: #{expected_class}\n")
        expect(response).to have_http_status(:accepted)
        expect(response.parsed_body.keys.sort).to eq(unknown_keys)
        expect(response.parsed_body).not_to have_key("sandbox_otp")
        challenge = ConsumerOtpChallenge.order(:id).last
        expect(challenge.delivery_failed_at).to be_present
        expect(challenge).not_to be_usable
      end
    end
  end

  describe "sliding per-number windows" do
    let(:t0) { Time.utc(2026, 12, 10, 0, 0, 0) }
    let(:unknown) { demo_phone(3) }

    it "allows at most 3 code requests in ANY 15-minute span (requests at 0, 898, 899, 900, 901 s)" do
      statuses = [ 0, 898, 899, 900, 901 ].map do |second|
        travel_to(t0 + second.seconds) { request_code(unknown) }
        response.status
      end

      expect(statuses).to eq([ 202, 202, 202, 202, 429 ])
    end

    it "keeps recent misses when an older one ages out (misses at 0, 898 x3, 900, 901 s)" do
      travel_to(t0) { verify("000000", unknown) }
      travel_to(t0 + 898.seconds) { 3.times { verify("000000", unknown) } }

      travel_to(t0 + 900.seconds) { verify("000000", unknown) }
      expect(response).to have_http_status(:unprocessable_content)

      travel_to(t0 + 901.seconds) { verify("000000", unknown) }
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("otp_locked")
    end
  end
end
