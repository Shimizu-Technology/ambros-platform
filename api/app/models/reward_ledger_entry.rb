# Append-only Rewards points ledger (spec §3). A member's balance is the sum of delta_points.
# The database refuses UPDATE always, and DELETE or TRUNCATE outside the preview purge
# (protect_reward_ledger_entries); these model guards fail the same way, earlier.
class RewardLedgerEntry < ApplicationRecord
  ENTRY_KINDS = %w[qr_claim].freeze
  PURGE_SETTING = "ambros.reward_ledger_purge".freeze

  belongs_to :consumer_account
  belongs_to :reward_qr_code, optional: true

  validates :entry_kind, inclusion: { in: ENTRY_KINDS }
  validates :delta_points, numericality: { only_integer: true, other_than: 0 }
  validates :idempotency_key, :reason, presence: true

  before_update { raise ActiveRecord::ReadOnlyRecord, "reward_ledger_entries is append-only" }
  before_destroy { raise ActiveRecord::ReadOnlyRecord, "reward_ledger_entries is append-only" }

  def self.balance_for(consumer_account_id)
    where(consumer_account_id: consumer_account_id).sum(:delta_points)
  end

  def self.qr_claim_key(reward_qr_code_id)
    "qr_claim:#{reward_qr_code_id}"
  end

  # Opens the database's purge window for the rest of the CURRENT transaction (SET LOCAL). The
  # trigger still refuses unless platform_runtime_markers says preview, development or test.
  # Only PreviewPiiPurgeJob (and spec cleanup) calls this.
  def self.allow_purge_in_current_transaction!
    raise ArgumentError, "needs an open transaction" unless connection.transaction_open?

    connection.execute("SET LOCAL #{PURGE_SETTING} = 'on'")
  end
end
