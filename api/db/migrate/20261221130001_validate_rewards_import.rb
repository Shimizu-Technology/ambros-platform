class ValidateRewardsImport < ActiveRecord::Migration[8.1]
  def up
    execute "SET LOCAL lock_timeout = '3s'"
    execute "SET LOCAL statement_timeout = '5min'"
    validate_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
    validate_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_import_shape"
    validate_check_constraint :consent_events, name: "consent_events_valid_source"
  end

  def down
    # Validation only. AddRewardsImport restores the original checks.
  end
end
