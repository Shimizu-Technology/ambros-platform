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
