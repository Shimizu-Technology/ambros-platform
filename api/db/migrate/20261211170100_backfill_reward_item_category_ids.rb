# Slice C1-Shop, step 2 of 4: fills reward_items.category_id from the old category string and the
# reward_item_categories join rows from also_in_categories, then indexes category_id.
#
# Outside a transaction, so each batch commits on its own and holds its row locks only briefly
# (the shop takes bookings meanwhile), and so the index can be built CONCURRENTLY. Every step is
# safe to run again: only rows still missing a category_id are touched, join rows that already
# exist are skipped, and an index a failed run left INVALID is dropped and built again.
class BackfillRewardItemCategoryIds < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  BATCH = 500
  INDEX = "index_reward_items_on_category_id".freeze

  def up
    execute "SET lock_timeout = '5s'"
    max_id = select_value("SELECT COALESCE(MAX(id), 0) FROM reward_items").to_i
    (0..max_id).step(BATCH) do |from|
      to = from + BATCH
      execute(<<~SQL.squish)
        UPDATE reward_items SET category_id = c.id
        FROM reward_categories c
        WHERE c.slug = reward_items.category AND reward_items.category_id IS NULL
          AND reward_items.id > #{from} AND reward_items.id <= #{to}
      SQL
      execute(<<~SQL.squish)
        INSERT INTO reward_item_categories (reward_item_id, reward_category_id, created_at)
        SELECT i.id, c.id, now()
        FROM reward_items i
        CROSS JOIN LATERAL unnest(i.also_in_categories) AS extra(slug)
        JOIN reward_categories c ON c.slug = extra.slug
        WHERE i.id > #{from} AND i.id <= #{to} AND c.id IS DISTINCT FROM i.category_id AND NOT c.system
          AND i.kind <> 'raffle'
        ON CONFLICT (reward_item_id, reward_category_id) DO NOTHING
      SQL
    end

    if index_valid?(INDEX) == false
      execute "DROP INDEX CONCURRENTLY IF EXISTS #{quote_table_name(INDEX)}"
    end
    add_index :reward_items, :category_id, name: INDEX, algorithm: :concurrently, if_not_exists: true
  ensure
    execute "RESET lock_timeout"
  end

  # The values stay (category_id is still nullable here and the trigger keeps it in step); only
  # the index goes, as step 1 had it.
  def down
    execute "SET lock_timeout = '5s'"
    remove_index :reward_items, name: INDEX, algorithm: :concurrently, if_exists: true
  ensure
    execute "RESET lock_timeout"
  end

  private

  def index_valid?(name)
    value = select_value(<<~SQL.squish)
      SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = #{quote(name)}
    SQL
    value.nil? ? nil : value == true
  end
end
