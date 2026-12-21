class ValidateLegacyRewardKind < ActiveRecord::Migration[8.1]
  def up
    execute "SET LOCAL lock_timeout = '3s'"
    validate_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
  end

  def down
    # The preceding migration replaces this constraint on rollback.
  end
end
