# p2.07: the pickup desk limits member lookups per staff member by counting their recent
# pickup_desk.member_lookup audit entries (actor, action, created_at). audit_logs is append-only and
# written on almost every admin request, so the index is built CONCURRENTLY, outside a
# transaction: a plain CREATE INDEX would hold a SHARE lock and block every AuditLog.record! while
# it builds. if_not_exists / if_exists make a retry after an interrupted build safe.
class AddAuditLogsActorActionIndex < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_audit_logs_on_actor_action_created_at".freeze

  def up
    add_index :audit_logs, %i[actor_staff_user_id action created_at],
              name: INDEX, algorithm: :concurrently, if_not_exists: true
  end

  def down
    remove_index :audit_logs, name: INDEX, algorithm: :concurrently, if_exists: true
  end
end
