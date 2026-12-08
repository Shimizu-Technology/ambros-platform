class CreateApplicantDocumentUploads < ActiveRecord::Migration[8.1]
  ALLOWED_CONTENT_TYPES_SQL = <<~SQL.squish
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png',
    'image/heic',
    'image/heif'
  SQL

  def change
    create_table :pending_uploads do |t|
      t.string :token_digest, null: false
      t.references :job_posting, null: false, foreign_key: { to_table: :job_postings, on_delete: :cascade }
      t.string :incoming_object_key, null: false
      t.text :original_filename, null: false
      t.string :declared_content_type, null: false
      t.bigint :declared_byte_size, null: false
      t.string :status, null: false, default: "pending"
      t.datetime :expires_at, null: false
      t.datetime :consumed_at
      t.references :consumed_by_job_application,
                   foreign_key: { to_table: :job_applications, on_delete: :nullify }
      t.string :submitted_ip_hash

      t.timestamps
    end

    add_index :pending_uploads, :token_digest, unique: true
    add_index :pending_uploads, :incoming_object_key, unique: true
    add_index :pending_uploads, %i[status expires_at],
              name: "index_pending_uploads_on_status_and_expires_at"
    add_check_constraint :pending_uploads,
                         "incoming_object_key LIKE 'incoming/%'",
                         name: "pending_uploads_incoming_prefix"
    add_check_constraint :pending_uploads,
                         "declared_byte_size >= 1 AND declared_byte_size <= 10485760",
                         name: "pending_uploads_byte_size_range"
    add_check_constraint :pending_uploads,
                         "declared_content_type IN (#{ALLOWED_CONTENT_TYPES_SQL})",
                         name: "pending_uploads_allowed_content_type"
    add_check_constraint :pending_uploads,
                         "status IN ('pending', 'consumed', 'expired', 'rejected')",
                         name: "pending_uploads_valid_status"

    create_table :job_application_documents do |t|
      t.references :job_application, null: false, foreign_key: { to_table: :job_applications, on_delete: :cascade }
      t.references :branch, null: false, foreign_key: { to_table: :branches, on_delete: :restrict }
      t.string :storage_key, null: false
      t.text :original_filename, null: false
      t.string :content_type, null: false
      t.bigint :byte_size, null: false
      t.string :sha256_checksum, null: false
      t.datetime :verified_magic_bytes_at, null: false

      t.timestamps
    end

    add_index :job_application_documents, :storage_key, unique: true
    add_index :job_application_documents, %i[job_application_id created_at],
              name: "index_job_application_documents_on_app_and_created"
    add_check_constraint :job_application_documents,
                         "storage_key LIKE 'resumes/%'",
                         name: "job_application_documents_resumes_prefix"
    add_check_constraint :job_application_documents,
                         "byte_size >= 1 AND byte_size <= 10485760",
                         name: "job_application_documents_byte_size_range"
    add_check_constraint :job_application_documents,
                         "content_type IN (#{ALLOWED_CONTENT_TYPES_SQL})",
                         name: "job_application_documents_allowed_content_type"
  end
end
