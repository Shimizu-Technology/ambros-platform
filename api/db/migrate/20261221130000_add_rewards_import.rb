class AddRewardsImport < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  KINDS = %w[qr_claim redemption redemption_refund staff_adjustment].freeze
  SOURCES = %w[signup preferences unsubscribe_link staff import keyword bounce complaint].freeze

  def up
    transaction do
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
  end

  # Install the old allowlists without scanning, then release the access-exclusive
  # locks before validation. A retry can resume after either validation times out.
  def down
    transaction do
      limit_locks
      if select_value("SELECT 1 FROM reward_import_members LIMIT 1") ||
         select_value("SELECT 1 FROM reward_ledger_entries WHERE import_batch_id IS NOT NULL LIMIT 1") ||
         select_value("SELECT 1 FROM consent_events WHERE source = 'legacy_import' LIMIT 1")
        raise ActiveRecord::IrreversibleMigration, "Retain the ledger and consent history after import"
      end
      add_check_constraint :reward_ledger_entries, "entry_kind IN ('#{KINDS.join("', '")}')",
                           name: "ledger_kind_before_import", validate: false, if_not_exists: true
      add_check_constraint :consent_events, "source IN ('#{SOURCES.join("', '")}')",
                           name: "consent_source_before_import", validate: false, if_not_exists: true
    end

    transaction do
      execute "SET LOCAL lock_timeout = '3s'"
      execute "SET LOCAL statement_timeout = '5min'"
      validate_check_constraint :reward_ledger_entries, name: "ledger_kind_before_import"
      validate_check_constraint :consent_events, name: "consent_source_before_import"
    end

    transaction do
      limit_locks
      execute "LOCK TABLE reward_import_members IN ACCESS EXCLUSIVE MODE"
      raise ActiveRecord::IrreversibleMigration, "Import in progress" if select_value("SELECT 1 FROM reward_import_members LIMIT 1")

      remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_import_shape"
      remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
      remove_check_constraint :consent_events, name: "consent_events_valid_source"
      execute "ALTER TABLE reward_ledger_entries RENAME CONSTRAINT ledger_kind_before_import TO reward_ledger_entries_valid_kind"
      execute "ALTER TABLE consent_events RENAME CONSTRAINT consent_source_before_import TO consent_events_valid_source"
      remove_column :reward_ledger_entries, :legacy_member_id
      remove_column :reward_ledger_entries, :import_batch_id
      drop_table :reward_import_members
    end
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
