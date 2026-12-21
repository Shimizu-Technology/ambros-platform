require "rails_helper"

RSpec.describe "Production throttle store" do
  around do |example|
    previous = Rack::Attack.cache.store
    Rack::Attack.configure_cache!(environment: ActiveSupport::EnvironmentInquirer.new("production"))
    travel_to(Time.utc(2026, 12, 1, 12)) { example.run }
  ensure
    Rack::Attack.cache.store = previous
  end

  it "shares the request and both failure budgets across cache instances on primary Postgres" do
    expect(Rack::Attack.cache.store).to equal(ThrottleCounter)
    other = Rack::Attack::Cache.new(store: ThrottleCounter)
    ip = "192.0.2.100"
    expect(Rack::Attack.cache.count("req/ip:#{ip}", 300)).to eq(1)
    expect(Rack::Attack.admin_auth_failure!(ip)).to eq(1)
    expect(Rack::Attack.resend_webhook_failure!(ip)).to eq(1)
    expect(other.count("req/ip:#{ip}", 300)).to eq(2)
    expect(other.count("admin_auth_failures:#{ip}", Rack::Attack::ADMIN_AUTH_FAILURE_PERIOD.to_i)).to eq(2)
    expect(other.count("resend_webhook_failures:#{ip}", Rack::Attack::RESEND_WEBHOOK_FAILURE_PERIOD.to_i)).to eq(2)
    expect(ThrottleCounter.pluck(:id).join).not_to include(ip)
  end

  it "prunes only expired windows" do
    Rack::Attack.cache.count("short", 1)
    Rack::Attack.cache.count("long", 1.day.to_i)
    travel 3.seconds
    expect { ThrottleCounter.prune_expired }.to change(ThrottleCounter, :count).by(-1)
    expect(Rack::Attack.cache.count("short", 1)).to eq(1)
    expect(Rack::Attack.cache.count("long", 1.day.to_i)).to eq(2)
  end
end
