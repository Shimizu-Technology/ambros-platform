class CreateContactDesksLeadershipAndMilestonePhotos < ActiveRecord::Migration[8.1]
  def change
    # p1.14 "Who to contact for what": role-based desks per branch and category (spec §2 item 11a).
    create_table :contact_desks do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.references :branch, null: false, foreign_key: true
      t.string :brand_category_slugs, array: true, null: false, default: []
      t.text :description
      t.string :hours_text
      t.string :phone
      t.string :whatsapp_e164
      t.string :email
      t.boolean :uses_main_line, null: false, default: false
      t.text :display_contact_name
      t.integer :position, null: false, default: 0
      t.boolean :active, null: false, default: true
      t.boolean :is_demo_placeholder, null: false, default: false

      t.timestamps
    end

    add_index :contact_desks, :slug, unique: true
    add_index :contact_desks, %i[active branch_id position]
    add_check_constraint :contact_desks,
                         "whatsapp_e164 IS NULL OR whatsapp_e164 ~ '^\\+[1-9][0-9]{6,14}$'",
                         name: "contact_desks_whatsapp_e164_format"
    add_check_constraint :contact_desks, "position >= 0", name: "contact_desks_position_non_negative"

    # p1.14 "Leadership today" (spec §2 item 4a). Photos are open-safe media only.
    create_table :leadership_profiles do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.string :title, null: false
      t.string :generation_label
      t.references :photo_media, null: true, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.integer :position, null: false, default: 0
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :leadership_profiles, :slug, unique: true
    add_index :leadership_profiles, %i[active position]
    add_check_constraint :leadership_profiles, "position >= 0", name: "leadership_profiles_position_non_negative"

    # Heritage road enrichment: an optional small milestone photo (open-safe media only, kept
    # apart from the archival `media_id` plates) and up to three verified facts per stop.
    add_reference :history_milestones, :photo_media, null: true,
                                                     foreign_key: { to_table: :media_assets, on_delete: :nullify }
    add_column :history_milestones, :facts, :jsonb, null: false, default: []
    add_check_constraint :history_milestones,
                         "jsonb_typeof(facts) = 'array' AND jsonb_array_length(facts) <= 3",
                         name: "history_milestones_facts_array"
  end
end
