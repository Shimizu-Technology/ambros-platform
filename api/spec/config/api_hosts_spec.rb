require "spec_helper"
require_relative "../../config/api_hosts"

RSpec.describe ApiHosts do
  it "only adds the preview host in preview mode" do
    env = { "ALLOWED_API_HOSTS" => "api.example.test, api2.example.test, " }
    expect(described_class.allowed(env: env.merge("PLATFORM_MODE" => "production"))).to eq(%w[api.example.test api2.example.test])
    expect(described_class.allowed(env: env.merge("PLATFORM_MODE" => "preview"))).to eq(
      %w[ambros-api.shimizu-technology.com api.example.test api2.example.test]
    )
  end

  it "never disables host authorization with an empty production list" do
    expect { described_class.allowed(env: { "PLATFORM_MODE" => "production" }) }.to raise_error(ArgumentError, /ALLOWED_API_HOSTS/)
  end
end
