require "rails_helper"
require Rails.root.join("db/migrate/20261221170000_add_store_visit_rules")

# Slice R4: the store visit rule columns. Additive (defaults or NULL, no table rewrite), safe to run
# twice, and down removes exactly what up added. Runs outside the usual transaction and leaves the
# columns in place.
RSpec.describe AddStoreVisitRules do
  self.use_transactional_tests = false

  def migrate(direction)
    ActiveRecord::Migration.suppress_messages do
      ActiveRecord::Base.transaction { described_class.new.migrate(direction) }
    end
    [ SiteSetting, PickupStore, RewardRedemption ].each(&:reset_column_information)
    # The columns were dropped and added again outside a transaction: statements this connection
    # prepared earlier would read the old row shape ("cached plan must not change result type").
    connection.clear_cache!
  end

  def connection = ActiveRecord::Base.connection

  def checks(table) = connection.check_constraints(table).map(&:name)

  after { migrate(:up) }

  it "adds the columns with today's defaults and their checks, twice without error, and down removes them" do
    migrate(:down)
    expect(connection.column_exists?(:site_settings, :rewards_visit_window_minutes)).to be(false)
    expect(connection.column_exists?(:pickup_stores, :closed_dates)).to be(false)
    expect(connection.column_exists?(:reward_redemptions, :visit_missed_at)).to be(false)
    expect(checks(:site_settings)).not_to include("site_settings_visit_window_minutes_range")
    expect(checks(:pickup_stores)).not_to include("pickup_stores_visit_window_capacity_range")

    migrate(:up)
    migrate(:up)
    defaults = connection.columns(:site_settings).index_by(&:name)
    expect(defaults.values_at("rewards_visit_window_minutes", "rewards_visit_days_ahead", "rewards_visit_lead_minutes",
                              "rewards_missed_visit_policy").map(&:default)).to eq(%w[120 14 60 hold])
    expect(connection.columns(:pickup_stores).find { |c| c.name == "visit_window_capacity" }.null).to be(true)
    expect(checks(:site_settings)).to include(*described_class::SETTING_CHECKS.keys)
    expect(checks(:pickup_stores)).to include(*described_class::STORE_CHECKS.keys)
  end

  it "backs the ranges in the database" do
    setting = SiteSetting.ensure_defaults!
    expect { setting.update_columns(rewards_visit_window_minutes: 100) }.to raise_error(ActiveRecord::StatementInvalid, /visit_window_minutes_range/)
    expect { setting.update_columns(rewards_missed_visit_policy: "forget") }.to raise_error(ActiveRecord::StatementInvalid, /missed_visit_policy_valid/)
    store = shop_store!(slug: "spec-migration-visit-store")
    expect { store.update_columns(visit_window_capacity: 0) }.to raise_error(ActiveRecord::StatementInvalid, /visit_window_capacity_range/)
  ensure
    PickupStore.where(slug: "spec-migration-visit-store").delete_all
  end
end
