require "rails_helper"

RSpec.describe "GET /api/v1/health", type: :request do
  it "returns 200 OK with expected JSON, required security headers, and zero PII/secrets" do
    get "/api/v1/health"

    expect(response).to have_http_status(:ok)
    expect(response.headers["X-Robots-Tag"]).to eq("noindex")
    expect(response.headers["Permissions-Policy"]).to eq("camera=()")

    body = JSON.parse(response.body)
    expect(body.keys).to contain_exactly("status", "platform_mode", "timestamp")
    expect(body["status"]).to eq("ok")
    expect(body["platform_mode"]).to be_present
    expect { Time.iso8601(body["timestamp"]) }.not_to raise_error

    serialized = response.body.downcase
    %w[secret password token email phone key database_url].each do |forbidden|
      expect(serialized).not_to include(forbidden)
    end
  end
end

# The frequent liveness check (Render and the 5-minute uptime monitor): it must never touch the
# database, or polling it would keep Neon awake (PRODUCTION_RUNTIME_AND_COST_GUIDE §3).
RSpec.describe "GET /up and GET /api/v1/health", type: :request do
  it "answer 200 without a single database query" do
    queries = []
    callback = ->(*, payload) { queries << payload[:sql] unless payload[:name] == "SCHEMA" }
    ActiveSupport::Notifications.subscribed(callback, "sql.active_record") do
      get "/up"
      expect(response).to have_http_status(:ok)
      get "/api/v1/health"
      expect(response).to have_http_status(:ok)
    end
    expect(queries).to eq([])
  end
end

# D-25: the deep check, polled at most hourly. Request specs run in a transaction, so the process rows
# made here roll back.
RSpec.describe "GET /up/deep", type: :request do
  def beat!(*kinds, at: Time.current)
    kinds.each do |kind|
      SolidQueue::Process.create!(kind: kind, pid: 1, hostname: "spec", name: "spec-#{kind}-#{SecureRandom.hex(3)}",
                                  last_heartbeat_at: at)
    end
  end

  before do
    SolidQueue::Process.delete_all
    DebounceToken.write!(JobHealthCheck::LAST_OK_KEY, 5.minutes.ago.utc.iso8601)
  end

  def body = JSON.parse(response.body)

  it "is 200 with ok per check when the database answers and the queue's worker, dispatcher and scheduler beat" do
    beat!("Worker", "Dispatcher", "Scheduler", "Supervisor")
    get "/up/deep"

    expect(response).to have_http_status(:ok)
    expect(body).to eq("status" => "ok", "checks" => { "database" => "ok", "queue" => "ok", "job_health" => "ok" })
    expect(response.headers["Cache-Control"]).to include("no-store")
  end

  it "is 503 when a queue part has no heartbeat within the alive threshold" do
    beat!("Worker", "Dispatcher")
    beat!("Scheduler", at: (SolidQueue.process_alive_threshold + 1.minute).ago)
    get "/up/deep"

    expect(response).to have_http_status(:service_unavailable)
    expect(body).to eq("status" => "fail", "checks" => { "database" => "ok", "queue" => "fail", "job_health" => "ok" })
  end

  it "is 503 with only ok/fail words when the database errors, never the error text, and tries nothing else" do
    beat!("Worker", "Dispatcher", "Scheduler")
    allow(ActiveRecord::Base.connection).to receive(:select_value).and_call_original
    allow(ActiveRecord::Base.connection).to receive(:select_value).with("SELECT 1")
                                                                 .and_raise(ActiveRecord::ConnectionNotEstablished, "host db.internal refused")
    allow(SolidQueue::Process).to receive(:where).and_call_original
    allow(JobHealthCheck).to receive(:healthy?).and_call_original
    get "/up/deep"

    expect(response).to have_http_status(:service_unavailable)
    expect(body).to eq("status" => "fail", "checks" => { "database" => "fail", "queue" => "fail", "job_health" => "fail" })
    expect(response.body).not_to include("db.internal")
    expect(SolidQueue::Process).not_to have_received(:where)
    expect(JobHealthCheck).not_to have_received(:healthy?)
  end

  it "is 503 when the job health check hasn't finished cleanly in 45 minutes" do
    beat!("Worker", "Dispatcher", "Scheduler")
    DebounceToken.write!(JobHealthCheck::LAST_OK_KEY, 46.minutes.ago.utc.iso8601)
    get "/up/deep"

    expect(response).to have_http_status(:service_unavailable)
    expect(body["checks"]).to eq("database" => "ok", "queue" => "ok", "job_health" => "fail")
  end

  describe "its own throttle" do
    around do |example|
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      example.run
    ensure
      Rack::Attack.cache.store = original_store
    end

    it "returns the database failure JSON and still throttles when counter writes fail" do
      Rack::Attack.cache.store = ThrottleCounter
      stub_const("ThrottleCounter::FALLBACK", ActiveSupport::Cache::MemoryStore.new)
      stub_const("Rack::Attack::DEEP_HEALTH_THROTTLE_LIMIT", 1)
      allow(ThrottleCounter).to receive(:upsert).and_raise(PG::ConnectionBad)
      allow(ActiveRecord::Base.connection).to receive(:select_value).and_call_original
      allow(ActiveRecord::Base.connection).to receive(:select_value).with("SELECT 1")
                                                                   .and_raise(ActiveRecord::ConnectionNotEstablished)

      freeze_time do
        get "/up/deep"
        expect(response).to have_http_status(:service_unavailable)
        expect(body).to eq("status" => "fail", "checks" => { "database" => "fail", "queue" => "fail", "job_health" => "fail" })
        get "/up/deep"
        expect(response).to have_http_status(:too_many_requests)
      end
    end

    it "allows an hourly monitor and a few checks by hand, and refuses more from one IP" do
      expect(Rack::Attack.throttles.fetch("health/deep/ip").period).to eq(1.hour)
      stub_const("Rack::Attack::DEEP_HEALTH_THROTTLE_LIMIT", 3)
      beat!("Worker", "Dispatcher", "Scheduler")
      3.times do
        get "/up/deep", headers: { "REMOTE_ADDR" => "203.0.113.80" }
        expect(response).to have_http_status(:ok)
      end
      get "/up/deep", headers: { "REMOTE_ADDR" => "203.0.113.80" }
      expect(response).to have_http_status(:too_many_requests)
      get "/up/deep", headers: { "REMOTE_ADDR" => "203.0.113.81" }
      expect(response).to have_http_status(:ok)
    end

    it "counts a format suffix or trailing slash as the same path, so they can't step around it" do
      stub_const("Rack::Attack::DEEP_HEALTH_THROTTLE_LIMIT", 3)
      beat!("Worker", "Dispatcher", "Scheduler")
      ip = { "REMOTE_ADDR" => "203.0.113.82" }
      # The route takes no format: a suffix is a 404 that never reaches the database.
      get "/up/deep.json", headers: ip
      expect(response).to have_http_status(:not_found)
      get "/up/deep.xml", headers: ip
      get "/up/deep/", headers: ip
      %w[/up/deep /up/deep.json /up/deep.xml /up/deep/].each do |path|
        get path, headers: ip
        expect(response).to have_http_status(:too_many_requests), "#{path} wasn't throttled"
      end
    end
  end
end
