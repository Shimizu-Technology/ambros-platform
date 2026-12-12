# The optional Rewards daily limit: the most points one member can use in one Guam day. Blank (the
# default) means no limit, so nothing changes until an Owner or the marketing lead sets it.
# RewardRedemptionCreator checks it under the member's lock.
class AddRewardsDailyPointsCapToSiteSettings < ActiveRecord::Migration[8.1]
  def up
    # One row, but a short wait: a busy settings save makes this fail fast instead of queueing.
    execute "SET LOCAL lock_timeout = '5s'"
    add_column :site_settings, :rewards_daily_points_cap, :integer unless column_exists?(:site_settings, :rewards_daily_points_cap)
    execute <<~SQL
      ALTER TABLE site_settings DROP CONSTRAINT IF EXISTS site_settings_rewards_daily_points_cap_range;
      ALTER TABLE site_settings ADD CONSTRAINT site_settings_rewards_daily_points_cap_range
        CHECK (rewards_daily_points_cap IS NULL OR (rewards_daily_points_cap >= 1 AND rewards_daily_points_cap <= 1000000));
    SQL
  end

  def down
    execute "ALTER TABLE site_settings DROP CONSTRAINT IF EXISTS site_settings_rewards_daily_points_cap_range"
    remove_column :site_settings, :rewards_daily_points_cap if column_exists?(:site_settings, :rewards_daily_points_cap)
  end
end
