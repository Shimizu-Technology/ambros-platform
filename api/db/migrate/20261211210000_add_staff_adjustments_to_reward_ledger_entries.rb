# Slice M2: staff can fix a member's points with a reason ("staff_adjustment" ledger rows). The
# ledger stays append-only; an adjustment is one more row, never an edit.
#
# The new CHECKs are added NOT VALID and then validated, so the live table is scanned under a
# SHARE UPDATE EXCLUSIVE lock (writes keep flowing). Every existing row passes: none is a
# staff_adjustment and none has the new columns set. Each step is guarded, so a retry after a
# partial run (no DDL transaction) picks up where it stopped.
class AddStaffAdjustmentsToRewardLedgerEntries < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  REASONS = %w[lost_or_damaged_card scan_failed goodwill correction other].freeze
  OLD_KINDS = "entry_kind IN ('qr_claim', 'redemption', 'redemption_refund')".freeze
  NEW_KINDS = "entry_kind IN ('qr_claim', 'redemption', 'redemption_refund', 'staff_adjustment')".freeze

  def up
    add_column :reward_ledger_entries, :adjusted_by_staff_user_id, :bigint, if_not_exists: true
    add_column :reward_ledger_entries, :adjustment_reason, :string, if_not_exists: true
    add_column :reward_ledger_entries, :adjustment_note, :text, if_not_exists: true
    # RESTRICT, not SET NULL: the ledger refuses UPDATE, and staff rows are deactivated, never deleted.
    unless foreign_key_exists?(:reward_ledger_entries, column: :adjusted_by_staff_user_id)
      add_foreign_key :reward_ledger_entries, :staff_users, column: :adjusted_by_staff_user_id,
                                                            on_delete: :restrict, validate: false
    end
    validate_foreign_key :reward_ledger_entries, column: :adjusted_by_staff_user_id
    add_index :reward_ledger_entries, :adjusted_by_staff_user_id, where: "adjusted_by_staff_user_id IS NOT NULL",
                                                                  algorithm: :concurrently, if_not_exists: true

    transaction do
      remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
      add_check_constraint :reward_ledger_entries, NEW_KINDS, name: "reward_ledger_entries_valid_kind", validate: false
      # A staff adjustment names who, why (one of the fixed reasons) and a note, moves a bounded
      # number of points either way (never zero: reward_ledger_entries_nonzero_delta), and points
      # at no card and no pickup. Every other kind has none of the adjustment columns. Each
      # nullable column is tested with IS NOT NULL first: a NULL check result would pass.
      remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_staff_adjustment_shape", if_exists: true
      add_check_constraint :reward_ledger_entries, <<~SQL.squish, name: "reward_ledger_entries_staff_adjustment_shape", validate: false
        CASE WHEN entry_kind = 'staff_adjustment' THEN
          adjusted_by_staff_user_id IS NOT NULL
          AND adjustment_reason IS NOT NULL
          AND adjustment_reason IN (#{REASONS.map { |reason| "'#{reason}'" }.join(", ")})
          AND adjustment_note IS NOT NULL AND char_length(btrim(adjustment_note)) BETWEEN 1 AND 500
          AND delta_points BETWEEN -100000 AND 100000
          AND reward_qr_code_id IS NULL AND reward_redemption_id IS NULL
        ELSE
          adjusted_by_staff_user_id IS NULL AND adjustment_reason IS NULL AND adjustment_note IS NULL
        END
      SQL
    end
    validate_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
    validate_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_staff_adjustment_shape"
  end

  def down
    # The ledger can't delete rows, so rolling back with adjustments in it is refused.
    if select_value("SELECT 1 FROM reward_ledger_entries WHERE entry_kind = 'staff_adjustment' LIMIT 1")
      raise ActiveRecord::IrreversibleMigration, "staff_adjustment ledger rows exist"
    end

    transaction do
      remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_staff_adjustment_shape", if_exists: true
      remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
      add_check_constraint :reward_ledger_entries, OLD_KINDS, name: "reward_ledger_entries_valid_kind", validate: false
    end
    validate_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
    remove_index :reward_ledger_entries, :adjusted_by_staff_user_id, algorithm: :concurrently, if_exists: true
    remove_foreign_key :reward_ledger_entries, column: :adjusted_by_staff_user_id, if_exists: true
    remove_column :reward_ledger_entries, :adjustment_note, if_exists: true
    remove_column :reward_ledger_entries, :adjustment_reason, if_exists: true
    remove_column :reward_ledger_entries, :adjusted_by_staff_user_id, if_exists: true
  end
end
