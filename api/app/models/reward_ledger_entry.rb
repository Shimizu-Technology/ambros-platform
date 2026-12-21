# Append-only Rewards points ledger (spec §3). A member's balance is the sum of delta_points.
# The database refuses UPDATE always, and DELETE or TRUNCATE outside the preview purge
# (protect_reward_ledger_entries); these model guards fail the same way, earlier.
class RewardLedgerEntry < ApplicationRecord
  ENTRY_KINDS = %w[qr_claim legacy_code_claim redemption redemption_refund staff_adjustment legacy_opening_balance legacy_adjustment legacy_reversal].freeze
  encrypts :legacy_member_id
  # Slice M2: why staff changed a member's points. The database CHECK holds the same list.
  ADJUSTMENT_REASONS = {
    "lost_or_damaged_card" => "lost or damaged card",
    "scan_failed" => "scan failed",
    "goodwill" => "goodwill",
    "correction" => "correction",
    "other" => "other"
  }.freeze
  PURGE_SETTING = "ambros.reward_ledger_purge".freeze

  belongs_to :consumer_account
  belongs_to :reward_qr_code, optional: true
  belongs_to :reward_redemption, optional: true
  belongs_to :adjusted_by_staff_user, class_name: "StaffUser", optional: true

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

  # One spend and at most one refund per redemption; the unique idempotency_key and the partial
  # unique index on (reward_redemption_id, entry_kind) back both up in the database.
  def self.redemption_key(reward_redemption_id)
    "redemption:#{reward_redemption_id}"
  end

  # Scoped to the member: the same request key on two members makes two different keys, so neither
  # replays (or blocks) the other.
  def self.staff_adjustment_key(consumer_account_id, request_key)
    "staff_adjustment:#{consumer_account_id}:#{request_key}"
  end

  # What the member (and staff) read for an adjustment: "Adjusted by Current Guam: scan failed".
  def self.adjustment_words(reason)
    "Adjusted by Current Guam: #{ADJUSTMENT_REASONS.fetch(reason.to_s, "other")}"
  end

  def self.redemption_refund_key(reward_redemption_id)
    "redemption_refund:#{reward_redemption_id}"
  end

  # Opens the database's purge window for the rest of the CURRENT transaction (SET LOCAL). It raises
  # first when PLATFORM_MODE or the database marker says production (p2.08), and the trigger still
  # refuses unless platform_runtime_markers says preview, development or test.
  # Only PreviewPiiPurgeJob (and spec cleanup) calls this.
  def self.allow_purge_in_current_transaction!(env: ENV)
    raise ArgumentError, "needs an open transaction" unless connection.transaction_open?

    PlatformMode.refuse_production!("a reward_ledger_entries purge", env: env)

    connection.execute("SET LOCAL #{PURGE_SETTING} = 'on'")
  end
end
