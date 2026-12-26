require "rails_helper"

# p2.02: Current Guam's This Week feed and counted partner links. The public feed reads
# curated_events only, so polled HåfaPass candidates never render, whatever HåfaPass is doing.
RSpec.describe "Current Guam This Week public API", type: :request do
  let(:go_link) { "https://hafapass.shimizu-technology.com/go/AB12CD34EF" }

  def curated!(slug, **attrs)
    CuratedEvent.create!({ slug: slug, title: slug.titleize, site_scope: "current", timezone: "Pacific/Guam",
                           starts_at: 2.days.from_now, summary: "Synthetic", source_kind: "curated" }.merge(attrs))
  end

  # This spec's own rows only (CI seeds sample events too).
  def feed_slugs
    get "/api/v1/public/current_events"
    expect(response).to have_http_status(:ok)
    response.parsed_body["events"].map { |e| e["slug"] }.select { |slug| slug.start_with?("cg-", "ambros-", "uncurated") }
  end

  def stub_platform_mode(mode)
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("PLATFORM_MODE").and_return(mode)
  end

  describe "GET /api/v1/public/current_events" do
    let!(:internal) { curated!("cg-internal-night", giveaway: true) }
    let!(:promoted) { curated!("cg-promoted-hafapass", source_kind: "hafapass", age_gate_21: true, partner_link_url: go_link) }
    let!(:golf) do
      curated!("cg-golf", source_kind: "hafagolf", age_gate_21: true, partner_link_url: "https://golf.shimizu-technology.com")
    end
    let!(:ambros_only) { curated!("ambros-only-event", site_scope: "ambros") }
    let!(:inactive) { curated!("cg-inactive", active: false) }

    before do
      described_feed = hafapass_feed([ 200, hafapass_page([ hafapass_event(id: 900, slug: "uncurated-candidate", title: "Uncurated Candidate") ]) ])
      HafapassPollJob.perform_now(feed: described_feed)
    end

    it "serves promoted HåfaPass, HafaGolf and internal curated events, never uncurated candidates" do
      expect(ExternalEventSnapshot.candidates.count).to eq(1)
      slugs = feed_slugs

      expect(slugs).to contain_exactly("cg-internal-night", "cg-promoted-hafapass", "cg-golf")
      expect(response.body).not_to include("Uncurated Candidate")
      events = response.parsed_body["events"].index_by { |e| e["slug"] }
      expect(events["cg-internal-night"]).to include("source_kind" => "curated", "giveaway" => true, "outbound_path" => nil)
      expect(events["cg-promoted-hafapass"]).to include("source_kind" => "hafapass", "age_gate_21" => true,
                                                        "outbound_path" => "/api/v1/public/outbound/events/#{promoted.id}")
      expect(events["cg-golf"]["outbound_path"]).to eq("/api/v1/public/outbound/events/#{golf.id}")
      # The raw partner URL isn't in the feed: links go through the click counter.
      expect(response.body).not_to include(go_link)
    end

    it "keeps serving the same curated events when HåfaPass is down or empty" do
      baseline = feed_slugs
      HafapassPollJob.perform_now(feed: hafapass_feed(Net::ReadTimeout.new))
      expect(feed_slugs).to eq(baseline)
      HafapassPollJob.perform_now(feed: hafapass_feed([ 200, hafapass_page([]) ]))
      expect(feed_slugs).to eq(baseline)
    end

    it "never reads external_event_snapshots" do
      snapshot_reads = capture_queries(matching: "external_event_snapshots") do
        get "/api/v1/public/current_events"
      end
      expect(snapshot_reads).to be_empty
    end

    it "sends the event photo under its slot rule and the ticket price (slice W4)" do
      photo = MediaAsset.create!(object_key: "events/cg-w4-open.jpg", public_url: "https://media.shimizu-technology.com/events/cg-w4-open.jpg",
                                 alt_text: "Crowd at a synthetic beach concert", license_status: "ambros_official",
                                 depicts_alcohol_or_tobacco: false, needs_supplier_clearance: false, usage_scope: "open_corporate")
      internal.update!(media: photo, price_from_cents: 1500, no_alcohol_served: true)

      get "/api/v1/public/current_events"
      row = response.parsed_body["events"].find { |e| e["slug"] == "cg-internal-night" }
      expect(row["media"]).to eq("url" => photo.public_url, "alt_text" => "Crowd at a synthetic beach concert")
      expect(row).to include("price_from_cents" => 1500, "no_alcohol_served" => true, "image_url" => photo.public_url, "image_alt" => photo.alt_text)
      expect(response.parsed_body["events"].find { |e| e["slug"] == "cg-golf" }).to include("media" => nil, "price_from_cents" => nil, "no_alcohol_served" => nil)

      # A photo whose flags changed after it was attached stops showing.
      photo.update_columns(shows_minors: true)
      get "/api/v1/public/current_events"
      expect(response.parsed_body["events"].find { |e| e["slug"] == "cg-internal-night" })
        .to include("media" => nil, "image_url" => nil, "image_alt" => nil)
    end

    def photo!(key, **attrs)
      MediaAsset.create!({ object_key: "events/#{key}.jpg", public_url: "https://media.shimizu-technology.com/events/#{key}.jpg",
                           alt_text: "Synthetic #{key}", license_status: "ambros_official", depicts_alcohol_or_tobacco: false,
                           needs_supplier_clearance: false, usage_scope: "open_corporate" }.merge(attrs))
    end

    it "omits both the photo and its alt text when there is no media URL" do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with("MEDIA_CDN_BASE_URL").and_return(nil)
      internal.update!(media: photo!("cg-no-url", public_url: nil))

      get "/api/v1/public/current_events"
      row = response.parsed_body.fetch("events").find { |event| event["slug"] == internal.slug }
      expect(row).to include("media" => nil, "image_url" => nil, "image_alt" => nil)
    end

    def feed_media(slug)
      get "/api/v1/public/current_events"
      response.parsed_body["events"].find { |e| e["slug"] == slug }["media"]
    end

    it "uses the 21+ photo rule only on 21+ events" do
      alcohol = photo!("cg-w4-pour", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true, license_status: "licensed")
      promoted.update!(media: alcohol)
      expect(feed_media("cg-promoted-hafapass")).to include("url" => alcohol.public_url)

      # The same photo on an all-ages event (written around the model) never shows.
      internal.update_columns(media_id: alcohol.id)
      expect(feed_media("cg-internal-night")).to be_nil
    end

    it "drops photos production can't serve: needs rights, placeholder, or supplier clearance pending" do
      rows = {
        "cg-internal-night" => photo!("cg-w4-rights", license_status: "needs_rights"),
        "cg-promoted-hafapass" => photo!("cg-w4-placeholder", license_status: "placeholder"),
        "cg-golf" => photo!("cg-w4-supplier", needs_supplier_clearance: true)
      }
      rows.each { |slug, asset| CuratedEvent.find_by!(slug: slug).update_columns(media_id: asset.id) }
      rows.each_key { |slug| expect(feed_media(slug)).to be_present, "#{slug} shows in preview" }

      stub_platform_mode("production")
      rows.each_key { |slug| expect(feed_media(slug)).to be_nil, "#{slug} hidden in production" }
    end

    it "refuses is_sample fallback rows in production mode" do
      sample = curated!("cg-sample-golf", source_kind: "hafagolf", is_sample: true,
                                          partner_link_url: "https://golf.shimizu-technology.com")
      expect(feed_slugs).to include("cg-sample-golf")

      stub_platform_mode("production")
      expect(feed_slugs).not_to include("cg-sample-golf")
      get "/api/v1/public/outbound/events/#{sample.id}"
      expect(response).to have_http_status(:not_found)
    end
  end

  describe "GET /api/v1/public/outbound/events/:id" do
    let!(:promoted) { curated!("cg-out-hafapass", source_kind: "hafapass", age_gate_21: true, partner_link_url: go_link) }
    let!(:golf) do
      curated!("cg-out-golf", source_kind: "hafagolf", partner_link_url: "https://golf.shimizu-technology.com")
    end

    it "records a click with no personal data and redirects to the stored partner link" do
      expect {
        get "/api/v1/public/outbound/events/#{promoted.id}",
            headers: { "REMOTE_ADDR" => "198.51.100.23", "User-Agent" => "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148" }
      }.to change(OutboundClick, :count).by(1)

      expect(response).to have_http_status(:found)
      expect(response.headers["Location"]).to eq(go_link)
      expect(response.headers["Cache-Control"]).to include("no-store")
      click = OutboundClick.last
      expect(click).to have_attributes(target_type: "CuratedEvent", target_id: promoted.id, destination_url: go_link)
      expect(click.anonymized_bucket).to match(/\A\d{4}-\d{2}-\d{2}T\d{2}\|phone\z/)
      expect(OutboundClick.column_names).to contain_exactly("id", "target_type", "target_id", "destination_url", "clicked_at", "anonymized_bucket")
      expect(click.attributes.values.join(" ")).not_to include("198.51.100.23")

      get "/api/v1/public/outbound/events/#{golf.id}"
      expect(response.headers["Location"]).to eq("https://golf.shimizu-technology.com")
    end

    it "is never an open redirect: only the event id is read, and only its stored partner link is used" do
      get "/api/v1/public/outbound/events/#{promoted.id}", params: { url: "https://evil.example.test", to: "https://evil.example.test" }
      expect(response.headers["Location"]).to eq(go_link)

      # A row written around the model validations still can't redirect off the partner host.
      promoted.update_column(:partner_link_url, "https://evil.example.test/go/AB12CD34EF")
      expect { get "/api/v1/public/outbound/events/#{promoted.id}" }.not_to change(OutboundClick, :count)
      expect(response).to have_http_status(:not_found)
    end

    it "answers 404 for internal events, other sites, inactive events and malformed ids" do
      internal = curated!("cg-out-internal")
      ambros = curated!("ambros-out", site_scope: "ambros", source_kind: "hafagolf", partner_link_url: "https://golf.shimizu-technology.com")
      inactive = curated!("cg-out-inactive", source_kind: "hafagolf", active: false, partner_link_url: "https://golf.shimizu-technology.com")

      [ internal.id, ambros.id, inactive.id, "#{promoted.id}abc", "0", "-1", "999999999" ].each do |id|
        get "/api/v1/public/outbound/events/#{id}"
        expect(response).to have_http_status(:not_found), "id #{id}: #{response.status}"
      end
      expect(OutboundClick.count).to eq(0)
    end

    context "rate limiting" do
      around do |example|
        original_store = Rack::Attack.cache.store
        Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
        example.run
      ensure
        Rack::Attack.cache.store = original_store
      end

      it "caps counted clicks per IP like the other public endpoints" do
        stub_const("Rack::Attack::OUTBOUND_CLICK_THROTTLE_LIMIT", 3)
        ip = { "REMOTE_ADDR" => "203.0.113.90" }
        3.times do
          get "/api/v1/public/outbound/events/#{promoted.id}", headers: ip
          expect(response).to have_http_status(:found)
        end
        get "/api/v1/public/outbound/events/#{promoted.id}", headers: ip
        expect(response).to have_http_status(:too_many_requests)
        expect(OutboundClick.count).to eq(3)
      end
    end
  end

  describe "CuratedEvent partner links" do
    it "keeps HåfaPass events on the HåfaPass host and HafaGolf events on HafaGolf" do
      bad_hafapass = CuratedEvent.new(slug: "bad-hp", title: "Bad", site_scope: "current", starts_at: 1.day.from_now,
                                      summary: "x", source_kind: "hafapass", partner_link_url: "https://evil.example.test/go/ABCD1234")
      bad_golf = CuratedEvent.new(slug: "bad-golf", title: "Bad", site_scope: "current", starts_at: 1.day.from_now,
                                  summary: "x", source_kind: "hafagolf", partner_link_url: "https://hafapass.shimizu-technology.com/go/ABCD1234")
      curated = CuratedEvent.new(slug: "ok-curated", title: "Ok", site_scope: "current", starts_at: 1.day.from_now,
                                 summary: "x", source_kind: "curated", partner_link_url: "https://example.test/anything")

      expect(bad_hafapass).not_to be_valid
      expect(bad_hafapass.errors[:partner_link_url].join).to include("hafapass.shimizu-technology.com")
      expect(bad_golf).not_to be_valid
      expect(curated).to be_valid
    end
  end
end
