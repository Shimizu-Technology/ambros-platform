class CreateInquiries < ActiveRecord::Migration[8.1]
  def change
    create_table :inquiries do |t|
      t.string :public_reference, null: false
      t.string :kind, null: false
      t.string :assigned_team, null: false
      t.references :branch, null: false, index: false, foreign_key: { on_delete: :restrict }

      # PII columns stored via Rails Active Record Encryption
      t.text :contact_name, null: false
      t.text :contact_email, null: false
      t.text :contact_phone
      t.text :organization_name
      t.text :message, null: false
      t.text :details_json

      t.boolean :attested_21_plus, null: false, default: false
      t.boolean :is_individual_team_request, null: false, default: false
      t.string :status, null: false, default: "new"
      t.references :assigned_to_staff_user,
                   null: true,
                   foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.text :internal_notes
      t.string :submitted_ip_hash
      t.boolean :is_sample, null: false, default: false

      t.timestamps
    end

    add_index :inquiries, :public_reference, unique: true
    add_index :inquiries, %i[branch_id status created_at], name: "index_inquiries_on_branch_status_created_at"
    add_index :inquiries, %i[kind status], name: "index_inquiries_on_kind_and_status"

    add_check_constraint :inquiries,
                         "kind IN ('new_account', 'bulk_event', 'sponsorship', 'brand_partner', 'general')",
                         name: "inquiries_valid_kind"
    add_check_constraint :inquiries,
                         "assigned_team IN ('sales_accounts', 'events_orders', 'marketing_community', 'brand_partnerships', 'island_desk')",
                         name: "inquiries_valid_assigned_team"
    add_check_constraint :inquiries,
                         "status IN ('new', 'assigned', 'closed')",
                         name: "inquiries_valid_status"
    add_check_constraint :inquiries,
                         "kind <> 'bulk_event' OR attested_21_plus = true",
                         name: "inquiries_bulk_event_requires_21_plus"
  end
end
