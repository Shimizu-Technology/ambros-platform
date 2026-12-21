# A durable identity even for a zero opening balance (the ledger forbids zero entries).
class RewardImportMember < ApplicationRecord
  belongs_to :consumer_account
  encrypts :legacy_member_id, deterministic: true

  def entries
    RewardLedgerEntry.where(consumer_account_id: consumer_account_id, import_batch_id: batch_id)
  end
end
