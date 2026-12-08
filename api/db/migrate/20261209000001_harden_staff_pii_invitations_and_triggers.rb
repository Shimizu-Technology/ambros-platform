class HardenStaffPiiInvitationsAndTriggers < ActiveRecord::Migration[8.1]
  def up
    # S3: Remove lowercase CHECK constraint and LOWER(email) index so Active Record deterministic
    # encryption (with downcase: true) can store ciphertext while preserving uniqueness.
    remove_check_constraint :staff_users, name: "staff_users_email_lowercase"
    remove_index :staff_users, name: "index_staff_users_on_lower_email"
    add_index :staff_users, :email, unique: true

    # S4: Replace unused invite_token_digest with clerk_invitation_id.
    remove_column :staff_users, :invite_token_digest, :string
    add_column :staff_users, :clerk_invitation_id, :string
    add_index :staff_users, :clerk_invitation_id, unique: true

    # N2: Prevent TRUNCATE on append-only audit_logs.
    # N3: Prevent DELETE or TRUNCATE of preview/production rows in platform_runtime_markers
    # while allowing test/development cleanup.
    execute <<~SQL
      CREATE TRIGGER audit_logs_no_truncate_trigger
      BEFORE TRUNCATE ON audit_logs
      FOR EACH STATEMENT
      EXECUTE FUNCTION prevent_audit_logs_mutation();

      CREATE OR REPLACE FUNCTION prevent_protected_platform_marker_delete()
      RETURNS trigger AS $$
      BEGIN
        IF OLD.platform_environment IN ('preview', 'production') THEN
          RAISE EXCEPTION 'platform_runtime_markers row for % cannot be deleted', OLD.platform_environment;
        END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER platform_runtime_markers_no_delete_trigger
      BEFORE DELETE ON platform_runtime_markers
      FOR EACH ROW
      EXECUTE FUNCTION prevent_protected_platform_marker_delete();

      CREATE OR REPLACE FUNCTION prevent_protected_platform_marker_truncate()
      RETURNS trigger AS $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM platform_runtime_markers
          WHERE platform_environment IN ('preview', 'production')
        ) THEN
          RAISE EXCEPTION 'platform_runtime_markers cannot be truncated when protected environment marker exists';
        END IF;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER platform_runtime_markers_no_truncate_trigger
      BEFORE TRUNCATE ON platform_runtime_markers
      FOR EACH STATEMENT
      EXECUTE FUNCTION prevent_protected_platform_marker_truncate();
    SQL
  end

  def down
    execute <<~SQL
      DROP TRIGGER IF EXISTS platform_runtime_markers_no_truncate_trigger ON platform_runtime_markers;
      DROP FUNCTION IF EXISTS prevent_protected_platform_marker_truncate();
      DROP TRIGGER IF EXISTS platform_runtime_markers_no_delete_trigger ON platform_runtime_markers;
      DROP FUNCTION IF EXISTS prevent_protected_platform_marker_delete();
      DROP TRIGGER IF EXISTS audit_logs_no_truncate_trigger ON audit_logs;
    SQL

    remove_index :staff_users, :clerk_invitation_id
    remove_column :staff_users, :clerk_invitation_id, :string
    add_column :staff_users, :invite_token_digest, :string

    remove_index :staff_users, :email
    add_index :staff_users, "LOWER(email)", unique: true, name: "index_staff_users_on_lower_email"
    add_check_constraint :staff_users, "email = LOWER(email)", name: "staff_users_email_lowercase"
  end
end
