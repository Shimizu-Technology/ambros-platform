# Media upload API (slice M1): staff upload a photo straight to the private bucket's incoming/
# prefix, the server processes it with libvips, and the media_assets row moves through
# processing -> ready (or refused). Archived photos stay in the table but leave every picker.
#
# - Every existing row is a photo that is already served, so `status` defaults to `ready` and
#   `kind` to `image`; new uploads set `processing` explicitly.
# - `media_uploads` records each presigned POST: who asked, for which slot (and branch or brand),
#   the declared type and size, and when it expires. It is consumed once, by finalize. A `replace`
#   upload swaps the file behind an existing photo (used from slice M1c).
class AddMediaUploadsAndAssetLifecycle < ActiveRecord::Migration[8.1]
  def up
    change_table :media_assets, bulk: true do |t|
      t.string :status, null: false, default: "ready"
      t.string :kind, null: false, default: "image"
      t.string :original_filename
      t.string :content_type
      t.bigint :byte_size
      t.integer :width
      t.integer :height
      t.jsonb :variants, null: false, default: {}
      t.string :focal_point
      t.string :credit
      t.string :refusal_reason
      t.references :uploaded_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }, index: true
      t.datetime :processed_at
      t.datetime :replaced_at
      t.datetime :archived_at
    end
    add_index :media_assets, :status
    add_check_constraint :media_assets, "status IN ('processing', 'ready', 'refused', 'archived')",
                         name: "media_assets_valid_status"
    add_check_constraint :media_assets, "kind IN ('image', 'document')", name: "media_assets_valid_kind"
    add_check_constraint :media_assets,
                         "focal_point IS NULL OR focal_point ~ '^(100|[1-9]?[0-9])% (100|[1-9]?[0-9])%$'",
                         name: "media_assets_focal_point_format"

    create_table :media_uploads do |t|
      t.uuid :public_id, null: false, default: -> { "gen_random_uuid()" }
      t.references :staff_user, null: false, foreign_key: { on_delete: :cascade }
      # The asset this upload becomes (finalize) or replaces (replace).
      t.references :media_asset, foreign_key: { on_delete: :cascade }
      t.string :purpose, null: false, default: "create"
      t.string :slot
      t.bigint :branch_id
      t.bigint :brand_id
      t.string :incoming_object_key, null: false
      t.string :original_filename, null: false
      t.string :declared_content_type, null: false
      t.bigint :declared_byte_size, null: false
      t.string :status, null: false, default: "pending"
      t.string :refusal_reason
      # Classification answers held for a replace until the new file is processed.
      t.jsonb :pending_attributes, null: false, default: {}
      t.datetime :expires_at, null: false
      t.datetime :consumed_at
      t.timestamps
    end
    add_index :media_uploads, :public_id, unique: true
    add_index :media_uploads, :incoming_object_key, unique: true
    add_index :media_uploads, %i[status expires_at]
    add_check_constraint :media_uploads, "purpose IN ('create', 'replace')", name: "media_uploads_valid_purpose"
    add_check_constraint :media_uploads,
                         "status IN ('pending', 'processing', 'ready', 'refused', 'expired')",
                         name: "media_uploads_valid_status"
    add_check_constraint :media_uploads, "incoming_object_key LIKE 'incoming/%'", name: "media_uploads_incoming_prefix"
    add_check_constraint :media_uploads, "declared_byte_size >= 1 AND declared_byte_size <= 26214400",
                         name: "media_uploads_byte_size_range"
    add_check_constraint :media_uploads,
                         "declared_content_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')",
                         name: "media_uploads_allowed_content_type"
  end

  def down
    drop_table :media_uploads
    remove_check_constraint :media_assets, name: "media_assets_focal_point_format"
    remove_check_constraint :media_assets, name: "media_assets_valid_kind"
    remove_check_constraint :media_assets, name: "media_assets_valid_status"
    remove_index :media_assets, :status
    change_table :media_assets, bulk: true do |t|
      t.remove_references :uploaded_by_staff_user, foreign_key: { to_table: :staff_users }, index: true
      t.remove :status, :kind, :original_filename, :content_type, :byte_size, :width, :height, :variants,
               :focal_point, :credit, :refusal_reason, :processed_at, :replaced_at, :archived_at
    end
  end
end
