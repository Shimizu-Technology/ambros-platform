require "rails_helper"
require Rails.root.join("db/migrate/20261211150000_add_dispatch_to_reward_redemptions")
require Rails.root.join("db/migrate/20261211150050_validate_reward_redemptions_dispatched_by_fk")
require Rails.root.join("db/migrate/20261211150100_add_reward_redemptions_dispatched_by_index")
require Rails.root.join("db/migrate/20261211150200_add_reward_redemptions_created_at_id_index")

# Slice R5: the "Sent to store" columns on the live reward_redemptions table, their foreign key
# (added NOT VALID, validated in its own migration), and two indexes built CONCURRENTLY (which
# PostgreSQL refuses inside a transaction), so these examples run outside the usual one. They only
# touch these columns and indexes, and leave them in place.
RSpec.describe "Reward redemptions dispatch migrations" do
  self.use_transactional_tests = false

  let(:fk) { "fk_reward_redemptions_dispatched_by" }

  def migrate(migration, direction)
    ActiveRecord::Migration.suppress_messages do
      # The way the migrator runs a migration: inside a transaction unless it opts out.
      if migration.disable_ddl_transaction
        migration.new.migrate(direction)
      else
        ActiveRecord::Base.transaction { migration.new.migrate(direction) }
      end
    end
  end

  def connection = ActiveRecord::Base.connection

  def index_valid(name)
    connection.select_value(<<~SQL.squish)
      SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = '#{name}'
    SQL
  end

  def fk_row
    connection.select_one("SELECT convalidated, confdeltype FROM pg_constraint WHERE conname = '#{fk}'")
  end

  def sql_during
    statements = []
    subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") { |*, payload| statements << payload[:sql] }
    yield
    statements
  ensure
    ActiveSupport::Notifications.unsubscribe(subscriber)
  end

  after do
    migrate(AddDispatchToRewardRedemptions, :up)
    migrate(ValidateRewardRedemptionsDispatchedByFk, :up)
    migrate(AddRewardRedemptionsDispatchedByIndex, :up)
    migrate(AddRewardRedemptionsCreatedAtIdIndex, :up)
    RewardRedemption.reset_column_information
  end

  it "adds nullable columns with a NOT VALID key, then validates it in its own migration, safely twice" do
    migrate(AddRewardRedemptionsDispatchedByIndex, :down)
    migrate(ValidateRewardRedemptionsDispatchedByFk, :down)
    migrate(AddDispatchToRewardRedemptions, :down)
    RewardRedemption.reset_column_information
    expect(RewardRedemption.column_names).not_to include("dispatched_at", "dispatched_by_id")

    added = sql_during do
      migrate(AddDispatchToRewardRedemptions, :up)
      migrate(AddDispatchToRewardRedemptions, :up)
    end
    # No scan of the table while ADD COLUMN's lock is held.
    expect(added.grep(/VALIDATE CONSTRAINT/)).to be_empty
    expect(added.grep(/lock_timeout = '5s'/)).not_to be_empty
    RewardRedemption.reset_column_information
    columns = RewardRedemption.columns_hash
    expect(columns["dispatched_at"]).to have_attributes(null: true, default: nil)
    expect(columns["dispatched_by_id"]).to have_attributes(null: true, default: nil)
    expect(fk_row).to eq("convalidated" => false, "confdeltype" => "n")

    validated = sql_during do
      migrate(ValidateRewardRedemptionsDispatchedByFk, :up)
      migrate(ValidateRewardRedemptionsDispatchedByFk, :up)
    end
    expect(validated.grep(/VALIDATE CONSTRAINT "#{fk}"/).size).to eq(1)
    expect(validated.grep(/lock_timeout = '5s'/).size).to eq(2)
    expect(fk_row).to eq("convalidated" => true, "confdeltype" => "n")
  end

  [ AddRewardRedemptionsDispatchedByIndex, AddRewardRedemptionsCreatedAtIdIndex ].each do |migration|
    it "#{migration.name} builds its index concurrently and rebuilds an INVALID leftover" do
      index = migration::INDEX
      expect(migration.disable_ddl_transaction).to be(true)
      migrate(migration, :up)
      expect(index_valid(index)).to be(true)

      # What a cancelled CONCURRENTLY build leaves behind.
      connection.execute("UPDATE pg_index SET indisvalid = false WHERE indexrelid = '#{index}'::regclass")
      expect(index_valid(index)).to be(false)

      statements = sql_during { migrate(migration, :up) }
      expect(statements.grep(/DROP INDEX CONCURRENTLY IF EXISTS public.#{index}/).size).to eq(1)
      expect(statements.grep(/CREATE INDEX CONCURRENTLY IF NOT EXISTS #{index}/).size).to eq(1)
      expect(index_valid(index)).to be(true)
    end
  end

  it "orders the Pickups list index newest first" do
    definition = connection.select_value(
      "SELECT indexdef FROM pg_indexes WHERE indexname = '#{AddRewardRedemptionsCreatedAtIdIndex::INDEX}'"
    )
    expect(definition).to include("(created_at DESC, id DESC)")
  end
end
