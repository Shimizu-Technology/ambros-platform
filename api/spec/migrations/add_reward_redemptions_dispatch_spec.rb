require "rails_helper"
require Rails.root.join("db/migrate/20261211150000_add_dispatch_to_reward_redemptions")
require Rails.root.join("db/migrate/20261211150100_add_reward_redemptions_dispatched_by_index")

# Slice R5: the "Sent to store" columns on the live reward_redemptions table, and their index, built
# CONCURRENTLY (which PostgreSQL refuses inside a transaction), so these examples run outside the
# usual one. They only touch these two columns and this one index, and leave them in place.
RSpec.describe "Reward redemptions dispatch migrations" do
  self.use_transactional_tests = false

  let(:index_name) { AddRewardRedemptionsDispatchedByIndex::INDEX }

  def migrate(migration, direction)
    ActiveRecord::Migration.suppress_messages { migration.new.migrate(direction) }
  end

  def connection = ActiveRecord::Base.connection

  def index_valid
    connection.select_value(<<~SQL.squish)
      SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = '#{index_name}'
    SQL
  end

  after do
    migrate(AddDispatchToRewardRedemptions, :up)
    migrate(AddRewardRedemptionsDispatchedByIndex, :up)
    RewardRedemption.reset_column_information
  end

  it "adds nullable columns with no default and a validated SET NULL foreign key, safely twice" do
    migrate(AddRewardRedemptionsDispatchedByIndex, :down)
    migrate(AddDispatchToRewardRedemptions, :down)
    RewardRedemption.reset_column_information
    expect(RewardRedemption.column_names).not_to include("dispatched_at", "dispatched_by_id")

    migrate(AddDispatchToRewardRedemptions, :up)
    migrate(AddDispatchToRewardRedemptions, :up)
    RewardRedemption.reset_column_information
    columns = RewardRedemption.columns_hash
    expect(columns["dispatched_at"]).to have_attributes(null: true, default: nil)
    expect(columns["dispatched_by_id"]).to have_attributes(null: true, default: nil)
    fk = connection.select_one(<<~SQL.squish)
      SELECT convalidated, confdeltype FROM pg_constraint WHERE conname = 'fk_reward_redemptions_dispatched_by'
    SQL
    expect(fk).to eq("convalidated" => true, "confdeltype" => "n")
  end

  it "builds the index concurrently and rebuilds an INVALID leftover" do
    expect(AddRewardRedemptionsDispatchedByIndex.disable_ddl_transaction).to be(true)
    migrate(AddRewardRedemptionsDispatchedByIndex, :up)
    expect(index_valid).to be(true)

    # What a cancelled CONCURRENTLY build leaves behind.
    connection.execute("UPDATE pg_index SET indisvalid = false WHERE indexrelid = '#{index_name}'::regclass")
    expect(index_valid).to be(false)

    statements = []
    subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") { |*, payload| statements << payload[:sql] }
    begin
      migrate(AddRewardRedemptionsDispatchedByIndex, :up)
    ensure
      ActiveSupport::Notifications.unsubscribe(subscriber)
    end
    expect(statements.grep(/DROP INDEX CONCURRENTLY IF EXISTS public.#{index_name}/).size).to eq(1)
    expect(statements.grep(/CREATE INDEX CONCURRENTLY IF NOT EXISTS #{index_name}/).size).to eq(1)
    expect(index_valid).to be(true)
  end
end
