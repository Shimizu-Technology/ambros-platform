class AddImportJoinEvidence < ActiveRecord::Migration[8.1]
  def up
    limit_locks
    add_column :consumer_otp_challenges, :import_signup, :text
    add_column :reward_import_members, :join_email_digest, :string
    add_column :reward_import_members, :expires_on, :date
  end

  def down
    limit_locks
    raise ActiveRecord::IrreversibleMigration, "Retain import evidence" if select_value("SELECT 1 FROM reward_import_members LIMIT 1")

    remove_column :consumer_otp_challenges, :import_signup
    remove_column :reward_import_members, :join_email_digest
    remove_column :reward_import_members, :expires_on
  end

  private

  def limit_locks
    execute "SET LOCAL lock_timeout = '3s'"
    execute "SET LOCAL statement_timeout = '15s'"
  end
end
