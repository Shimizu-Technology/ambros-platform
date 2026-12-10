# p2.03: Current Guam multi-brand promotions (spec §3 promotions & promotion_brands).
#
# Tobacco is blocked here at the database layer, mirroring the reward_qr_batches guards:
#   * a promotion_brands row can never reference a tobacco brand;
#   * a brand on any promotion can never be moved into tobacco (category change or the
#     corporate-only flag);
#   * a category holding promoted brands can never be renamed to 'tobacco'.
# The beer-branded NA / alcohol-variant pairing rule (Beer Institute §4.k) is a model validation
# (422): it reads brand_family_id, which already links an NA line to its alcohol variant.
class CreatePromotionsAndPromotionBrands < ActiveRecord::Migration[8.1]
  def up
    create_table :promotions do |t|
      t.string :slug, null: false
      t.string :title, null: false
      # The one line shown under the title on the Drop tab's promo rows.
      t.string :summary, null: false
      t.string :timezone, null: false, default: "Pacific/Guam"
      t.references :hero_media, foreign_key: { to_table: :media_assets, on_delete: :restrict }
      t.datetime :starts_at, null: false
      t.datetime :ends_at, null: false
      t.text :official_rules_markdown, null: false
      t.text :sase_amoe_instructions, null: false
      # Only an explicitly approved hero becomes the social card; every other promo shares the
      # default "21+ · Enjoy responsibly" card.
      t.boolean :og_image_approved, null: false, default: false
      t.boolean :is_raffle_demo, null: false, default: false
      t.boolean :active, null: false, default: true
      t.boolean :is_sample, null: false, default: false
      t.references :created_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.references :updated_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }

      t.timestamps
    end

    add_index :promotions, :slug, unique: true
    add_index :promotions, %i[active ends_at]
    add_check_constraint :promotions, "ends_at > starts_at", name: "promotions_ends_after_start"
    add_check_constraint :promotions, "char_length(title) BETWEEN 1 AND 120", name: "promotions_title_length"
    add_check_constraint :promotions, "char_length(summary) BETWEEN 1 AND 160", name: "promotions_summary_length"
    add_check_constraint :promotions, "char_length(btrim(official_rules_markdown)) > 0",
                         name: "promotions_official_rules_present"
    add_check_constraint :promotions, "char_length(btrim(sase_amoe_instructions)) > 0",
                         name: "promotions_sase_amoe_present"

    create_table :promotion_brands do |t|
      t.references :promotion, null: false, index: false, foreign_key: { on_delete: :cascade }
      t.references :brand, null: false, foreign_key: { on_delete: :restrict }
      t.integer :position, null: false, default: 0

      t.timestamps
    end

    add_index :promotion_brands, %i[promotion_id brand_id], unique: true
    add_check_constraint :promotion_brands, "position >= 0", name: "promotion_brands_non_negative_position"

    execute <<~SQL
      -- Tobacco is blocked from promotions at the database layer (spec §4, 21 CFR 1140.34).
      -- Same locking as enforce_reward_qr_batch_brand_not_tobacco: the brand row FOR SHARE and its
      -- category FOR KEY SHARE, read separately, so a concurrent move into tobacco or a category
      -- rename either waits for this insert or is seen by it.
      CREATE OR REPLACE FUNCTION enforce_promotion_brand_not_tobacco()
      RETURNS trigger AS $$
      DECLARE
        category_id bigint;
        category_slug text;
        corporate_only boolean;
      BEGIN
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
          RAISE EXCEPTION 'promotion_brands cannot reference a tobacco brand'
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER enforce_promotion_brand_not_tobacco
      BEFORE INSERT OR UPDATE OF brand_id ON promotion_brands
      FOR EACH ROW
      EXECUTE FUNCTION enforce_promotion_brand_not_tobacco();

      -- A brand on any promotion can never be moved into tobacco.
      CREATE OR REPLACE FUNCTION prevent_promotion_brand_tobacco_reclassification()
      RETURNS trigger AS $$
      DECLARE
        category_slug text;
      BEGIN
        SELECT slug INTO category_slug FROM public.brand_categories WHERE id = NEW.brand_category_id FOR KEY SHARE;

        IF (category_slug = 'tobacco' OR NEW.is_tobacco_corporate_only IS TRUE)
           AND EXISTS (SELECT 1 FROM public.promotion_brands WHERE brand_id = NEW.id) THEN
          RAISE EXCEPTION 'brand % is referenced by promotion_brands and cannot be reclassified as tobacco', NEW.id
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER prevent_promotion_brand_tobacco_reclassification
      BEFORE UPDATE OF brand_category_id, is_tobacco_corporate_only ON brands
      FOR EACH ROW
      EXECUTE FUNCTION prevent_promotion_brand_tobacco_reclassification();

      -- Same guard one level up: a category holding promoted brands can't become 'tobacco'.
      CREATE OR REPLACE FUNCTION prevent_promotion_category_tobacco_reclassification()
      RETURNS trigger AS $$
      BEGIN
        IF NEW.slug = 'tobacco' AND OLD.slug IS DISTINCT FROM 'tobacco' AND EXISTS (
          SELECT 1 FROM public.promotion_brands AS link
          JOIN public.brands AS brand ON brand.id = link.brand_id
          WHERE brand.brand_category_id = NEW.id
        ) THEN
          RAISE EXCEPTION 'brand category % holds brands referenced by promotion_brands and cannot become tobacco', NEW.id
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER prevent_promotion_category_tobacco_reclassification
      BEFORE UPDATE OF slug ON brand_categories
      FOR EACH ROW
      EXECUTE FUNCTION prevent_promotion_category_tobacco_reclassification();
    SQL
  end

  def down
    execute <<~SQL
      DROP TRIGGER IF EXISTS prevent_promotion_category_tobacco_reclassification ON brand_categories;
      DROP FUNCTION IF EXISTS prevent_promotion_category_tobacco_reclassification();
      DROP TRIGGER IF EXISTS prevent_promotion_brand_tobacco_reclassification ON brands;
      DROP FUNCTION IF EXISTS prevent_promotion_brand_tobacco_reclassification();
    SQL
    drop_table :promotion_brands
    execute "DROP FUNCTION IF EXISTS enforce_promotion_brand_not_tobacco();"
    drop_table :promotions
  end
end
