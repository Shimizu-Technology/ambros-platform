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

  it "counts locally during a pool timeout and reports once per minute across all keys" do
    stub_const("ThrottleCounter::FALLBACK", ActiveSupport::Cache::MemoryStore.new)
    allow(ThrottleCounter).to receive(:upsert).and_raise(ActiveRecord::ConnectionTimeoutError, "private host")
    allow(Rails.logger).to receive(:error)
    allow(Sentry).to receive(:initialized?).and_return(true)
    allow(Sentry).to receive(:capture_message)

    expect(Rack::Attack.cache.count("req/ip:192.0.2.1", 300)).to eq(1)
    expect(Rack::Attack.cache.count("req/ip:192.0.2.1", 300)).to eq(2)
    expect(Rack::Attack.admin_auth_failure!("192.0.2.1")).to eq(1)
    expect(Rack::Attack.resend_webhook_failure!("192.0.2.1")).to eq(1)
    message = "[ThrottleCounter] Using process-local counters (ActiveRecord::ConnectionTimeoutError)"
    expect(Rails.logger).to have_received(:error).with(message).once
    expect(Sentry).to have_received(:capture_message).with(message, level: :error).once

    travel 61.seconds
    expect(Rack::Attack.cache.count("req/ip:192.0.2.1", 300)).to eq(3)
    expect(Sentry).to have_received(:capture_message).twice
    allow(ThrottleCounter).to receive(:upsert).and_call_original
    expect { Rack::Attack.cache.count("req/ip:192.0.2.1", 300) }.to change(ThrottleCounter, :count).by(1)
  end

  it "expires local counts even when the database driver and error reporting both fail" do
    stub_const("ThrottleCounter::FALLBACK", ActiveSupport::Cache::MemoryStore.new)
    allow(ThrottleCounter).to receive(:upsert).and_raise(PG::ConnectionBad)
    allow(Sentry).to receive(:initialized?).and_return(true)
    allow(Sentry).to receive(:capture_message).and_raise("reporting unavailable")

    expect(ThrottleCounter.increment("short", 1, expires_in: 2)).to eq(1)
    expect(ThrottleCounter.increment("short", 1, expires_in: 2)).to eq(2)
    travel 3.seconds
    expect(ThrottleCounter.increment("short", 1, expires_in: 2)).to eq(1)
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
