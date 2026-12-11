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

  it "keeps non-public reads (staff and rewards APIs) on the baseline" do
    stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 2)

    2.times do
      get "/api/v1/admin/branches", headers: office_ip
      expect(response).not_to have_http_status(:too_many_requests)
    end

    get "/api/v1/admin/branches", headers: office_ip
    expect(response).to have_http_status(:too_many_requests)
  end

  # Slice M-Q1: a 20-photo batch from a shared office IP must not use up everyone's budget.
  describe "signed-in admin calls" do
    before { configure_test_clerk_jwks! }

    let(:first_staff) { staff_with_roles!("owner") }
    let(:second_staff) { staff_with_roles!("ambros-site-editor") }

    def admin_get(token)
      get "/api/v1/admin/media_uploads", params: { ids: SecureRandom.uuid }, headers: office_ip.merge(auth_headers(token))
    end

    def session_token(user, sid, iat: Time.current.to_i)
      build_staff_jwt(sub: user.clerk_user_id, mfa: true, iat: iat, extra: { "sid" => sid })
    end

    it "counts each staff session on its own budget, not the office IP's baseline" do
      stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 2)
      stub_const("Rack::Attack::ADMIN_SESSION_THROTTLE_LIMIT", 3)
      first = session_token(first_staff, "sess_synthetic_first")
      second = session_token(second_staff, "sess_synthetic_second")

      3.times do
        admin_get(first)
        expect(response).to have_http_status(:ok)
      end
      admin_get(first)
      expect(response).to have_http_status(:too_many_requests)

      # Someone else at the same office IP still has their whole budget.
      3.times do
        admin_get(second)
        expect(response).to have_http_status(:ok)
      end
    end

    it "keeps one budget for a session across the tokens Clerk re-issues every minute" do
      stub_const("Rack::Attack::ADMIN_SESSION_THROTTLE_LIMIT", 2)

      admin_get(session_token(first_staff, "sess_synthetic_first", iat: 2.minutes.ago.to_i))
      admin_get(session_token(first_staff, "sess_synthetic_first", iat: 1.minute.ago.to_i))
      expect(response).to have_http_status(:ok)

      admin_get(session_token(first_staff, "sess_synthetic_first"))
      expect(response).to have_http_status(:too_many_requests)
    end

    it "keys by a hash, never the token or session id itself" do
      token = session_token(first_staff, "sess_synthetic_first")
      key = Rack::Attack.admin_session_key(token)

      expect(key).to match(/\A\h{64}\z/)
      expect(key).not_to include("sess_synthetic_first")
      expect(Rack::Attack.admin_session_key("not-a-jwt")).to match(/\A\h{64}\z/)
      expect(Rack::Attack.admin_session_key("not-a-jwt")).not_to eq(Rack::Attack.admin_session_key("another-token"))
    end

    it "still caps everything one IP sends, including made-up tokens" do
      stub_const("Rack::Attack::ADMIN_IP_THROTTLE_LIMIT", 3)

      3.times do |n|
        admin_get("made-up-token-#{n}")
        expect(response).to have_http_status(:unauthorized)
      end
      admin_get("made-up-token-final")
      expect(response).to have_http_status(:too_many_requests)
    end

    it "leaves public endpoints on their per-IP limits, whatever token is sent" do
      stub_const("Rack::Attack::PUBLIC_READ_THROTTLE_LIMIT", 2)
      token = session_token(first_staff, "sess_synthetic_first")

      2.times { get "/api/v1/public/announcements", headers: office_ip.merge(auth_headers(token)) }
      expect(response).to have_http_status(:ok)
      get "/api/v1/public/announcements", headers: office_ip.merge(auth_headers(token))
      expect(response).to have_http_status(:too_many_requests)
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
