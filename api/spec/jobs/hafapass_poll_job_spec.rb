require "rails_helper"

# Spec §5: the poller writes unpublished candidates only. It never publishes, never brings back an
# ignored event, never touches a promoted decision, and a HåfaPass outage is logged, not raised.
RSpec.describe HafapassPollJob do
  def run_with(*answers)
    described_class.perform_now(feed: hafapass_feed(*answers))
  end

  it "stores new HåfaPass events as candidate snapshots and publishes nothing" do
    expect {
      run_with([ 200, hafapass_page([ hafapass_event(id: 101), hafapass_event(id: 102) ]) ])
    }.not_to change(CuratedEvent, :count)

    snapshots = ExternalEventSnapshot.order(:external_id)
    expect(snapshots.map { |s| [ s.source, s.external_id, s.status ] })
      .to eq([ %w[hafapass 101 candidate], %w[hafapass 102 candidate] ])
    expect(snapshots.first.starts_at).to be_within(1.second).of(Time.iso8601(hafapass_event(id: 101)["starts_at"]))
    expect(snapshots.first.synced_at).to be_present
  end

  it "keeps only curation fields from the payload (no attendee previews or viewer state)" do
    run_with([ 200, hafapass_page([ hafapass_event(id: 103) ]) ])
    payload = ExternalEventSnapshot.find_by!(external_id: "103").payload_json

    expect(payload).not_to have_key("attendees_preview")
    expect(payload).not_to have_key("organizer")
    expect(payload).not_to have_key("ticket_types")
    expect(payload).to include("title" => "Synthetic HåfaPass Night 103", "organizer_name" => "Synthetic Promoter",
                               "price_from_cents" => 1500)
  end

  it "upserts by (source, external_id): refreshes the payload but never resurrects an ignored row" do
    run_with([ 200, hafapass_page([ hafapass_event(id: 104) ]) ])
    snapshot = ExternalEventSnapshot.find_by!(external_id: "104")
    snapshot.update!(status: "ignored", decided_at: Time.current)

    travel 20.minutes do
      run_with([ 200, hafapass_page([ hafapass_event(id: 104, title: "Renamed night") ]) ])
    end

    expect(ExternalEventSnapshot.where(external_id: "104").count).to eq(1)
    expect(snapshot.reload.status).to eq("ignored")
    expect(snapshot.title).to eq("Renamed night")
  end

  it "never overwrites a promoted decision or its curated event" do
    run_with([ 200, hafapass_page([ hafapass_event(id: 105) ]) ])
    snapshot = ExternalEventSnapshot.find_by!(external_id: "105")
    event = CuratedEvent.create!(slug: "hafapass-promoted-105", title: "Promoted title", site_scope: "current",
                                 timezone: "Pacific/Guam", starts_at: 3.days.from_now, summary: "Promoted",
                                 source_kind: "hafapass", age_gate_21: true,
                                 partner_link_url: "https://hafapass.shimizu-technology.com/go/ABCDEF1234")
    snapshot.update!(status: "promoted", curated_event: event, decided_at: Time.current)

    run_with([ 200, hafapass_page([ hafapass_event(id: 105, title: "Changed upstream") ]) ])

    expect(snapshot.reload.status).to eq("promoted")
    expect(snapshot.curated_event_id).to eq(event.id)
    expect(event.reload.title).to eq("Promoted title")
  end

  it "logs a HåfaPass outage and finishes without raising or touching existing rows" do
    run_with([ 200, hafapass_page([ hafapass_event(id: 106) ]) ])
    before = ExternalEventSnapshot.find_by!(external_id: "106").synced_at
    allow(Rails.logger).to receive(:warn).and_call_original

    [ Net::ReadTimeout.new, [ 502, "Bad Gateway" ], [ 200, "{not json" ] ].each do |answer|
      expect(run_with(answer)).to eq(:outage)
    end

    expect(Rails.logger).to have_received(:warn).with(/\[hafapass_poll\] outage/).exactly(3).times
    expect(ExternalEventSnapshot.find_by!(external_id: "106").synced_at).to eq(before)
  end

  it "does nothing when HAFAPASS_API_BASE_URL is unset" do
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("HAFAPASS_API_BASE_URL").and_return(nil)

    expect(described_class.perform_now).to eq(:disabled)
    expect(ExternalEventSnapshot.count).to eq(0)
  end
end
