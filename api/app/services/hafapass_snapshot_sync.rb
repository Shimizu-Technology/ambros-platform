# Writes a HåfaPass feed into external_event_snapshots (spec §5). One upsert keyed by
# (source, external_id): new events arrive as `candidate`; an existing row only gets its payload,
# start time and synced_at refreshed. Its status is never written here, so an ignored event stays
# ignored and a promoted decision (and its curated event) is never touched. Nothing here publishes.
class HafapassSnapshotSync
  SOURCE = "hafapass".freeze
  # Only what curation needs. HåfaPass's list also carries attendee previews, viewer state and
  # ticket inventory; none of that is stored here.
  PAYLOAD_KEYS = %w[
    id slug title short_description description starts_at ends_at doors_open_at timezone
    venue_name venue_city category category_label age_restriction status is_featured purchasable
  ].freeze

  def self.call(events, at: Time.current)
    new(events, at: at).call
  end

  def initialize(events, at:)
    @events = events
    @at = at
  end

  def call
    rows = @events.uniq { |event| event["id"].to_s }.map do |event|
      {
        source: SOURCE,
        external_id: event["id"].to_s,
        payload_json: payload_for(event),
        synced_at: @at,
        starts_at: Time.iso8601(event["starts_at"].to_s),
        status: "candidate",
        created_at: @at,
        updated_at: @at
      }
    end
    return 0 if rows.empty?

    ExternalEventSnapshot.upsert_all(
      rows,
      unique_by: %i[source external_id],
      on_duplicate: Arel.sql(
        "payload_json = EXCLUDED.payload_json, synced_at = EXCLUDED.synced_at, " \
        "starts_at = EXCLUDED.starts_at, updated_at = EXCLUDED.updated_at"
      ),
      record_timestamps: false
    )
    rows.size
  end

  private

  def payload_for(event)
    payload = event.slice(*PAYLOAD_KEYS)
    organizer = event["organizer"]
    payload["organizer_name"] = organizer["business_name"].to_s if organizer.is_a?(Hash) && organizer["business_name"].present?
    prices = Array(event["ticket_types"]).filter_map do |ticket_type|
      cents = ticket_type.is_a?(Hash) ? ticket_type["all_in_price_cents"] : nil
      cents if cents.is_a?(Integer) && cents >= 0
    end
    payload["price_from_cents"] = prices.min if prices.any?
    payload
  end
end
