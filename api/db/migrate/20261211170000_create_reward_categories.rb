# Slice C1-Shop: Rewards shop categories staff can manage (add, rename, reorder, hide), replacing
# the fixed list in RewardItem::CATEGORIES and the two CHECKs that copied it.
#
# Step 1 of 4 on the live reward_items table:
#   1. (this) the reward_categories table, seeded with today's five categories; the
#      reward_item_categories join table for "also show it under"; a nullable
#      reward_items.category_id with its foreign key added NOT VALID (no scan while ADD COLUMN's
#      ACCESS EXCLUSIVE lock is held); and a trigger that keeps category_id and the old category
#      string in step on every write, so the app still running during the deploy (which writes
#      only the string) never leaves a row without a category_id;
#   2. 20261211170100 backfills category_id and the join rows in batches, and builds the index
#      CONCURRENTLY;
#   3. 20261211170200 validates the foreign key in its own transaction (SHARE UPDATE EXCLUSIVE);
#   4. 20261211170300 makes category_id NOT NULL through a validated CHECK and drops the two old
#      CHECKs.
#
# The old `category` string column stays one more release as a read-only fallback: the trigger
# always rewrites it from category_id, so a rollback to the previous release still reads correct
# values. "Prize drawings" (slug raffle) is the one system category: its slug is fixed, and
# reward_items_raffle_category_matches_kind keeps it for prize drawings only.
class CreateRewardCategories < ActiveRecord::Migration[8.1]
  FK_NAME = "fk_reward_items_category".freeze
  DEFAULTS = [
    [ "hats", "Hats", 10, false ],
    [ "shirts", "Shirts", 20, false ],
    [ "outdoor", "Outdoor", 30, false ],
    [ "holiday", "Holiday", 40, false ],
    [ "raffle", "Prize drawings", 50, true ]
  ].freeze

  def up
    execute "SET LOCAL lock_timeout = '5s'"
    unless table_exists?(:reward_categories)
      create_table :reward_categories do |t|
        t.string :slug, null: false
        t.string :name, null: false
        t.integer :sort_order, null: false, default: 0
        t.boolean :active, null: false, default: true
        t.boolean :system, null: false, default: false
        t.timestamps
      end
      add_index :reward_categories, :slug, unique: true
      add_index :reward_categories, "lower((name)::text)", unique: true, name: "index_reward_categories_on_lower_name"
      add_index :reward_categories, :system, unique: true, where: "system", name: "index_reward_categories_one_system"
      add_index :reward_categories, %i[active sort_order]
      add_check_constraint :reward_categories, "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 40",
                           name: "reward_categories_slug_format"
      add_check_constraint :reward_categories, "char_length(btrim(name)) BETWEEN 1 AND 40",
                           name: "reward_categories_name_length"
      add_check_constraint :reward_categories, "sort_order >= 0", name: "reward_categories_sort_order_non_negative"
      # "new" and "all" are the computed rows the catalog adds; "raffle" belongs to the system row.
      add_check_constraint :reward_categories, "slug NOT IN ('new', 'all')", name: "reward_categories_reserved_slugs"
      add_check_constraint :reward_categories, "(NOT system) OR slug = 'raffle'", name: "reward_categories_system_slug"
    end
    execute(<<~SQL.squish)
      INSERT INTO reward_categories (slug, name, sort_order, active, system, created_at, updated_at)
      VALUES #{DEFAULTS.map { |slug, name, order, system| "(#{quote(slug)}, #{quote(name)}, #{order}, TRUE, #{system}, now(), now())" }.join(", ")}
      ON CONFLICT (slug) DO NOTHING
    SQL

    unless table_exists?(:reward_item_categories)
      create_table :reward_item_categories do |t|
        t.references :reward_item, null: false, index: false,
                                   foreign_key: { on_delete: :cascade, name: "fk_reward_item_categories_item" }
        # RESTRICT: a category an item still lists can't be deleted, even by a racing request.
        t.references :reward_category, null: false,
                                       foreign_key: { on_delete: :restrict, name: "fk_reward_item_categories_category" }
        t.datetime :created_at, null: false, default: -> { "now()" }
      end
      add_index :reward_item_categories, %i[reward_item_id reward_category_id], unique: true,
                                                                               name: "index_reward_item_categories_unique"
    end

    add_column :reward_items, :category_id, :bigint unless column_exists?(:reward_items, :category_id)
    unless foreign_key_exists?(:reward_items, name: FK_NAME)
      add_foreign_key :reward_items, :reward_categories, column: :category_id, name: FK_NAME,
                                                         on_delete: :restrict, validate: false
    end

    execute(<<~SQL)
      CREATE OR REPLACE FUNCTION sync_reward_item_category() RETURNS trigger AS $$
      BEGIN
        -- Old code writes only the string: find its category. New code writes category_id: the
        -- string follows it, so the two never disagree.
        IF NEW.category_id IS NULL
           OR (TG_OP = 'UPDATE' AND NEW.category IS DISTINCT FROM OLD.category
               AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id) THEN
          NEW.category_id := (SELECT id FROM reward_categories WHERE slug = NEW.category);
        END IF;
        IF NEW.category_id IS NOT NULL THEN
          NEW.category := COALESCE((SELECT slug FROM reward_categories WHERE id = NEW.category_id), NEW.category);
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    SQL
    execute "DROP TRIGGER IF EXISTS reward_items_sync_category ON reward_items"
    execute(<<~SQL.squish)
      CREATE TRIGGER reward_items_sync_category BEFORE INSERT OR UPDATE OF category, category_id ON reward_items
      FOR EACH ROW EXECUTE FUNCTION sync_reward_item_category()
    SQL
  end

  def down
    execute "SET LOCAL lock_timeout = '5s'"
    execute "DROP TRIGGER IF EXISTS reward_items_sync_category ON reward_items"
    execute "DROP FUNCTION IF EXISTS sync_reward_item_category()"
    remove_foreign_key :reward_items, name: FK_NAME if foreign_key_exists?(:reward_items, name: FK_NAME)
    remove_column :reward_items, :category_id if column_exists?(:reward_items, :category_id)
    drop_table :reward_item_categories if table_exists?(:reward_item_categories)
    drop_table :reward_categories if table_exists?(:reward_categories)
  end
end
