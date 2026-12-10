# p2.02 "This Week on Guam": the HåfaPass candidate snapshots the poller writes, the outbound click
# counter, and the giveaway flag the This Week tab filters on.
class CreateThisWeekEventsSeams < ActiveRecord::Migration[8.1]
  def change
    # Polled HåfaPass events. Rows are candidates for manual curation and are never read by a
    # public endpoint: only a staff promotion (which writes a curated_events row) publishes one.
    create_table :external_event_snapshots do |t|
      t.string :source, null: false
      t.string :external_id, null: false
      t.jsonb :payload_json, null: false, default: {}
      t.datetime :synced_at, null: false
      t.string :status, null: false, default: "candidate"
      # Copied out of the payload so the queue can sort and hide past events without parsing JSON.
      t.datetime :starts_at
      t.references :curated_event, foreign_key: { on_delete: :nullify }
      t.datetime :decided_at
      t.references :decided_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }

      t.timestamps
    end

    add_index :external_event_snapshots, %i[source external_id], unique: true
    add_index :external_event_snapshots, %i[status starts_at]
    add_check_constraint :external_event_snapshots, "source IN ('hafapass')",
                         name: "external_event_snapshots_valid_source"
    add_check_constraint :external_event_snapshots, "status IN ('candidate', 'ignored', 'promoted')",
                         name: "external_event_snapshots_valid_status"
    add_check_constraint :external_event_snapshots, "status <> 'promoted' OR curated_event_id IS NOT NULL OR decided_at IS NOT NULL",
                         name: "external_event_snapshots_promoted_has_decision"

    # One row per tap on a partner (HåfaPass or HafaGolf) link. No IP, user agent string, account
    # or other personal data: only a coarse Guam-hour and device-class bucket.
    create_table :outbound_clicks do |t|
      t.string :target_type, null: false
      t.bigint :target_id, null: false
      t.string :destination_url, null: false
      t.datetime :clicked_at, null: false
      t.string :anonymized_bucket, null: false
    end

    add_index :outbound_clicks, %i[target_type target_id clicked_at]
    add_check_constraint :outbound_clicks, "target_type IN ('CuratedEvent')",
                         name: "outbound_clicks_valid_target_type"

    add_column :curated_events, :giveaway, :boolean, null: false, default: false
  end
end
