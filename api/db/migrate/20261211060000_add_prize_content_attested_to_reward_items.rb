# LC-25 prize content guard: staff confirm, on every Rewards item, that the prize is not an
# alcoholic beverage, a voucher for alcohol, or a tobacco or nicotine product (11 GCA §3405 bars
# giving away alcohol in connection with a business; 21 CFR 1140.16(d)(1) bars free tobacco
# samples). Production refuses to save a shown item without it (RewardItem#prize_attestation).
# Existing rows start unconfirmed: staff tick the box the next time they edit each item.
class AddPrizeContentAttestedToRewardItems < ActiveRecord::Migration[8.1]
  def change
    add_column :reward_items, :prize_content_attested, :boolean, default: false, null: false
  end
end
