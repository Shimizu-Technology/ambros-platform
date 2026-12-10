require "rails_helper"

RSpec.describe HafapassEventsFeed do
  it "does nothing without a base URL (HAFAPASS_API_BASE_URL unset)" do
    transport, requested = fake_hafapass_transport
    result = described_class.new(base_url: nil, http_get: transport).fetch

    expect(result.status).to eq(:disabled)
    expect(requested).to be_empty
  end

  it "reads upcoming events across pages from GET /api/v1/events" do
    transport, requested = fake_hafapass_transport(
      [ 200, hafapass_page([ hafapass_event(id: 1) ], next_page: 2) ],
      [ 200, hafapass_page([ hafapass_event(id: 2) ]) ]
    )
    result = described_class.new(base_url: "https://api.hafapass.example.test", http_get: transport).fetch

    expect(result.status).to eq(:ok)
    expect(result.events.map { |e| e["id"] }).to eq([ 1, 2 ])
    expect(requested).to eq([
      "https://api.hafapass.example.test/api/v1/events?page=1&per_page=50",
      "https://api.hafapass.example.test/api/v1/events?page=2&per_page=50"
    ])
  end

  it "stops at the page cap even if HåfaPass keeps offering more" do
    pages = Array.new(10) { |i| [ 200, hafapass_page([ hafapass_event(id: i + 1) ], next_page: i + 2) ] }
    transport, requested = fake_hafapass_transport(*pages)
    described_class.new(base_url: "https://api.hafapass.example.test", http_get: transport).fetch

    expect(requested.size).to eq(HafapassEventsFeed::MAX_PAGES)
  end

  it "reports an empty feed separately from an outage" do
    expect(hafapass_feed([ 200, hafapass_page([]) ]).fetch.status).to eq(:empty)
  end

  it "treats timeouts, connection errors, non-2xx answers and bad JSON as an outage, never raising" do
    [
      Net::OpenTimeout.new("execution expired"),
      Net::ReadTimeout.new,
      Errno::ECONNREFUSED.new,
      SocketError.new("getaddrinfo"),
      OpenSSL::SSL::SSLError.new("bad cert"),
      [ 503, "Service Unavailable" ],
      [ 200, "<html>maintenance</html>" ],
      [ 200, JSON.generate([ 1, 2 ]) ],
      [ 200, JSON.generate("events" => "nope") ]
    ].each do |answer|
      result = nil
      expect { result = hafapass_feed(answer).fetch }.not_to raise_error
      expect(result.status).to eq(:outage), "#{answer.inspect} gave #{result.status}"
      expect(result.events).to be_empty
    end
  end

  it "skips malformed events but keeps the good ones" do
    bad = [ { "id" => 5 }, { "title" => "No id", "starts_at" => 1.day.from_now.iso8601 }, "junk",
            hafapass_event(id: 6).merge("starts_at" => "not a time"), hafapass_event(id: "../7") ]
    result = hafapass_feed([ 200, hafapass_page(bad + [ hafapass_event(id: 8) ]) ]).fetch

    expect(result.events.map { |e| e["id"] }).to eq([ 8 ])
  end
end

RSpec.describe HafapassConfig do
  it "has no API default in any mode and requires https for the API in production" do
    expect(described_class.api_base_url(env: {})).to be_nil
    expect(described_class.api_base_url(env: { "HAFAPASS_API_BASE_URL" => "https://api.example.test/" })).to eq("https://api.example.test")
    expect(described_class.api_base_url(env: { "PLATFORM_MODE" => "production", "HAFAPASS_API_BASE_URL" => "http://api.example.test" })).to be_nil
  end

  it "treats a base URL with a query string or fragment as unset, keeping origin-only settings" do
    %w[HAFAPASS_API_BASE_URL HAFAPASS_WEB_BASE_URL].each do |key|
      [ "https://h.example.test?x=1", "https://h.example.test/?x=1", "https://h.example.test#frag",
        "https://h.example.test/#", "https://h.example.test?" ].each do |value|
        env = { "PLATFORM_MODE" => "production", key => value }
        expect(described_class.api_base_url(env: env)).to be_nil, "#{key}=#{value}" if key == "HAFAPASS_API_BASE_URL"
        expect(described_class.web_base_url(env: env)).to be_nil, "#{key}=#{value}" if key == "HAFAPASS_WEB_BASE_URL"
      end
      env = { "PLATFORM_MODE" => "production", key => "https://h.example.test/" }
      value = key == "HAFAPASS_API_BASE_URL" ? described_class.api_base_url(env: env) : described_class.web_base_url(env: env)
      expect(value).to eq("https://h.example.test")
    end
  end

  it "defaults the web host outside production only" do
    expect(described_class.web_base_url(env: { "PLATFORM_MODE" => "preview" })).to eq("https://hafapass.shimizu-technology.com")
    expect(described_class.web_base_url(env: { "PLATFORM_MODE" => "production" })).to be_nil
    expect(described_class.web_base_url(env: { "PLATFORM_MODE" => "production", "HAFAPASS_WEB_BASE_URL" => "https://tickets.example.test" }))
      .to eq("https://tickets.example.test")
  end

  it "accepts only https /go/:code links on the HåfaPass host" do
    env = { "PLATFORM_MODE" => "preview" }
    expect(described_class.distribution_link?("https://hafapass.shimizu-technology.com/go/AB12CD34EF", env: env)).to be(true)
    [
      "http://hafapass.shimizu-technology.com/go/AB12CD34EF",
      "https://evil.example.test/go/AB12CD34EF",
      "https://hafapass.shimizu-technology.com.evil.example.test/go/AB12CD34EF",
      "https://user@hafapass.shimizu-technology.com/go/AB12CD34EF",
      "https://hafapass.shimizu-technology.com/events/some-night",
      "https://hafapass.shimizu-technology.com/go/AB12CD34EF/../../x",
      "javascript:alert(1)",
      "not a url"
    ].each do |url|
      expect(described_class.distribution_link?(url, env: env)).to be(false), url
    end
  end

  it "builds the UTM fallback on the HåfaPass event page" do
    expect(described_class.event_url("oak-smoke", env: { "PLATFORM_MODE" => "preview" }))
      .to eq("https://hafapass.shimizu-technology.com/events/oak-smoke?utm_source=current-guam&utm_medium=referral&utm_campaign=this-week")
  end
end
