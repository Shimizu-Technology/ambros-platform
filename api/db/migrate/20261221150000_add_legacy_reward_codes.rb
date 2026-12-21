class AddLegacyRewardCodes < ActiveRecord::Migration[8.1]
  # Preserve the balance import kinds on both upgrade and rollback.
  KINDS = <<~SQL.squish.freeze
    entry_kind IN ('qr_claim', 'redemption', 'redemption_refund', 'staff_adjustment',
                   'legacy_opening_balance', 'legacy_adjustment', 'legacy_reversal')
  SQL
  CHECK_NAME = "reward_ledger_entries_valid_kind".freeze

  def up
    create_table :legacy_reward_batches do |t|
      t.string :reference, null: false, index: { unique: true }
      t.integer :points, null: false
      t.datetime :valid_from, null: false
      t.datetime :valid_until, null: false
      t.datetime :voided_at
      t.string :use_policy, null: false
      t.check_constraint "points BETWEEN 1 AND 1000 AND valid_from < valid_until", name: "legacy_batch_terms"
      t.check_constraint "use_policy IN ('single_use', 'per_member_once')", name: "legacy_batch_policy"
    end
    create_table :legacy_reward_codes do |t|
      t.references :legacy_reward_batch, null: false, foreign_key: true
      t.string :code_hmac_hash, null: false, index: { unique: true }
      t.check_constraint "code_hmac_hash ~ '^[0-9a-f]{64}$'", name: "legacy_code_hash_only"
    end

    # Atomic metadata swap. New writes are checked immediately. Validate in a separate
    # transaction so the scan never holds the exclusive lock on the live ledger.
    replace_kinds("#{KINDS} OR (entry_kind = 'legacy_code_claim' AND delta_points > 0 AND " \
                  "reward_qr_code_id IS NULL AND reward_redemption_id IS NULL)")
  end

  def down
    # Existing credits remain in the append-only ledger even if support is rolled back.
    replace_kinds(KINDS)
    drop_table :legacy_reward_codes
    drop_table :legacy_reward_batches
  end

  private

  def replace_kinds(expression)
    execute "SET LOCAL lock_timeout = '2s'"
    remove_check_constraint :reward_ledger_entries, name: CHECK_NAME
    add_check_constraint :reward_ledger_entries, expression, name: CHECK_NAME, validate: false
  end
end
