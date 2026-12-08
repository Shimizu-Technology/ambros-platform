class ExpandBranchesServiceMarketsAndAnnouncements < ActiveRecord::Migration[8.1]
  def change
    change_table :branches, bulk: true do |t|
      t.string :address
      t.string :map_url
      t.string :phone
      t.string :contact_email
      t.jsonb :hours_json, null: false, default: {}
      t.string :external_consumer_url
      t.string :external_consumer_label
      t.references :crest_media, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.references :hero_media, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.text :description
      t.integer :sort_order, null: false, default: 0
    end

    add_index :branches, %i[active sort_order id], name: "index_branches_on_active_sort_order_id"

    create_table :service_markets do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.string :region_group, null: false
      t.references :serving_branch, null: false, foreign_key: { to_table: :branches, on_delete: :restrict }
      t.text :description
      t.integer :sort_order, null: false, default: 0
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :service_markets, :slug, unique: true
    add_index :service_markets, :region_group
    add_index :service_markets, %i[serving_branch_id active sort_order], name: "index_service_markets_on_branch_active_sort"
    add_check_constraint :service_markets,
                         "region_group IN ('fsm', 'marshall_islands')",
                         name: "service_markets_valid_region_group"

    create_table :announcements do |t|
      t.string :title, null: false
      t.text :body, null: false
      t.string :cta_label
      t.string :cta_url
      t.references :branch, foreign_key: { to_table: :branches, on_delete: :cascade }
      t.string :timezone, null: false, default: "Pacific/Guam"
      t.datetime :starts_at, null: false
      t.datetime :ends_at
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :announcements, %i[active starts_at ends_at], name: "index_announcements_on_active_window"
    add_index :announcements, %i[branch_id active], name: "index_announcements_on_branch_and_active"
    add_check_constraint :announcements,
                         "ends_at IS NULL OR ends_at > starts_at",
                         name: "announcements_ends_after_starts"
  end
end
