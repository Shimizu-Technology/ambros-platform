# Slice I1: the "an inquiry was given to you" alert remembers who it was for, so StaffAlertJob can
# tell when it no longer applies (handed to someone else, handed back, closed) and skip it instead
# of emailing the wrong person or warning the Owner about an email that didn't need to go.
#
#   notification_deliveries.target_staff_user_id  the person the inquiry was given to (nullable;
#                                                 the other alert kinds leave it empty)
#   notification_deliveries.status                adds "skipped": not sent, on purpose
#
# Live-table safety: a nullable column with no default (catalog only); the foreign key and the
# status CHECK are added NOT VALID (brief locks, no scan) and validated afterwards without blocking
# writes. No DDL transaction, and each step is idempotent, so a retry is safe. The way down marks
# skipped rows failed (with their reason kept) before restoring the old CHECK.
class AddTargetStaffUserToNotificationDeliveries < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_notification_deliveries_on_kind_subject_and_id".freeze

  def up
    unless column_exists?(:notification_deliveries, :target_staff_user_id)
      add_column :notification_deliveries, :target_staff_user_id, :bigint
    end
    unless foreign_key_exists?(:notification_deliveries, :staff_users, column: :target_staff_user_id)
      add_foreign_key :notification_deliveries, :staff_users, column: :target_staff_user_id,
                                                              on_delete: :nullify, validate: false
    end
    validate_foreign_key :notification_deliveries, :staff_users, column: :target_staff_user_id

    remove_check_constraint :notification_deliveries, name: "notification_deliveries_status_check", if_exists: true
    add_check_constraint :notification_deliveries, "status IN ('queued', 'delivered', 'failed', 'skipped')",
                         name: "notification_deliveries_status_check", validate: false
    validate_check_constraint :notification_deliveries, name: "notification_deliveries_status_check"

    add_index :notification_deliveries, %i[alert_kind subject_id id], name: INDEX, if_not_exists: true,
                                                                      algorithm: :concurrently
  end

  def down
    remove_index :notification_deliveries, name: INDEX, if_exists: true, algorithm: :concurrently
    execute "UPDATE notification_deliveries SET status = 'failed' WHERE status = 'skipped'"
    remove_check_constraint :notification_deliveries, name: "notification_deliveries_status_check", if_exists: true
    add_check_constraint :notification_deliveries, "status IN ('queued', 'delivered', 'failed')",
                         name: "notification_deliveries_status_check"
    if foreign_key_exists?(:notification_deliveries, :staff_users, column: :target_staff_user_id)
      remove_foreign_key :notification_deliveries, column: :target_staff_user_id
    end
    remove_column :notification_deliveries, :target_staff_user_id, if_exists: true
  end
end
