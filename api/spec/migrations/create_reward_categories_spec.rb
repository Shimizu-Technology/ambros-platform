require "rails_helper"
require Rails.root.join("db/migrate/20261211170000_create_reward_categories")
require Rails.root.join("db/migrate/20261211170100_backfill_reward_item_category_ids")
require Rails.root.join("db/migrate/20261211170200_validate_reward_items_category_fk")
require Rails.root.join("db/migrate/20261211170300_drop_reward_items_category_checks")

# Slice C1-Shop: reward categories move from two CHECKs to a table and foreign keys on the live
# reward_items table, in four steps. The backfill builds its index CONCURRENTLY (refused inside a
# transaction), so these examples run outside the usual one and clean up their own rows.
RSpec.describe "Reward categories migrations" do
  self.use_transactional_tests = false

  def steps
    [ CreateRewardCategories, BackfillRewardItemCategoryIds, ValidateRewardItemsCategoryFk, DropRewardItemsCategoryChecks ]
  end

  def migrate(migration, direction)
    ActiveRecord::Migration.suppress_messages do
      if migration.disable_ddl_transaction
        migration.new.migrate(direction)
      else
        ActiveRecord::Base.transaction { migration.new.migrate(direction) }
      end
    end
  end

  def connection = ActiveRecord::Base.connection

  def all_down
    steps.reverse_each { |step| migrate(step, :down) }
    reset
  end

  def reset
    [ RewardItem, RewardCategory, RewardItemCategory ].each(&:reset_column_information)
  end

  def constraint(name)
    connection.select_one("SELECT convalidated FROM pg_constraint WHERE conname = #{connection.quote(name)}")
  end

  def sql_during
    statements = []
    subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") { |*, payload| statements << payload[:sql] }
    yield
    statements
  ensure
    ActiveSupport::Notifications.unsubscribe(subscriber)
  end

  # An item written the way the previous release does: only the category string.
  def legacy_item!(slug, kind:, category:, also_in: [])
    array = also_in.empty? ? "'{}'" : "ARRAY[#{also_in.map { |c| connection.quote(c) }.join(', ')}]::varchar[]"
    connection.select_value(<<~SQL.squish)
      INSERT INTO reward_items (slug, title, short_name, kind, category, also_in_categories, points_cost, stock_qty,
                                created_at, updated_at)
      VALUES (#{connection.quote(slug)}, 'Spec', 'spec', #{connection.quote(kind)}, #{connection.quote(category)},
              #{array}, 10, 1, now(), now())
      RETURNING id
    SQL
  end

  def row(id)
    connection.select_one("SELECT category, category_id FROM reward_items WHERE id = #{Integer(id)}")
  end

  def category_id(slug)
    connection.select_value("SELECT id FROM reward_categories WHERE slug = #{connection.quote(slug)}")
  end

  # Rolling back drops reward_item_categories, so the rows a seeded database had there come back
  # with their own ids afterwards (the committed-rows guard compares ids).
  before do
    @saved_links = connection.select_rows("SELECT id, reward_item_id, reward_category_id FROM reward_item_categories ORDER BY id")
  end

  after do
    connection.execute("DELETE FROM reward_items WHERE slug LIKE 'spec-mig-%'") if connection.column_exists?(:reward_items, :id)
    steps.each { |step| migrate(step, :up) }
    connection.execute("DELETE FROM reward_categories WHERE slug LIKE 'spec-mig-%'")
    connection.execute("DELETE FROM reward_item_categories")
    @saved_links.each do |id, item_id, category_id|
      connection.execute(<<~SQL.squish)
        INSERT INTO reward_item_categories (id, reward_item_id, reward_category_id, created_at)
        VALUES (#{Integer(id)}, #{Integer(item_id)}, #{Integer(category_id)}, now())
      SQL
    end
    connection.execute("SELECT setval('reward_item_categories_id_seq', GREATEST((SELECT MAX(id) FROM reward_item_categories), 1))")
    reset
    RewardCategory.ensure_defaults!
  end

  it "adds the table and a NOT VALID key, backfills in batches, validates in its own step, then drops the CHECKs" do
    all_down
    hat = legacy_item!("spec-mig-hat", kind: "merch", category: "hats", also_in: %w[holiday outdoor])
    drawing = legacy_item!("spec-mig-draw", kind: "raffle", category: "raffle")

    created = sql_during { 2.times { migrate(CreateRewardCategories, :up) } }
    expect(created.grep(/VALIDATE CONSTRAINT/)).to be_empty
    expect(created.grep(/lock_timeout = '5s'/)).not_to be_empty
    expect(connection.select_values("SELECT slug FROM reward_categories ORDER BY sort_order"))
      .to eq(%w[hats shirts outdoor holiday raffle])
    expect(connection.select_value("SELECT slug FROM reward_categories WHERE system")).to eq("raffle")
    expect(constraint("fk_reward_items_category")).to eq("convalidated" => false)
    expect(row(hat)["category_id"]).to be_nil

    # The previous release keeps writing only the string during the deploy: the trigger fills the id.
    during_deploy = legacy_item!("spec-mig-tee", kind: "merch", category: "shirts")
    expect(row(during_deploy)).to eq("category" => "shirts", "category_id" => category_id("shirts"))

    backfill = sql_during { 2.times { migrate(BackfillRewardItemCategoryIds, :up) } }
    expect(backfill.grep(/UPDATE reward_items SET category_id/).size).to be >= 2
    expect(row(hat)).to eq("category" => "hats", "category_id" => category_id("hats"))
    expect(row(drawing)).to eq("category" => "raffle", "category_id" => category_id("raffle"))
    extra = connection.select_values(<<~SQL.squish)
      SELECT c.slug FROM reward_item_categories l JOIN reward_categories c ON c.id = l.reward_category_id
      WHERE l.reward_item_id = #{Integer(hat)} ORDER BY c.slug
    SQL
    expect(extra).to eq(%w[holiday outdoor])

    # The previous release changes the extra categories after the backfill: the join rows follow.
    connection.execute("UPDATE reward_items SET also_in_categories = ARRAY['shirts']::varchar[] WHERE id = #{Integer(hat)}")
    expect(connection.select_values(<<~SQL.squish)).to eq(%w[shirts])
      SELECT c.slug FROM reward_item_categories l JOIN reward_categories c ON c.id = l.reward_category_id
      WHERE l.reward_item_id = #{Integer(hat)}
    SQL
    expect(connection.select_value(<<~SQL.squish)).to be(true)
      SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relname = 'index_reward_items_on_category_id'
    SQL

    validated = sql_during { 2.times { migrate(ValidateRewardItemsCategoryFk, :up) } }
    expect(validated.grep(/VALIDATE CONSTRAINT "fk_reward_items_category"/).size).to eq(1)
    expect(constraint("fk_reward_items_category")).to eq("convalidated" => true)
    expect(constraint("reward_items_category_id_not_null")).to eq("convalidated" => false)

    2.times { migrate(DropRewardItemsCategoryChecks, :up) }
    reset
    expect(RewardItem.columns_hash["category_id"].null).to be(false)
    expect(constraint("reward_items_category_id_not_null")).to be_nil
    expect(constraint("reward_items_valid_category")).to be_nil
    expect(constraint("reward_items_valid_also_in_categories")).to be_nil

    # The key holds: no unknown category, and a category in use can't be deleted.
    savepoint = ->(sql) { connection.transaction(requires_new: true) { connection.execute(sql) } }
    expect { savepoint.call("UPDATE reward_items SET category_id = 999999 WHERE id = #{Integer(hat)}") }
      .to raise_error(ActiveRecord::InvalidForeignKey)
    # Shirts is the hat's extra category now (the old-style write above).
    expect { savepoint.call("DELETE FROM reward_categories WHERE slug = 'shirts'") }
      .to raise_error(ActiveRecord::InvalidForeignKey)
    # A category staff add is now allowed, where the old CHECK refused it.
    connection.execute(<<~SQL.squish)
      INSERT INTO reward_categories (slug, name, sort_order, created_at, updated_at)
      VALUES ('spec-mig-beach', 'Spec beach', 60, now(), now())
    SQL
    connection.execute("UPDATE reward_items SET category_id = #{category_id('spec-mig-beach')} WHERE id = #{Integer(hat)}")
    expect(row(hat)).to eq("category" => "spec-mig-beach", "category_id" => category_id("spec-mig-beach"))
    # Only prize drawings use the system category, still at the database.
    expect { savepoint.call("UPDATE reward_items SET category_id = #{category_id('raffle')} WHERE id = #{Integer(hat)}") }
      .to raise_error(ActiveRecord::StatementInvalid, /raffle_category_matches_kind/)

    # Rolling back is refused while an item uses a category staff added.
    expect { migrate(DropRewardItemsCategoryChecks, :down) }
      .to raise_error(ActiveRecord::IrreversibleMigration, /1 reward item\(s\) use a category staff added/)
    expect(constraint("reward_items_valid_category")).to be_nil
  end

  it "rolls back and forward again with the data in place" do
    hat = legacy_item!("spec-mig-round", kind: "merch", category: "outdoor", also_in: %w[holiday])

    expect { steps.reverse_each { |step| migrate(step, :down) } }.not_to raise_error
    reset
    expect(RewardItem.column_names).not_to include("category_id")
    expect(connection.table_exists?(:reward_categories)).to be(false)
    expect(constraint("reward_items_valid_category")).to eq("convalidated" => false)
    expect(connection.select_value("SELECT category FROM reward_items WHERE id = #{Integer(hat)}")).to eq("outdoor")

    expect { steps.each { |step| migrate(step, :up) } }.not_to raise_error
    reset
    expect(row(hat)).to eq("category" => "outdoor", "category_id" => category_id("outdoor"))
    expect(connection.select_value("SELECT COUNT(*) FROM reward_item_categories WHERE reward_item_id = #{Integer(hat)}")).to eq(1)
    expect(RewardItem.find(hat).reward_category.name).to eq("Outdoor")
  end
end
