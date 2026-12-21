require "rails_helper"

# p1.16: several visitors behind one office IP must not hit the per-IP limit on public reads,
# while writes stay on the baseline and their own tight form throttles.
RSpec.describe "Rack::Attack per-IP scoping", type: :request do
  around do |example|
    original_store = Rack::Attack.cache.store
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    example.run
  ensure
    Rack::Attack.cache.store = original_store
  end

  let(:office_ip) { { "REMOTE_ADDR" => "203.0.113.77" } }

  %w[applications upload_tokens].each do |endpoint|
    it "rejects suffixed #{endpoint} routes and counts them across jobs" do
      allow(ENV).to receive(:fetch).and_call_original
      allow(ENV).to receive(:fetch).with("CAREERS_APPLY_RATE_LIMIT", "").and_return("2")
      allow(ENV).to receive(:fetch).with("CAREERS_UPLOAD_TOKEN_RATE_LIMIT", "").and_return("2")
      freeze_time do
        %w[.xml/ .json].each do |suffix|
          post "/api/v1/public/jobs/first/#{endpoint}#{suffix}", as: :json
          expect(response).to have_http_status(:not_found)
        end
        post "/api/v1/public/jobs/second/#{endpoint}", as: :json
        expect(response).to have_http_status(:too_many_requests)
      end
    end
  end

  it "counts upload token requests per Rails client IP across short windows until the next UTC day" do
    stub_const("Rack::Attack::UPLOAD_TOKEN_DAILY_LIMIT", 1)
    path = "/api/v1/public/jobs/missing/upload_tokens"
    headers = office_ip.merge("HTTP_X_FORWARDED_FOR" => "192.0.2.10")
    travel_to(Time.utc(2026, 12, 1, 12))
    post path, headers: headers, as: :json
    expect(response).to have_http_status(:not_found)
    travel 11.minutes
    post path, headers: headers, as: :json
    expect(response).to have_http_status(:too_many_requests)
    expect(response.headers["Retry-After"]).to eq("86400")
    post path, headers: office_ip.merge("HTTP_X_FORWARDED_FOR" => "192.0.2.11"), as: :json
    expect(response).to have_http_status(:not_found)
    travel 1.day
    post path, headers: headers, as: :json
    expect(response).to have_http_status(:not_found)
  end

  it "lets one IP make more public reads than the baseline allows (a shared office)" do
    stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 3)

    10.times do
      get "/api/v1/public/announcements", headers: office_ip
      expect(response).to have_http_status(:ok)
    end
  end

  it "still caps public reads per IP with their own wider budget" do
    stub_const("Rack::Attack::PUBLIC_READ_THROTTLE_LIMIT", 5)

    5.times do
      get "/api/v1/public/announcements", headers: office_ip
      expect(response).to have_http_status(:ok)
    end

    get "/api/v1/public/announcements", headers: office_ip
    expect(response).to have_http_status(:too_many_requests)
    expect(response.parsed_body["code"]).to eq("rate_limited")
    expect(response.headers["Retry-After"]).to be_present
  end

  it "keeps public writes on the baseline: reads never use up the write budget, writes are capped" do
    stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 3)

    # Plenty of reads first; they count against the read budget only.
    6.times { get "/api/v1/public/announcements", headers: office_ip }
    expect(response).to have_http_status(:ok)

    3.times do
      post "/api/v1/public/inquiries", params: {}, as: :json, headers: office_ip
      expect(response).not_to have_http_status(:too_many_requests)
    end

    post "/api/v1/public/inquiries", params: {}, as: :json, headers: office_ip
    expect(response).to have_http_status(:too_many_requests)
  end

  it "keeps non-public reads outside the admin API (Rewards) on the baseline" do
    stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 2)

    2.times do
      get "/api/v1/rewards/me", headers: office_ip
      expect(response).not_to have_http_status(:too_many_requests)
    end

    get "/api/v1/rewards/me", headers: office_ip
    expect(response).to have_http_status(:too_many_requests)
  end

  # Slice M-Q1: a 20-photo batch from a shared office IP must not use up everyone's budget. The
  # admin API gets one wider per-IP budget; nothing in an unverified token picks the bucket.
  describe "the admin API" do
    before { configure_test_clerk_jwks! }

    let(:staff) { staff_with_roles!("owner") }

    def admin_get(headers = {})
      get "/api/v1/admin/media_uploads", params: { ids: SecureRandom.uuid }, headers: office_ip.merge(headers)
    end

    it "has its own wider per-IP budget instead of the baseline" do
      stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 2)
      stub_const("Rack::Attack::ADMIN_THROTTLE_LIMIT", 4)

      4.times do
        admin_get(staff_headers(staff))
        expect(response).to have_http_status(:ok)
      end
      admin_get(staff_headers(staff))
      expect(response).to have_http_status(:too_many_requests)
    end

    it "defaults to 1500 calls per 5 minutes per IP, enough for a 20-photo batch beside other staff" do
      expect(Rack::Attack::ADMIN_THROTTLE_LIMIT).to eq(1500)
    end

    it "can't be sidestepped with a different token on each call" do
      stub_const("Rack::Attack::ADMIN_THROTTLE_LIMIT", 3)
      tokens = Array.new(4) do |n|
        build_staff_jwt(sub: staff.clerk_user_id, mfa: true, extra: { "sid" => "sess_synthetic_#{n}" })
      end

      tokens.first(3).each do |token|
        admin_get(auth_headers(token))
        expect(response).to have_http_status(:ok)
      end
      admin_get(auth_headers(tokens.last))
      expect(response).to have_http_status(:too_many_requests)
    end

    it "answers 429 to failing tokens once an IP is over the limit, but never to a valid token" do
      stub_const("Rack::Attack::ADMIN_AUTH_FAILURE_LIMIT", 3)

      3.times do |n|
        admin_get(auth_headers("made-up-token-#{n}"))
        expect(response).to have_http_status(:unauthorized)
      end
      admin_get(auth_headers("made-up-token-over"))
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["message"]).to include("Too many sign-in attempts")
      expect(response.headers["Retry-After"]).to be_present

      # Someone else at the same office IP, signed in properly, is never refused.
      admin_get(staff_headers(staff))
      expect(response).to have_http_status(:ok)

      # Another IP is unaffected.
      get "/api/v1/admin/media_uploads", params: { ids: SecureRandom.uuid },
                                         headers: { "REMOTE_ADDR" => "203.0.113.78" }.merge(auth_headers("made-up"))
      expect(response).to have_http_status(:unauthorized)
    end

    it "doesn't count expired tokens: a real session that ran out isn't a guess" do
      stub_const("Rack::Attack::ADMIN_AUTH_FAILURE_LIMIT", 2)
      expired = build_staff_jwt(sub: staff.clerk_user_id, mfa: true, iat: 2.hours.ago.to_i, exp: 1.hour.ago.to_i)

      5.times do
        admin_get(auth_headers(expired))
        expect(response).to have_http_status(:unauthorized)
        expect(response.parsed_body["message"]).to eq("Your sign-in has ended. Sign in again.")
      end
      admin_get(auth_headers("made-up-token"))
      expect(response).to have_http_status(:unauthorized)
    end

    it "answers 503 when Clerk's keys can't be fetched, and doesn't count it" do
      stub_const("Rack::Attack::ADMIN_AUTH_FAILURE_LIMIT", 1)
      allow(ClerkStaffJwtVerifier).to receive(:verify)
        .and_raise(ClerkStaffJwtVerifier::JwksUnavailableError, "Unable to fetch Clerk JWKS (HTTP 502)")

      3.times do
        admin_get(staff_headers(staff))
        expect(response).to have_http_status(:service_unavailable)
        expect(response.parsed_body["code"]).to eq("staff_auth_unavailable")
      end
      # Not counted: with a limit of 1, a first made-up token is still only "not signed in".
      allow(ClerkStaffJwtVerifier).to receive(:verify).and_call_original
      admin_get(auth_headers("made-up-token"))
      expect(response).to have_http_status(:unauthorized)
    end

    it "answers 503, not counted, for a token with a rotated key while Clerk is down" do
      stub_const("Rack::Attack::ADMIN_AUTH_FAILURE_LIMIT", 1)
      allow(ClerkStaffJwtVerifier).to receive(:verify)
        .and_raise(ClerkStaffJwtVerifier::JwksUnavailableError, "Unable to fetch Clerk JWKS (HTTP 502)")
      2.times do
        admin_get(staff_headers(staff))
        expect(response).to have_http_status(:service_unavailable)
      end
      allow(ClerkStaffJwtVerifier).to receive(:verify).and_call_original
      admin_get(auth_headers("made-up-token"))
      expect(response).to have_http_status(:unauthorized)
    end

    it "doesn't count good sign-ins" do
      stub_const("Rack::Attack::ADMIN_AUTH_FAILURE_LIMIT", 2)

      5.times do
        admin_get(staff_headers(staff))
        expect(response).to have_http_status(:ok)
      end
      admin_get(auth_headers("made-up-token"))
      expect(response).to have_http_status(:unauthorized)
    end

    it "keeps the Send a test throttle on Who gets emails" do
      expect(Rack::Attack.throttles.keys).to include("admin/notification_test/ip", "admin/ip")
      expect(Rack::Attack.blocklists.keys).to be_empty
    end
  end

  describe ".positive_int_env" do
    let(:name) { "SYNTHETIC_RATE_LIMIT_MAX" }

    around do |example|
      original = ENV.fetch(name, nil)
      example.run
    ensure
      original.nil? ? ENV.delete(name) : ENV[name] = original
    end

    it "uses the default when the variable is unset or blank" do
      ENV.delete(name)
      expect(Rack::Attack.positive_int_env(name, 300)).to eq(300)
      ENV[name] = "   "
      expect(Rack::Attack.positive_int_env(name, 300)).to eq(300)
    end

    it "parses base 10, so a leading zero is not octal" do
      ENV[name] = " 0300 "
      expect(Rack::Attack.positive_int_env(name, 1)).to eq(300)
    end

    it "refuses zero, negative and garbage values instead of throttling everything or nothing" do
      [ "0", "-1", "abc", "12abc", "1.5" ].each do |raw|
        ENV[name] = raw
        expect { Rack::Attack.positive_int_env(name, 300) }
          .to raise_error(ArgumentError, /#{name} must be a positive integer/)
      end
    end
  end

  it "never throttles the health checks" do
    stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 1)

    3.times do
      get "/up", headers: office_ip
      expect(response).not_to have_http_status(:too_many_requests)
    end
  end
end
