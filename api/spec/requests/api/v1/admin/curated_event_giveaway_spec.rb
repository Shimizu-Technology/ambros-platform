require "rails_helper"

# p2.02: the giveaway flag the Current Guam Giveaways filter reads is writable through the
# curated events admin API and comes back in every response.
RSpec.describe "Admin curated event giveaway flag", type: :request do
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }

  before { configure_test_clerk_jwks! }

  def h = staff_headers(marketer).merge("Content-Type" => "application/json")

  it "creates with giveaway true, updates it to false, and returns it from create, update and list" do
    post "/api/v1/admin/curated_events",
         params: { curated_event: { slug: "cg-giveaway-night", title: "Giveaway night", site_scope: "current",
                                    timezone: "Pacific/Guam", starts_at: 3.days.from_now.iso8601, summary: "Spin to win",
                                    source_kind: "curated", giveaway: true, no_alcohol_served: true } }.to_json,
         headers: h
    expect(response).to have_http_status(:created)
    expect(response.parsed_body.dig("curated_event", "giveaway")).to be(true)
    event = CuratedEvent.find_by!(slug: "cg-giveaway-night")
    expect(event.giveaway).to be(true)
    expect(response.parsed_body.fetch("curated_event")).to include("no_alcohol_served" => true)

    get "/api/v1/admin/curated_events", headers: h
    listed = response.parsed_body["curated_events"].find { |e| e["slug"] == "cg-giveaway-night" }
    expect(listed).to include("giveaway" => true, "no_alcohol_served" => true)

    patch "/api/v1/admin/curated_events/#{event.id}", params: { curated_event: { giveaway: false, no_alcohol_served: nil } }.to_json, headers: h
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("curated_event", "giveaway")).to be(false)
    expect(event.reload.giveaway).to be(false)
    expect(event.no_alcohol_served).to be_nil

    get "/api/v1/admin/curated_events", headers: h
    listed = response.parsed_body["curated_events"].find { |e| e["slug"] == "cg-giveaway-night" }
    expect(listed).to include("giveaway" => false, "no_alcohol_served" => nil)

    event.update!(no_alcohol_served: true)
    patch "/api/v1/admin/curated_events/#{event.id}", params: { curated_event: { no_alcohol_served: false } }.to_json, headers: h
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.fetch("curated_event")).to include("no_alcohol_served" => nil)
    expect(event.reload.no_alcohol_served).to be_nil
  end
end
