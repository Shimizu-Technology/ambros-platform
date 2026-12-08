class CreateAuditLogsAndImmutabilityTriggers < ActiveRecord::Migration[8.1]
  def up
    create_table :audit_logs do |t|
      t.bigint :actor_staff_user_id
      t.string :actor_role, null: false
      t.string :action, null: false
      t.string :target_type, null: false
      t.string :target_id, null: false
      t.jsonb :metadata_json, null: false, default: {}
      t.string :request_id
      t.datetime :created_at, null: false, default: -> { "CURRENT_TIMESTAMP" }
    end

    add_index :audit_logs, :actor_staff_user_id
    add_index :audit_logs, :action
    add_index :audit_logs, %i[target_type target_id]
    add_index :audit_logs, :created_at

    execute <<~SQL
      CREATE OR REPLACE FUNCTION prevent_audit_logs_mutation()
      RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only; % operations are forbidden', TG_OP;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER audit_logs_immutable_trigger
      BEFORE UPDATE OR DELETE ON audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION prevent_audit_logs_mutation();

      CREATE OR REPLACE FUNCTION prevent_platform_environment_mutation()
      RETURNS trigger AS $$
      BEGIN
        IF NEW.platform_environment IS DISTINCT FROM OLD.platform_environment THEN
          RAISE EXCEPTION 'platform_runtime_markers.platform_environment is immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER platform_runtime_markers_immutable_env_trigger
      BEFORE UPDATE OF platform_environment ON platform_runtime_markers
      FOR EACH ROW
      EXECUTE FUNCTION prevent_platform_environment_mutation();
    SQL
  end

  def down
    execute <<~SQL
      DROP TRIGGER IF EXISTS platform_runtime_markers_immutable_env_trigger ON platform_runtime_markers;
      DROP FUNCTION IF EXISTS prevent_platform_environment_mutation();
      DROP TRIGGER IF EXISTS audit_logs_immutable_trigger ON audit_logs;
      DROP FUNCTION IF EXISTS prevent_audit_logs_mutation();
    SQL

    drop_table :audit_logs
  end
end
