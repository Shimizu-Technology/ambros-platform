# p2.06: the Current Guam Rewards shop (spec §3 pickup_stores, reward_items, reward_redemptions).
#
# * pickup_stores gains the address, hours and pickup weekdays the 4-step scheduler needs.
# * reward_items is the merch and raffle catalog. stock_qty can never go below zero
#   (CHECK stock_qty >= 0), and tobacco is blocked at the database layer exactly like
#   promotion_brands and reward_qr_batches: an item can never reference a tobacco brand (or a brand
#   whose category can't be read), a brand on any item can never be moved into tobacco, and a
#   category holding item brands can never be renamed to 'tobacco'.
# * reward_redemptions records each pickup (or raffle entry). expires_at is exactly the end of the
#   pickup window plus 7 days (CHECK). It never stores ID numbers or ID images.
# * reward_ledger_entries gains the two redemption kinds: a spend (negative) and its one refund
#   (positive), each at most once per redemption (partial unique index on
#   reward_redemption_id + entry_kind, plus the existing unique idempotency_key).
class CreateRewardItemsAndRedemptions < ActiveRecord::Migration[8.1]
  ITEM_CATEGORIES = %w[hats shirts outdoor holiday raffle].freeze

  def up
    add_column :pickup_stores, :address, :string
    add_column :pickup_stores, :hours_text, :string
    # Weekdays with pickup, 0 = Sunday (Pacific/Guam).
    add_column :pickup_stores, :pickup_weekdays, :integer, array: true, null: false, default: [ 1, 2, 3, 4, 5, 6 ]
    add_column :pickup_stores, :sort_order, :integer, null: false, default: 0
    # Synthetic fixture stores (seeds): never bookable, listed or promoted in production.
    add_column :pickup_stores, :is_sample, :boolean, null: false, default: false
    add_check_constraint :pickup_stores,
                         "cardinality(pickup_weekdays) BETWEEN 1 AND 7 AND pickup_weekdays <@ ARRAY[0,1,2,3,4,5,6]",
                         name: "pickup_stores_valid_weekdays"
    # NOT VALID: enforced on every new write, while a longer legacy name (the old loader had no
    # limit) can't abort this migration. Staff fix such a name through the admin, then
    # VALIDATE CONSTRAINT can run.
    add_check_constraint :pickup_stores, "char_length(name) BETWEEN 1 AND 120", name: "pickup_stores_name_length",
                                                                               validate: false

    create_table :reward_items do |t|
      t.string :slug, null: false
      t.string :title, null: false
      # Lowercase name used in copy: "15 to the trucker hat".
      t.string :short_name, null: false
      t.text :description
      t.string :kind, null: false
      t.string :category, null: false
      t.string :also_in_categories, array: true, null: false, default: []
      t.references :brand, foreign_key: { on_delete: :restrict }
      t.integer :points_cost, null: false
      # Sizes offered, e.g. ["S","M","L"]. Empty for one-size items.
      t.jsonb :sizes_json, null: false, default: []
      t.integer :stock_qty, null: false, default: 0
      t.integer :per_member_limit
      # Raffle items only: the (demo) draw date.
      t.datetime :draw_at
      # Raffle items only: the legal setup a live raffle needs (same names as promotions). Until
      # both are set, PLATFORM_MODE=production refuses raffle entries (RewardRedemptionCreator).
      t.string :official_rules_url
      t.text :sase_amoe_instructions
      t.references :media, foreign_key: { to_table: :media_assets, on_delete: :restrict }
      # A path under the Current Guam media prefix (merch photos), used when there's no media row.
      t.string :image_path
      t.string :image_alt
      t.boolean :image_framed, null: false, default: false
      t.boolean :is_new, null: false, default: false
      t.boolean :on_ladder, null: false, default: false
      t.integer :position, null: false, default: 0
      t.boolean :active, null: false, default: true
      t.boolean :is_sample, null: false, default: false
      t.references :created_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.references :updated_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }

      t.timestamps
    end

    add_index :reward_items, :slug, unique: true
    add_index :reward_items, %i[active position]
    add_check_constraint :reward_items, "stock_qty >= 0", name: "reward_items_stock_qty_non_negative"
    add_check_constraint :reward_items, "kind IN ('merch', 'raffle')", name: "reward_items_valid_kind"
    add_check_constraint :reward_items, "category IN (#{ITEM_CATEGORIES.map { |c| "'#{c}'" }.join(', ')})",
                         name: "reward_items_valid_category"
    add_check_constraint :reward_items, "(kind = 'raffle') = (category = 'raffle')",
                         name: "reward_items_raffle_category_matches_kind"
    add_check_constraint :reward_items,
                         "also_in_categories <@ ARRAY['hats','shirts','outdoor','holiday']::varchar[]",
                         name: "reward_items_valid_also_in_categories"
    add_check_constraint :reward_items, "points_cost BETWEEN 1 AND 100000", name: "reward_items_points_cost_range"
    add_check_constraint :reward_items, "per_member_limit IS NULL OR per_member_limit >= 1",
                         name: "reward_items_per_member_limit_positive"
    add_check_constraint :reward_items, "draw_at IS NULL OR kind = 'raffle'", name: "reward_items_draw_only_for_raffles"
    add_check_constraint :reward_items, "official_rules_url IS NULL OR official_rules_url ~ '^https://[^/?#[:space:]]+([/?#][^[:space:]]*)?$'",
                         name: "reward_items_official_rules_url_https"
    add_check_constraint :reward_items, "jsonb_typeof(sizes_json) = 'array'", name: "reward_items_sizes_array"
    add_check_constraint :reward_items, "char_length(title) BETWEEN 1 AND 120", name: "reward_items_title_length"
    add_check_constraint :reward_items, "char_length(short_name) BETWEEN 1 AND 60", name: "reward_items_short_name_length"
    add_check_constraint :reward_items,
                         "image_path IS NULL OR (image_path ~ '^[a-z0-9][a-z0-9/._-]{0,200}$' " \
                         "AND image_path !~ '(^|/)[.]{1,2}(/|$)' AND image_path !~ '//')",
                         name: "reward_items_image_path_format"

    create_table :reward_redemptions do |t|
      t.string :confirmation_code, null: false
      t.references :consumer_account, null: false, foreign_key: { on_delete: :restrict }
      t.references :reward_item, null: false, foreign_key: { on_delete: :restrict }
      # pickup: one item collected at a store. raffle_entry: entries in a (demo) draw, no pickup.
      t.string :kind, null: false
      t.integer :entries, null: false, default: 1
      t.integer :points_spent, null: false
      t.string :selected_size
      t.references :pickup_store, foreign_key: { on_delete: :restrict }
      t.date :pickup_date
      t.string :pickup_window
      t.datetime :pickup_window_ends_at
      t.datetime :expires_at
      t.string :status, null: false
      t.references :id_checked_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.datetime :id_checked_at
      t.datetime :cancelled_at
      t.references :cancelled_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.string :cancel_source
      t.datetime :expired_at
      t.bigint :refunded_ledger_entry_id
      # The member app's key for one confirmation intent: a retry after a lost response returns the
      # original redemption instead of charging again.
      t.string :request_key

      t.timestamps
    end

    add_index :reward_redemptions, :confirmation_code, unique: true
    add_index :reward_redemptions, %i[consumer_account_id request_key], unique: true, where: "request_key IS NOT NULL",
                                                                         name: "index_reward_redemptions_one_per_request_key"
    add_check_constraint :reward_redemptions, "request_key IS NULL OR request_key ~ '^[A-Za-z0-9_-]{8,64}$'",
                         name: "reward_redemptions_request_key_format"
    add_index :reward_redemptions, %i[status expires_at]
    add_index :reward_redemptions, %i[consumer_account_id reward_item_id]
    add_index :reward_redemptions, :refunded_ledger_entry_id, unique: true, where: "refunded_ledger_entry_id IS NOT NULL"
    add_check_constraint :reward_redemptions, "confirmation_code ~ '^CG-[A-Z0-9]{6}$'",
                         name: "reward_redemptions_confirmation_code_format"
    add_check_constraint :reward_redemptions, "kind IN ('pickup', 'raffle_entry')", name: "reward_redemptions_valid_kind"
    add_check_constraint :reward_redemptions,
                         "status IN ('pending_pickup', 'fulfilled', 'cancelled', 'expired', 'entered')",
                         name: "reward_redemptions_valid_status"
    add_check_constraint :reward_redemptions, "points_spent > 0", name: "reward_redemptions_points_positive"
    add_check_constraint :reward_redemptions, "entries BETWEEN 1 AND 10", name: "reward_redemptions_entries_range"
    add_check_constraint :reward_redemptions, "pickup_window IS NULL OR pickup_window IN ('am', 'mid', 'pm')",
                         name: "reward_redemptions_valid_window"
    add_check_constraint :reward_redemptions,
                         "cancel_source IS NULL OR cancel_source IN ('consumer', 'staff')",
                         name: "reward_redemptions_valid_cancel_source"
    add_check_constraint :reward_redemptions, <<~SQL.squish, name: "reward_redemptions_pickup_shape"
      kind <> 'pickup' OR (
        entries = 1 AND status <> 'entered' AND pickup_store_id IS NOT NULL AND pickup_date IS NOT NULL
        AND pickup_window IS NOT NULL AND pickup_window_ends_at IS NOT NULL
        AND expires_at IS NOT NULL AND expires_at = pickup_window_ends_at + interval '7 days'
      )
    SQL
    add_check_constraint :reward_redemptions, <<~SQL.squish, name: "reward_redemptions_raffle_entry_shape"
      kind <> 'raffle_entry' OR (
        status = 'entered' AND pickup_store_id IS NULL AND pickup_date IS NULL AND pickup_window IS NULL
        AND pickup_window_ends_at IS NULL AND expires_at IS NULL AND selected_size IS NULL
      )
    SQL
    add_check_constraint :reward_redemptions, "status <> 'cancelled' OR cancelled_at IS NOT NULL",
                         name: "reward_redemptions_cancelled_at_present"
    add_check_constraint :reward_redemptions, "status <> 'expired' OR expired_at IS NOT NULL",
                         name: "reward_redemptions_expired_at_present"

    add_reference :reward_ledger_entries, :reward_redemption, index: false,
                                                              foreign_key: { on_delete: :restrict }
    add_index :reward_ledger_entries, %i[reward_redemption_id entry_kind], unique: true,
                                                                           where: "reward_redemption_id IS NOT NULL",
                                                                           name: "index_reward_ledger_entries_one_per_redemption_kind"
    # The refund row a cancelled/expired redemption points at. Cleared by the preview purge before
    # it deletes ledger rows (the two tables reference each other).
    add_foreign_key :reward_redemptions, :reward_ledger_entries, column: :refunded_ledger_entry_id,
                                                                 on_delete: :restrict
    remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
    add_check_constraint :reward_ledger_entries,
                         "entry_kind IN ('qr_claim', 'redemption', 'redemption_refund')",
                         name: "reward_ledger_entries_valid_kind"
    add_check_constraint :reward_ledger_entries,
                         "entry_kind <> 'redemption' OR (reward_redemption_id IS NOT NULL AND delta_points < 0 AND reward_qr_code_id IS NULL)",
                         name: "reward_ledger_entries_redemption_shape"
    add_check_constraint :reward_ledger_entries,
                         "entry_kind <> 'redemption_refund' OR (reward_redemption_id IS NOT NULL AND delta_points > 0 AND reward_qr_code_id IS NULL)",
                         name: "reward_ledger_entries_redemption_refund_shape"

    execute <<~SQL
      -- Tobacco is blocked from the Rewards shop at the database layer (spec §4, 21 CFR 1140.34).
      -- Same locking as enforce_reward_qr_batch_brand_not_tobacco: the brand row FOR SHARE and its
      -- category FOR KEY SHARE, read separately, so a concurrent move into tobacco or a category
      -- rename either waits for this write or is seen by it. A brand whose category can't be read
      -- is refused too (unknown is never assumed safe).
      CREATE OR REPLACE FUNCTION enforce_reward_item_brand_not_tobacco()
      RETURNS trigger AS $$
      DECLARE
        category_id bigint;
        category_slug text;
        corporate_only boolean;
      BEGIN
        IF NEW.brand_id IS NULL THEN
          RETURN NEW;
        END IF;

        SELECT brand_category_id, is_tobacco_corporate_only
          INTO category_id, corporate_only
          FROM public.brands
         WHERE id = NEW.brand_id
           FOR SHARE;
        IF NOT FOUND THEN
          RETURN NEW; -- the brand_id foreign key reports a missing brand
        END IF;

        SELECT slug INTO category_slug FROM public.brand_categories WHERE id = category_id FOR KEY SHARE;

        IF category_slug IS NULL OR category_slug = 'tobacco' OR corporate_only IS NOT FALSE THEN
          RAISE EXCEPTION 'reward_items cannot reference a tobacco brand'
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER enforce_reward_item_brand_not_tobacco
      BEFORE INSERT OR UPDATE OF brand_id ON reward_items
      FOR EACH ROW
      EXECUTE FUNCTION enforce_reward_item_brand_not_tobacco();

      -- A brand on any reward item can never be moved into tobacco.
      CREATE OR REPLACE FUNCTION prevent_reward_item_brand_tobacco_reclassification()
      RETURNS trigger AS $$
      DECLARE
        category_slug text;
      BEGIN
        SELECT slug INTO category_slug FROM public.brand_categories WHERE id = NEW.brand_category_id FOR KEY SHARE;

        IF (category_slug = 'tobacco' OR NEW.is_tobacco_corporate_only IS TRUE)
           AND EXISTS (SELECT 1 FROM public.reward_items WHERE brand_id = NEW.id) THEN
          RAISE EXCEPTION 'brand % is referenced by reward_items and cannot be reclassified as tobacco', NEW.id
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER prevent_reward_item_brand_tobacco_reclassification
      BEFORE UPDATE OF brand_category_id, is_tobacco_corporate_only ON brands
      FOR EACH ROW
      EXECUTE FUNCTION prevent_reward_item_brand_tobacco_reclassification();

      -- Same guard one level up: a category holding reward-item brands can't become 'tobacco'.
      CREATE OR REPLACE FUNCTION prevent_reward_item_category_tobacco_reclassification()
      RETURNS trigger AS $$
      BEGIN
        IF NEW.slug = 'tobacco' AND OLD.slug IS DISTINCT FROM 'tobacco' AND EXISTS (
          SELECT 1 FROM public.reward_items AS item
          JOIN public.brands AS brand ON brand.id = item.brand_id
          WHERE brand.brand_category_id = NEW.id
        ) THEN
          RAISE EXCEPTION 'brand category % holds brands referenced by reward_items and cannot become tobacco', NEW.id
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER prevent_reward_item_category_tobacco_reclassification
      BEFORE UPDATE OF slug ON brand_categories
      FOR EACH ROW
      EXECUTE FUNCTION prevent_reward_item_category_tobacco_reclassification();
    SQL
  end

  def down
    execute <<~SQL
      DROP TRIGGER IF EXISTS prevent_reward_item_category_tobacco_reclassification ON brand_categories;
      DROP FUNCTION IF EXISTS prevent_reward_item_category_tobacco_reclassification();
      DROP TRIGGER IF EXISTS prevent_reward_item_brand_tobacco_reclassification ON brands;
      DROP FUNCTION IF EXISTS prevent_reward_item_brand_tobacco_reclassification();
    SQL

    remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_redemption_refund_shape"
    remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_redemption_shape"
    remove_check_constraint :reward_ledger_entries, name: "reward_ledger_entries_valid_kind"
    # Rolling back with redemption ledger rows present fails here (they can't be deleted outside the
    # preview purge), which is the point: the ledger never silently loses entries.
    add_check_constraint :reward_ledger_entries, "entry_kind IN ('qr_claim')", name: "reward_ledger_entries_valid_kind"
    remove_foreign_key :reward_redemptions, column: :refunded_ledger_entry_id
    remove_index :reward_ledger_entries, name: "index_reward_ledger_entries_one_per_redemption_kind"
    remove_reference :reward_ledger_entries, :reward_redemption, foreign_key: true
    drop_table :reward_redemptions
    drop_table :reward_items
    execute "DROP FUNCTION IF EXISTS enforce_reward_item_brand_not_tobacco();"

    remove_check_constraint :pickup_stores, name: "pickup_stores_name_length"
    remove_check_constraint :pickup_stores, name: "pickup_stores_valid_weekdays"
    remove_column :pickup_stores, :is_sample
    remove_column :pickup_stores, :sort_order
    remove_column :pickup_stores, :pickup_weekdays
    remove_column :pickup_stores, :hours_text
    remove_column :pickup_stores, :address
  end
end
