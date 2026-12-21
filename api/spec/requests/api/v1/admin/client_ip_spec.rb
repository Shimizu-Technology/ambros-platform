require "rails_helper"

RSpec.describe "Staff client IP diagnostic", type: :request do
  let(:path) { "/api/v1/admin/me/client_ip" }
  let(:headers) { staff_headers(staff_with_roles!("owner")) }

  before do
    configure_test_clerk_jwks!
    allow(PlatformMode).to receive(:current).and_return("preview")
  end

  it "only returns the Rails address and the admin throttle discriminator" do
    get path, headers: headers.merge("X-Forwarded-For" => "192.0.2.14")
    expect(response.parsed_body).to eq("remote_ip" => "192.0.2.14", "rack_attack_ip" => "192.0.2.14")
    expect(response.headers["Cache-Control"]).to include("no-store")
  end

  it "requires staff authentication" do
    get path
    expect(response).to have_http_status(:unauthorized)
  end

  it "is unavailable in production even to staff" do
    allow(PlatformMode).to receive(:current).and_return("production")
    get path, headers: headers
    expect(response).to have_http_status(:not_found)
  end
end
