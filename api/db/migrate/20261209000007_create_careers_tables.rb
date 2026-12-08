class CreateCareersTables < ActiveRecord::Migration[8.1]
  def change
    create_table :application_form_templates do |t|
      t.references :branch, foreign_key: { to_table: :branches, on_delete: :cascade }
      t.string :slug, null: false
      t.string :name, null: false
      t.text :description
      t.jsonb :fields_json, null: false, default: []
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :application_form_templates, :slug, unique: true
    add_index :application_form_templates, %i[branch_id active],
              name: "index_application_form_templates_on_branch_and_active"

    create_table :job_postings do |t|
      t.references :branch, null: false, foreign_key: { to_table: :branches, on_delete: :restrict }
      t.references :application_form_template,
                   foreign_key: { to_table: :application_form_templates, on_delete: :nullify }
      t.string :slug, null: false
      t.string :title, null: false
      t.string :department
      t.string :employment_type, null: false, default: "full_time"
      t.string :location_label
      t.text :summary, null: false
      t.text :responsibilities
      t.text :qualifications
      t.string :compensation_note
      t.jsonb :custom_fields_json, null: false, default: []
      t.string :printable_pdf_url
      t.string :status, null: false, default: "draft"
      t.datetime :published_at
      t.datetime :closes_at
      t.integer :sort_order, null: false, default: 0
      t.boolean :is_sample, null: false, default: false

      t.timestamps
    end

    add_index :job_postings, :slug, unique: true
    add_index :job_postings, %i[status sort_order id],
              name: "index_job_postings_on_status_sort_order_id"
    add_index :job_postings, %i[branch_id status],
              name: "index_job_postings_on_branch_and_status"
    add_check_constraint :job_postings,
                         "employment_type IN ('full_time', 'part_time', 'seasonal', 'temporary')",
                         name: "job_postings_valid_employment_type"
    add_check_constraint :job_postings,
                         "status IN ('draft', 'open', 'closed')",
                         name: "job_postings_valid_status"
    add_check_constraint :job_postings,
                         "sort_order >= 0",
                         name: "job_postings_non_negative_sort_order"

    create_table :job_applications do |t|
      t.references :job_posting, null: false, foreign_key: { to_table: :job_postings, on_delete: :restrict }
      t.references :branch, null: false, foreign_key: { to_table: :branches, on_delete: :restrict }
      t.string :public_reference, null: false
      t.text :applicant_full_name, null: false
      t.text :applicant_email, null: false
      t.text :applicant_phone, null: false
      t.text :applicant_address
      t.text :answers_json, null: false
      t.boolean :consent_attested, null: false
      t.datetime :consent_attested_at, null: false
      t.string :privacy_notice_version, null: false
      t.string :status, null: false, default: "new"
      t.text :internal_notes
      t.datetime :retain_until, null: false
      t.datetime :legal_hold_at
      t.text :legal_hold_reason
      t.references :reviewed_by_staff_user,
                   foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.string :submitted_ip_hash

      t.timestamps
    end

    add_index :job_applications, :public_reference, unique: true
    add_index :job_applications, %i[branch_id status created_at],
              name: "index_job_applications_on_branch_status_created"
    add_index :job_applications, %i[job_posting_id created_at],
              name: "index_job_applications_on_posting_created"
    add_index :job_applications, %i[retain_until legal_hold_at],
              name: "index_job_applications_on_retention_purge"
    add_check_constraint :job_applications,
                         "consent_attested = true",
                         name: "job_applications_consent_required"
    add_check_constraint :job_applications,
                         "status IN ('new', 'reviewing', 'interview', 'closed')",
                         name: "job_applications_valid_status"
  end
end
