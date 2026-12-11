require "rails_helper"

# p2.02: the Current Guam curation queue and click counts, all under `current.events`.
RSpec.describe "Admin HåfaPass curation queue and outbound clicks", type: :request do
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }
  let!(:viewer) { staff_with_roles!(custom_role!("CG events viewer", "current.events" => "view")) }
  let!(:owner) { staff_with_roles!("owner") }
  let(:go_link) { "https://hafapass.shimizu-technology.com/go/AB12CD34EF" }

  before do
    configure_test_clerk_jwks!
    HafapassPollJob.perform_now(feed: hafapass_feed([ 200, hafapass_page([
      hafapass_event(id: 501, slug: "oak-smoke-night", title: "Oak & Smoke Night"),
      hafapass_event(id: 502, slug: "family-fiesta", title: "Family Fiesta", age_restriction: "all_ages"),
      hafapass_event(id: 503, slug: "late-show", title: "Late Show")
    ]) ]))
  end

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")
  def snapshot(external_id) = ExternalEventSnapshot.find_by!(external_id: external_id.to_s)

  def promote(user, external_id, **params)
    post "/api/v1/admin/event_candidates/#{snapshot(external_id).id}/promote", params: params.to_json, headers: h(user)
  end

  it "lists candidates with feed status for anyone who can view current.events" do
    [ marketer, viewer ].each do |user|
      get "/api/v1/admin/event_candidates", headers: h(user)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["event_candidates"].map { |c| c["title"] }).to eq([ "Oak & Smoke Night", "Family Fiesta", "Late Show" ])
      expect(body["counts"]).to eq("candidate" => 3)
      expect(body["feed"]).to include("web_base_url" => "https://hafapass.shimizu-technology.com")
      expect(body["feed"]["last_synced_at"]).to be_present
      expect(body["can_manage"]).to eq(user == marketer)
    end
  end

  it "promotes a candidate with a pasted /go/:code link into a current hafapass curated event and audits it" do
    expect { promote(marketer, 501, partner_link_url: go_link, giveaway: true) }
      .to change(CuratedEvent, :count).by(1).and change(AuditLog, :count).by(1)

    expect(response).to have_http_status(:created)
    event = CuratedEvent.find(response.parsed_body.dig("curated_event", "id"))
    expect(event).to have_attributes(
      slug: "hafapass-oak-smoke-night-#{snapshot(501).id}", title: "Oak & Smoke Night", site_scope: "current", source_kind: "hafapass",
      partner_link_url: go_link, age_gate_21: true, giveaway: true, is_sample: false, active: true, venue: "Synthetic Hall, Tumon",
      price_from_cents: 1500
    )
    expect(snapshot(501)).to have_attributes(status: "promoted", curated_event_id: event.id, decided_by_staff_user_id: marketer.id)
    log = AuditLog.order(:id).last
    expect(log).to have_attributes(action: "event_candidate.promoted", target_type: "ExternalEventSnapshot",
                                   target_id: snapshot(501).id.to_s, actor_staff_user_id: marketer.id)
    expect(log.metadata_json).to include("curated_event_id" => event.id, "link_kind" => "distribution_link")

    get "/api/v1/public/current_events"
    row = response.parsed_body["events"].find { |e| e["slug"] == "hafapass-oak-smoke-night-#{snapshot(501).id}" }
    # Slice W4: the lowest ticket price travels with the promoted event.
    expect(row).to include("price_from_cents" => 1500)
  end

  it "keeps zero and ordinary prices, and drops one too big for the column instead of failing the promote" do
    { 501 => 0, 502 => 1500, 503 => 2_147_483_648 }.each do |external_id, cents|
      snap = snapshot(external_id)
      snap.update_columns(payload_json: snap.payload.merge("price_from_cents" => cents))
    end
    expected = { 501 => 0, 502 => 1500, 503 => nil }
    expected.each do |external_id, cents|
      promote(marketer, external_id)
      expect(response).to have_http_status(:created), response.body
      expect(CuratedEvent.find(response.parsed_body.dig("curated_event", "id")).price_from_cents).to eq(cents)
    end
  end

  it "falls back to the HåfaPass event page with UTM tags and carries over the age marking" do
    promote(marketer, 502)
    expect(response).to have_http_status(:created)
    event = CuratedEvent.find(response.parsed_body.dig("curated_event", "id"))
    expect(event.partner_link_url).to eq(
      "https://hafapass.shimizu-technology.com/events/family-fiesta?utm_source=current-guam&utm_medium=referral&utm_campaign=this-week"
    )
    expect(event.age_gate_21).to be(false)

    promote(marketer, 503, age_gate_21: false)
    expect(CuratedEvent.find(response.parsed_body.dig("curated_event", "id")).age_gate_21).to be(true)
  end

  it "refuses a pasted link that isn't a HåfaPass /go/ link, publishing nothing" do
    [ "https://evil.example.test/go/AB12CD34EF", "https://hafapass.shimizu-technology.com/events/x", "http://hafapass.shimizu-technology.com/go/AB12CD34EF" ].each do |url|
      expect { promote(marketer, 501, partner_link_url: url) }.not_to change(CuratedEvent, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invalid_partner_link")
    end
    expect(snapshot(501).status).to eq("candidate")
  end

  it "counts per status over the same recent window as the list" do
    ExternalEventSnapshot.where.not(external_id: "502").delete_all
    snapshot(502).update_columns(starts_at: 3.days.ago)

    get "/api/v1/admin/event_candidates", headers: h(marketer)
    expect(response.parsed_body["event_candidates"]).to be_empty
    expect(response.parsed_body["counts"]).to eq({})
  end

  it "gives events whose slugs share a long prefix distinct slugs, even when promoted at the same time" do
    prefix = "a-very-long-synthetic-hafapass-event-slug-that-runs-past-the-cut-off-point"
    HafapassPollJob.perform_now(feed: hafapass_feed([ 200, hafapass_page([
      hafapass_event(id: 601, slug: "#{prefix}-friday"), hafapass_event(id: 602, slug: "#{prefix}-saturday")
    ]) ]))
    # Neither promotion sees the other's row yet, as when two staff promote in the same instant.
    allow(CuratedEvent).to receive(:exists?).and_return(false)

    promote(marketer, 601)
    expect(response).to have_http_status(:created)
    first = response.parsed_body.dig("curated_event", "slug")
    promote(marketer, 602)
    expect(response).to have_http_status(:created)
    second = response.parsed_body.dig("curated_event", "slug")

    expect(first).not_to eq(second)
    expect([ first, second ]).to eq([ "hafapass-#{prefix.first(64)}-#{snapshot(601).id}", "hafapass-#{prefix.first(64)}-#{snapshot(602).id}" ])
  end

  it "ignores a candidate (audited), and a decided event can't be decided again" do
    post "/api/v1/admin/event_candidates/#{snapshot(503).id}/ignore", headers: h(marketer)
    expect(response).to have_http_status(:ok)
    expect(snapshot(503).status).to eq("ignored")
    expect(AuditLog.order(:id).last).to have_attributes(action: "event_candidate.ignored", actor_staff_user_id: marketer.id)

    promote(marketer, 503)
    expect(response).to have_http_status(:conflict)
    promote(marketer, 501, partner_link_url: go_link)
    post "/api/v1/admin/event_candidates/#{snapshot(501).id}/ignore", headers: h(marketer)
    expect(response).to have_http_status(:conflict)
    expect(snapshot(501).status).to eq("promoted")

    # The next poll keeps both decisions.
    HafapassPollJob.perform_now(feed: hafapass_feed([ 200, hafapass_page([ hafapass_event(id: 501), hafapass_event(id: 503) ]) ]))
    expect([ snapshot(501).status, snapshot(503).status ]).to eq(%w[promoted ignored])
  end

  it "shows click counts per partner event" do
    promote(marketer, 501, partner_link_url: go_link)
    event_id = response.parsed_body.dig("curated_event", "id")
    golf = CuratedEvent.create!(slug: "cg-golf-clicks", title: "Golf", site_scope: "current", starts_at: 3.days.from_now,
                                summary: "x", source_kind: "hafagolf", partner_link_url: "https://golf.shimizu-technology.com")
    2.times { get "/api/v1/public/outbound/events/#{event_id}" }
    get "/api/v1/public/outbound/events/#{golf.id}"

    [ marketer, viewer ].each do |user|
      get "/api/v1/admin/outbound_clicks", headers: h(user)
      expect(response).to have_http_status(:ok)
      rows = response.parsed_body["outbound_clicks"].index_by { |r| r["curated_event_id"] }
      expect(rows[event_id]).to include("clicks_total" => 2, "clicks_last_7_days" => 2, "source_kind" => "hafapass")
      expect(rows[golf.id]).to include("clicks_total" => 1, "source_kind" => "hafagolf")
      expect(rows[event_id]["last_clicked_at"]).to be_present
    end
  end

  describe "authorization" do
    let(:denied) do
      {
        "hr" => staff_with_roles!("hr"),
        "island-manager" => staff_with_roles!([ "island-manager", { branch: Branch.first || Branch.create!(slug: "spec-guam", name: "Spec Guam", territory_code: "GU", timezone: "Pacific/Guam") } ]),
        "pickup-staff" => staff_with_roles!("pickup-staff"),
        "inquiries-desk" => staff_with_roles!("inquiries-desk"),
        "ambros-site-editor" => staff_with_roles!("ambros-site-editor"),
        "no role" => staff_with_roles!
      }
    end

    it "answers 403 on every new admin endpoint for roles without current.events" do
      id = snapshot(501).id
      denied.each do |label, user|
        [
          [ :get, "/api/v1/admin/event_candidates" ],
          [ :post, "/api/v1/admin/event_candidates/#{id}/promote" ],
          [ :post, "/api/v1/admin/event_candidates/#{id}/ignore" ],
          [ :get, "/api/v1/admin/outbound_clicks" ]
        ].each do |verb, path|
          send(verb, path, headers: h(user), params: verb == :post ? { partner_link_url: go_link }.to_json : nil)
          expect(response).to have_http_status(:forbidden), "#{label} #{verb} #{path}: #{response.status}"
        end
      end
      expect(snapshot(501).status).to eq("candidate")
      expect(CuratedEvent.where(source_kind: "hafapass")).to be_empty
    end

    it "lets view-only staff read the queue and counts but never promote or ignore" do
      promote(viewer, 501, partner_link_url: go_link)
      expect(response).to have_http_status(:forbidden)
      post "/api/v1/admin/event_candidates/#{snapshot(502).id}/ignore", headers: h(viewer)
      expect(response).to have_http_status(:forbidden)
      expect(ExternalEventSnapshot.candidates.count).to eq(3)
    end

    it "requires a staff session" do
      get "/api/v1/admin/event_candidates"
      expect(response).to have_http_status(:unauthorized)
      promote(owner, 501, partner_link_url: go_link)
      expect(response).to have_http_status(:created)
    end
  end
end
