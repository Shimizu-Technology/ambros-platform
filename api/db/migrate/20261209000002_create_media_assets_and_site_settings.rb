class CreateMediaAssetsAndSiteSettings < ActiveRecord::Migration[8.1]
  def change
    create_table :media_assets do |t|
      t.string :object_key, null: false
      t.string :public_url
      t.string :alt_text, null: false
      t.string :license_status, null: false, default: "placeholder"
      t.boolean :depicts_alcohol_or_tobacco, null: false, default: false
      t.boolean :needs_supplier_clearance, null: false, default: false
      t.string :usage_scope, null: false, default: "open_corporate"

      t.timestamps
    end

    add_index :media_assets, :object_key, unique: true
    add_index :media_assets, :usage_scope
    add_index :media_assets, :license_status

    add_check_constraint :media_assets,
                         "license_status IN ('placeholder', 'needs_rights', 'licensed', 'ambros_official')",
                         name: "media_assets_valid_license_status"
    add_check_constraint :media_assets,
                         "usage_scope IN ('open_corporate', 'gated_alcohol', 'archival_corporate', 'current_guam')",
                         name: "media_assets_valid_usage_scope"
    add_check_constraint :media_assets,
                         "NOT (depicts_alcohol_or_tobacco = true AND usage_scope = 'open_corporate')",
                         name: "media_assets_no_alcohol_in_open_corporate"

    create_table :site_settings do |t|
      t.boolean :singleton_guard, null: false, default: true
      t.integer :age_gate_copy_version, null: false, default: 1
      t.string :hero_eyebrow, null: false, default: "Est. 1949 · Guam · Saipan · Palau · American Samoa"
      t.string :hero_headline, null: false, default: "500 cases in 1949. All of Oceania today."
      t.text :hero_subheadline, null: false, default: ""
      t.string :hero_then_label, null: false, default: "Tamuning · 1960s"
      t.string :hero_now_label, null: false, default: "Harmon · Today"
      t.references :hero_then_media, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.references :hero_now_media, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.string :responsible_drinking_notice, null: false, default: "21+ · Enjoy responsibly"
      t.text :current_guam_bridge_copy, null: false, default: ""
      t.text :terms_markdown, null: false, default: ""
      t.text :privacy_markdown, null: false, default: ""
      t.text :applicant_privacy_notice, null: false, default: ""
      t.string :footer_greeting, null: false, default: "Håfa Adai!"
      t.bigint :updated_by_staff_user_id

      t.timestamps
    end

    add_index :site_settings, :singleton_guard, unique: true
    add_check_constraint :site_settings,
                         "singleton_guard = true",
                         name: "site_settings_singleton_guard_true"
    add_check_constraint :site_settings,
                         "age_gate_copy_version >= 1",
                         name: "site_settings_age_gate_copy_version_positive"
  end
end
