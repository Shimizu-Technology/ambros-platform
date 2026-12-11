# Slice M2: staff can pause ("suspend") a Rewards member and unpause them. A paused account keeps
# its phone (so the number can't sign up again) and its points; it can't sign in, claim or redeem.
# The suspension columns are set exactly while the account is suspended.
class AddSuspendedStatusToConsumerAccounts < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def up
    add_column :consumer_accounts, :suspended_at, :datetime, if_not_exists: true
    add_column :consumer_accounts, :suspended_reason, :text, if_not_exists: true
    add_column :consumer_accounts, :suspended_by_staff_user_id, :bigint, if_not_exists: true
    unless foreign_key_exists?(:consumer_accounts, column: :suspended_by_staff_user_id)
      add_foreign_key :consumer_accounts, :staff_users, column: :suspended_by_staff_user_id,
                                                        on_delete: :nullify, validate: false
    end
    validate_foreign_key :consumer_accounts, column: :suspended_by_staff_user_id
    add_index :consumer_accounts, :suspended_by_staff_user_id, where: "suspended_by_staff_user_id IS NOT NULL",
                                                               algorithm: :concurrently, if_not_exists: true

    transaction do
      remove_check_constraint :consumer_accounts, name: "consumer_accounts_valid_status"
      add_check_constraint :consumer_accounts,
                           "status IN ('pending_verification', 'active', 'suspended', 'closed')",
                           name: "consumer_accounts_valid_status", validate: false
      # suspended_by_staff_user_id may go NULL (the FK's SET NULL), so while suspended only the time
      # and the reason are required. Otherwise all three are empty.
      add_check_constraint :consumer_accounts, <<~SQL.squish, name: "consumer_accounts_suspension_shape", validate: false
        CASE WHEN status = 'suspended' THEN
          suspended_at IS NOT NULL AND phone_verified_at IS NOT NULL
          AND suspended_reason IS NOT NULL AND char_length(btrim(suspended_reason)) BETWEEN 1 AND 300
        ELSE
          suspended_at IS NULL AND suspended_reason IS NULL AND suspended_by_staff_user_id IS NULL
        END
      SQL
    end
    validate_check_constraint :consumer_accounts, name: "consumer_accounts_valid_status"
    validate_check_constraint :consumer_accounts, name: "consumer_accounts_suspension_shape"
  end

  def down
    if select_value("SELECT 1 FROM consumer_accounts WHERE status = 'suspended' LIMIT 1")
      raise ActiveRecord::IrreversibleMigration, "suspended consumer accounts exist; unsuspend them first"
    end

    remove_check_constraint :consumer_accounts, name: "consumer_accounts_suspension_shape", if_exists: true
    remove_check_constraint :consumer_accounts, name: "consumer_accounts_valid_status"
    add_check_constraint :consumer_accounts, "status IN ('pending_verification', 'active', 'closed')",
                         name: "consumer_accounts_valid_status"
    remove_index :consumer_accounts, :suspended_by_staff_user_id, if_exists: true
    remove_foreign_key :consumer_accounts, column: :suspended_by_staff_user_id, if_exists: true
    remove_column :consumer_accounts, :suspended_by_staff_user_id
    remove_column :consumer_accounts, :suspended_reason
    remove_column :consumer_accounts, :suspended_at
  end
end
