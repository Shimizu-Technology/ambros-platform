class AddRewardsImport < ActiveRecord::Migration[8.1]
  KINDS = %w[qr_claim redemption redemption_refund staff_adjustment].freeze
  SOURCES = %w[signup preferences unsubscribe_link staff import keyword bounce complaint].freeze

  def up
    limit_locks
    create_table :reward_import_members do |t|
      t.references :consumer_account, null: false, foreign_key: { on_delete: :cascade }, index: { unique: true }
      t.string :source, null: false
      t.text :legacy_member_id, null: false
      t.uuid :batch_id, null: false, index: true
      t.datetime :rolled_back_at
      t.timestamps
      t.index [ :source, :legacy_member_id ], unique: true
    end

    add_column :reward_ledger_entries, :import_batch_id, :uuid
    add_column :reward_ledger_entries, :legacy_member_id, :text
    replace_checks(KINDS + %w[legacy_opening_balance legacy_adjustment legacy_reversal], SOURCES + %w[legacy_import])
    add_check_constraint :reward_ledger_entries, <<~SQL.squish, name: "reward_ledger_entries_import_shape", validate: false
      CASE WHEN entry_kind IN ('legacy_opening_balance', 'legacy_adjustment', 'legacy_reversal')
        THEN import_batch_id IS NOT NULL AND legacy_member_id IS NOT NULL
          AND reward_qr_code_id IS NULL AND reward_redemption_id IS NULL
          AND (entry_kind <> 'legacy_opening_balance' OR delta_points > 0)
          AND (entry_kind <> 'legacy_reversal' OR delta_points < 0)
        ELSE import_batch_id IS NULL AND legacy_member_id IS NULL END
    SQL
  end

  def down
    limit_locks
    raise ActiveRecord::IrreversibleMigration, "Retain the ledger after import" if select_value("SELECT 1 FROM reward_import_members LIMIT 1")

    remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_import_shape"
    replace_checks(KINDS, SOURCES)
    remove_column :reward_ledger_entries, :legacy_member_id
    remove_column :reward_ledger_entries, :import_batch_id
    drop_table :reward_import_members
  end

  private

  def limit_locks
    execute "SET LOCAL lock_timeout = '3s'"
    execute "SET LOCAL statement_timeout = '15s'"
  end

  # Swap the allowlists atomically. Scan only after this migration releases its DDL locks.
  def replace_checks(kinds, sources)
    remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
    add_check_constraint :reward_ledger_entries, "entry_kind IN ('#{kinds.join("', '")}')",
                         name: "reward_ledger_entries_valid_kind", validate: false
    remove_check_constraint :consent_events, name: "consent_events_valid_source"
    add_check_constraint :consent_events, "source IN ('#{sources.join("', '")}')",
                         name: "consent_events_valid_source", validate: false
  end
end
