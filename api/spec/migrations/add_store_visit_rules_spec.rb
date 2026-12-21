require "rails_helper"
require Rails.root.join("db/migrate/20261221170000_add_store_visit_rules")

# Slice R4: the store visit rule columns. Additive (defaults or NULL, no table rewrite), safe to run
# twice, and down removes exactly what up added. Runs outside the usual transaction and leaves the
# columns in place.
RSpec.describe AddStoreVisitRules do
  self.use_transactional_tests = false

  def migrate(direction)
    # disable_ddl_transaction!: each phase commits on its own, as on deploy (no wrapping transaction).
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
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
    # Today's behavior with nothing configured: 2-hour windows, 21 days ahead from tomorrow, expiry refunds.
    expect(defaults.values_at("rewards_visit_window_minutes", "rewards_visit_days_ahead", "rewards_visit_same_day",
                              "rewards_visit_lead_minutes", "rewards_missed_visit_policy").map(&:default))
      .to eq(%w[120 21 false 0 refund])
    expect(described_class.disable_ddl_transaction).to be(true)
    expect(connection.columns(:pickup_stores).find { |c| c.name == "visit_window_capacity" }.null).to be(true)
    expect(checks(:site_settings)).to include(*described_class::SETTING_CHECKS.keys)
    expect(checks(:pickup_stores)).to include(*described_class::STORE_CHECKS.keys)
    validated = ->(table) { connection.check_constraints(table).select(&:validated?).map(&:name) }
    expect(validated.(:site_settings)).to include(*described_class::SETTING_CHECKS.keys)
    expect(validated.(:pickup_stores)).to include(*described_class::STORE_CHECKS.keys)
  end

  it "validates a check left NOT VALID by an interrupted run" do
    name = "pickup_stores_closed_dates_size"
    connection.remove_check_constraint(:pickup_stores, name: name)
    connection.add_check_constraint(:pickup_stores, described_class::STORE_CHECKS[name], name: name, validate: false)
    expect(connection.check_constraints(:pickup_stores).find { |c| c.name == name }).not_to be_validated

    migrate(:up)
    expect(connection.check_constraints(:pickup_stores).find { |c| c.name == name }).to be_validated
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
