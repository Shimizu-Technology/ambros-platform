# Slice R4: dated store visits for Rewards pickups. The rules a member books under. With nothing
# configured they keep today's behavior exactly:
#   site_settings.rewards_visit_window_minutes  how long each visit window is (120: two hours);
#   site_settings.rewards_visit_days_ahead      how many days ahead a member can book (21);
#   site_settings.rewards_visit_same_day        whether a member can book today (false: from tomorrow);
#   site_settings.rewards_visit_lead_minutes    on a same-day booking, no window may start sooner
#                                               than this (0);
#   site_settings.rewards_missed_visit_policy   'refund': a no-show refunds at once and a pickup
#                                               nobody collected expires with its points back 7 days
#                                               after its window (today); 'hold': a missed window
#                                               keeps the points until staff rebook it or give them back;
#   pickup_stores.visit_window_capacity         visits per window at that store (NULL: no limit);
#   pickup_stores.closed_dates                  Guam dates the store takes no visits (holidays);
#   reward_redemptions.visit_missed_at          when staff marked a held visit as missed.
#
# Every column is new and has a constant default or is nullable, so adding it never rewrites a
# table. Like 20261221090000: no wrapping transaction, one short phase per table with its own lock
# and statement timeouts, checks added NOT VALID and validated in a later phase. Each phase can be
# retried; down removes exactly what up added.
class AddStoreVisitRules < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  SETTING_COLUMNS = {
    rewards_visit_window_minutes: [ :integer, { null: false, default: 120 } ],
    rewards_visit_days_ahead: [ :integer, { null: false, default: 21 } ],
    rewards_visit_same_day: [ :boolean, { null: false, default: false } ],
    rewards_visit_lead_minutes: [ :integer, { null: false, default: 0 } ],
    rewards_missed_visit_policy: [ :string, { null: false, default: "refund" } ]
  }.freeze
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
    phase do
      SETTING_COLUMNS.each { |name, (type, options)| add_column :site_settings, name, type, **options, if_not_exists: true }
      add_checks(:site_settings, SETTING_CHECKS)
    end
    phase do
      add_column :pickup_stores, :visit_window_capacity, :integer, if_not_exists: true
      add_column :pickup_stores, :closed_dates, :date, array: true, null: false, default: [], if_not_exists: true
      add_checks(:pickup_stores, STORE_CHECKS)
    end
    phase { add_column :reward_redemptions, :visit_missed_at, :datetime, if_not_exists: true }

    { site_settings: SETTING_CHECKS, pickup_stores: STORE_CHECKS }.each do |table, checks|
      checks.each_key do |name|
        phase do
          next if connection.check_constraints(table).find { |check| check.name == name }&.validated?

          validate_check_constraint table, name: name
        end
      end
    end
  end

  def down
    phase { remove_column :reward_redemptions, :visit_missed_at, if_exists: true }
    phase do
      STORE_CHECKS.each_key { |name| remove_check_constraint :pickup_stores, name: name, if_exists: true }
      remove_column :pickup_stores, :closed_dates, if_exists: true
      remove_column :pickup_stores, :visit_window_capacity, if_exists: true
    end
    phase do
      SETTING_CHECKS.each_key { |name| remove_check_constraint :site_settings, name: name, if_exists: true }
      SETTING_COLUMNS.keys.reverse_each { |name| remove_column :site_settings, name, if_exists: true }
    end
  end

  private

  # By name: Rails' if_not_exists also compares validate:, so it would add a validated check again.
  def add_checks(table, checks)
    existing = connection.check_constraints(table).map(&:name)
    checks.each do |name, sql|
      add_check_constraint table, sql, name: name, validate: false unless existing.include?(name)
    end
  end

  def phase
    connection.transaction(requires_new: true) do
      execute "SET LOCAL lock_timeout = '5s'"
      execute "SET LOCAL statement_timeout = '60s'"
      yield
    end
  end
end
