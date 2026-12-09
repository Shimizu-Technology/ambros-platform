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

  it "never throttles the health checks" do
    stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 1)

    3.times do
      get "/up", headers: office_ip
      expect(response).not_to have_http_status(:too_many_requests)
    end
  end
end
