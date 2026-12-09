require "rails_helper"

RSpec.describe "Rewards QR short link (GET /s/{code})", type: :request do
  let(:token) { RewardQrToken.generate }

  before { stub_env("CURRENT_GUAM_APP_URL" => "https://current.example.test/") }

  it "303s to the Scan tab with the code in the fragment, noindex and no-referrer" do
    get "/s/#{token}"

    expect(response).to have_http_status(:see_other)
    expect(response.headers["Location"]).to eq("https://current.example.test/scan#code=#{token}")
    expect(response.headers["X-Robots-Tag"]).to eq("noindex, nofollow, noarchive")
    expect(response.headers["Referrer-Policy"]).to eq("no-referrer")
    expect(response.headers["Cache-Control"]).to eq("no-store")
    expect(response.body).to be_empty
  end

  it "answers HEAD and a trailing slash the same way, and normalizes the printed form" do
    head "/s/#{token}/"
    expect(response).to have_http_status(:see_other)
    expect(response.headers["Referrer-Policy"]).to eq("no-referrer")

    get "/s/#{RewardQrToken.display(token).downcase}"
    expect(response.headers["Location"]).to eq("https://current.example.test/scan#code=#{token}")
  end

  it "gives every code the same answer, issued or not (no lookup, no existence oracle)" do
    _batch, tokens = create_qr_batch!
    queries = []
    callback = ->(*, payload) { queries << payload[:sql] }
    ActiveSupport::Notifications.subscribed(callback, "sql.active_record") { get "/s/#{tokens[0]}" }
    expect(queries).to be_empty
    issued = response.headers.except("Location", "X-Request-Id", "X-Runtime")
    get "/s/#{token}"
    expect(response.headers.except("Location", "X-Request-Id", "X-Runtime")).to eq(issued)
    expect(response).to have_http_status(:see_other)
  end

  it "drops anything that isn't code-shaped instead of echoing it into the app URL" do
    [ "%3Cscript%3E", "abc%23def", "a" * 80, "%E2%9C%93", "%FF", "%C0%AF", "abc%FFdef" ].each do |raw|
      get "/s/#{raw}"
      expect(response).to have_http_status(:see_other)
      expect(response.headers["Location"]).to eq("https://current.example.test/scan")
    end
  end

  it "keeps the token out of the request log" do
    log = capture_rails_log { get "/s/#{token}" }
    expect(log).to include("/s/[FILTERED] 303")
    expect(log).not_to include(token)
  end

  it "leaves other methods and paths to the router" do
    post "/s/#{token}"
    expect(response).to have_http_status(:not_found)
    get "/s"
    expect(response).to have_http_status(:not_found)
    get "/s/#{token}/extra"
    expect(response).to have_http_status(:not_found)
  end

  it "sends Permissions-Policy camera=() and never appends an empty #code=" do
    get "/s/#{token}"
    expect(response.headers["Permissions-Policy"]).to eq("camera=()")

    [ "-", "---", "%2D%2D" ].each do |raw|
      get "/s/#{raw}"
      expect(response).to have_http_status(:see_other)
      expect(response.headers["Location"]).to eq("https://current.example.test/scan")
    end
  end

  describe "configuration" do
    def call_middleware(env_values, production:, method: "GET")
      middleware = RewardShortLink.new(->(_env) { [ 404, {}, [] ] }, env: env_values, production: -> { production })
      middleware.call(Rack::MockRequest.env_for("/s/#{token}", method: method))
    end

    it "fails closed (503, same headers, no redirect) in production without CURRENT_GUAM_APP_URL" do
      status, headers, body = call_middleware({}, production: true)
      expect(status).to eq(503)
      expect(headers).to include("X-Robots-Tag" => "noindex, nofollow, noarchive", "Referrer-Policy" => "no-referrer",
                                 "Permissions-Policy" => "camera=()")
      expect(headers).not_to have_key("Location")
      expect(body.join).to eq("Rewards scanning is not configured.")

      status, _headers, body = call_middleware({}, production: true, method: "HEAD")
      expect(status).to eq(503)
      expect(body.to_a).to be_empty
    end

    it "requires https in production and allows http only outside it" do
      status, = call_middleware({ "CURRENT_GUAM_APP_URL" => "http://current.example.test" }, production: true)
      expect(status).to eq(503)

      status, headers, = call_middleware({ "CURRENT_GUAM_APP_URL" => "https://current.example.test/" }, production: true)
      expect(status).to eq(303)
      expect(headers["Location"]).to eq("https://current.example.test/scan#code=#{token}")

      status, headers, = call_middleware({ "CURRENT_GUAM_APP_URL" => "http://localhost:5175" }, production: false)
      expect(status).to eq(303)
      expect(headers["Location"]).to start_with("http://localhost:5175/scan#code=")
    end

    it "refuses an app URL with userinfo, a query or a fragment, or a non-http scheme" do
      [
        "https://user:pass@current.example.test",
        "https://user@current.example.test",
        "https://current.example.test/?next=evil",
        "https://current.example.test/?",
        "https://current.example.test/#frag",
        "javascript:alert(1)",
        "ftp://current.example.test",
        "current.example.test",
        "https:///nohost"
      ].each do |value|
        [ true, false ].each do |production|
          status, headers, = call_middleware({ "CURRENT_GUAM_APP_URL" => value }, production: production)
          expect(status).to eq(503), "#{value.inspect} (production: #{production}) got #{status}"
          expect(headers).not_to have_key("Location")
        end
      end
    end

    it "takes the no-code fallback for bad percent syntax and invalid UTF-8 (no exception)" do
      middleware = RewardShortLink.new(->(_env) { [ 404, {}, [] ] }, env: { "CURRENT_GUAM_APP_URL" => "https://current.example.test" },
                                                                    production: -> { true })
      [ "%G1", "%FF", "%C0%AF", "%E2%9C%93" ].each do |raw|
        env = Rack::MockRequest.env_for("/")
        env["PATH_INFO"] = "/s/#{raw}"
        status, headers, = middleware.call(env)
        expect(status).to eq(303), "#{raw} got #{status}"
        expect(headers["Location"]).to eq("https://current.example.test/scan")
      end
    end

    it "uses the local Current Guam app in development when unset" do
      status, headers, = call_middleware({}, production: false)
      expect(status).to eq(303)
      expect(headers["Location"]).to eq("http://localhost:5175/scan#code=#{token}")
    end
  end
end
