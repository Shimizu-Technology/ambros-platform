class CreateCommunityInitiativesAndCuratedEvents < ActiveRecord::Migration[8.1]
  def change
    create_table :community_initiatives do |t|
      t.string :slug, null: false
      t.string :title, null: false
      t.string :metric_highlight
      t.text :body, null: false
      t.references :media, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.integer :sort_order, null: false, default: 0
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :community_initiatives, :slug, unique: true
    add_index :community_initiatives, %i[active sort_order id], name: "index_community_initiatives_active_order"

    create_table :curated_events do |t|
      t.string :slug, null: false
      t.string :title, null: false
      t.string :site_scope, null: false, default: "ambros"
      t.string :timezone, null: false, default: "Pacific/Guam"
      t.datetime :starts_at, null: false
      t.datetime :ends_at
      t.string :venue
      t.text :summary, null: false
      t.string :rules_pdf_url
      t.string :partner_link_url
      t.string :source_kind, null: false, default: "curated"
      t.boolean :age_gate_21, null: false, default: false
      t.references :branch, foreign_key: { to_table: :branches, on_delete: :nullify }
      t.references :media, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.boolean :is_sample, null: false, default: false
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :curated_events, :slug, unique: true
    add_index :curated_events, %i[active site_scope starts_at], name: "index_curated_events_active_scope_start"

    add_check_constraint :curated_events,
                         "site_scope IN ('ambros', 'current', 'both')",
                         name: "curated_events_valid_site_scope"
    add_check_constraint :curated_events,
                         "source_kind IN ('curated', 'hafapass', 'hafagolf')",
                         name: "curated_events_valid_source_kind"
    add_check_constraint :curated_events,
                         "ends_at IS NULL OR ends_at >= starts_at",
                         name: "curated_events_ends_after_starts"
  end
end
