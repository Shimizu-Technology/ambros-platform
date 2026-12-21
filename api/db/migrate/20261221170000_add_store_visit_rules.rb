# Slice R4: dated store visits for Rewards pickups. The rules a member books under, with today's
# defaults:
#   site_settings.rewards_visit_window_minutes  how long each visit window is (120: two hours);
#   site_settings.rewards_visit_days_ahead      how many days ahead a member can book (14);
#   site_settings.rewards_visit_lead_minutes    no window may start sooner than this (60);
#   site_settings.rewards_missed_visit_policy   'hold': a missed window keeps the points until
#                                               staff rebook it or give them back; 'refund': the
#                                               older behavior (no-show and expiry refund);
#   pickup_stores.visit_window_capacity         visits per window at that store (NULL: no limit);
#   pickup_stores.closed_dates                  Guam dates the store takes no visits (holidays);
#   reward_redemptions.visit_missed_at          when staff marked a held visit as missed.
#
# Every column is new and has a constant default or is nullable, so adding it never rewrites a
# table. site_settings and pickup_stores hold a handful of rows, so their checks validate at once.
# Safe to run twice; down removes exactly what up added.
class AddStoreVisitRules < ActiveRecord::Migration[8.1]
  SETTING_CHECKS = {
    "site_settings_visit_window_minutes_range" =>
      "rewards_visit_window_minutes BETWEEN 30 AND 480 AND rewards_visit_window_minutes % 15 = 0",
    "site_settings_visit_days_ahead_range" => "rewards_visit_days_ahead BETWEEN 1 AND 60",
    "site_settings_visit_lead_minutes_range" => "rewards_visit_lead_minutes BETWEEN 0 AND 1440",
    "site_settings_missed_visit_policy_valid" => "rewards_missed_visit_policy IN ('hold', 'refund')"
  }.freeze
  STORE_CHECKS = {
    "pickup_stores_visit_window_capacity_range" =>
      "visit_window_capacity IS NULL OR visit_window_capacity BETWEEN 1 AND 1000",
    "pickup_stores_closed_dates_size" => "cardinality(closed_dates) <= 400"
  }.freeze

  def up
    add_column :site_settings, :rewards_visit_window_minutes, :integer, null: false, default: 120,
               if_not_exists: true
    add_column :site_settings, :rewards_visit_days_ahead, :integer, null: false, default: 14, if_not_exists: true
    add_column :site_settings, :rewards_visit_lead_minutes, :integer, null: false, default: 60, if_not_exists: true
    add_column :site_settings, :rewards_missed_visit_policy, :string, null: false, default: "hold",
               if_not_exists: true
    add_column :pickup_stores, :visit_window_capacity, :integer, if_not_exists: true
    add_column :pickup_stores, :closed_dates, :date, array: true, null: false, default: [], if_not_exists: true
    add_column :reward_redemptions, :visit_missed_at, :datetime, if_not_exists: true

    SETTING_CHECKS.each { |name, sql| add_check_constraint :site_settings, sql, name: name, if_not_exists: true }
    STORE_CHECKS.each { |name, sql| add_check_constraint :pickup_stores, sql, name: name, if_not_exists: true }
  end

  def down
    STORE_CHECKS.each_key { |name| remove_check_constraint :pickup_stores, name: name, if_exists: true }
    SETTING_CHECKS.each_key { |name| remove_check_constraint :site_settings, name: name, if_exists: true }

    remove_column :reward_redemptions, :visit_missed_at, if_exists: true
    remove_column :pickup_stores, :closed_dates, if_exists: true
    remove_column :pickup_stores, :visit_window_capacity, if_exists: true
    %i[rewards_missed_visit_policy rewards_visit_lead_minutes rewards_visit_days_ahead
       rewards_visit_window_minutes].each do |column|
      remove_column :site_settings, column, if_exists: true
    end
  end
end
