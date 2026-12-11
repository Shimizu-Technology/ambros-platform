# Slice Q6: the QR cards list counts each batch's claims (claimed, last claim, claims this week).
# With 5,000-card batches that should read only claimed codes, so a partial index on the batch
# holds just those. Built CONCURRENTLY so claims keep going while it builds; that can't run inside a
# transaction, hence its own migration.
class AddClaimedIndexToRewardQrCodes < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX_NAME = "index_reward_qr_codes_claimed_by_batch".freeze

  def change
    add_index :reward_qr_codes, %i[reward_qr_batch_id claimed_at], where: "claimed_at IS NOT NULL",
                                                                   name: INDEX_NAME, algorithm: :concurrently,
                                                                   if_not_exists: true
  end
end
