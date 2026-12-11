# Slice W4: Current Guam's event feed shows the ticket price. The lowest all-in HåfaPass price is
# copied onto the event when staff promote a listing, because the public feed never reads
# external_event_snapshots. Events promoted before this get it from their snapshot here.
class AddPriceFromCentsToCuratedEvents < ActiveRecord::Migration[8.1]
  def up
    add_column :curated_events, :price_from_cents, :integer, if_not_exists: true
    add_check_constraint :curated_events, "price_from_cents IS NULL OR price_from_cents >= 0",
                         name: "curated_events_price_from_cents_non_negative", if_not_exists: true

    execute <<~SQL.squish
      UPDATE curated_events
      SET price_from_cents = (snap.payload_json ->> 'price_from_cents')::integer
      FROM external_event_snapshots snap
      WHERE snap.curated_event_id = curated_events.id
        AND snap.status = 'promoted'
        AND curated_events.price_from_cents IS NULL
        AND jsonb_typeof(snap.payload_json -> 'price_from_cents') = 'number'
        AND (snap.payload_json ->> 'price_from_cents') ~ '^[0-9]{1,9}$'
    SQL
  end

  def down
    remove_check_constraint :curated_events, name: "curated_events_price_from_cents_non_negative", if_exists: true
    remove_column :curated_events, :price_from_cents, if_exists: true
  end
end
