class CreateBrandCategoriesAndBrands < ActiveRecord::Migration[8.1]
  def change
    create_table :brand_categories do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.text :description
      t.boolean :regulated_category, null: false, default: true
      t.integer :sort_order, null: false, default: 0
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :brand_categories, :slug, unique: true
    add_index :brand_categories, %i[active sort_order id], name: "index_brand_categories_on_active_sort_order_id"

    add_check_constraint :brand_categories,
                         "slug IN ('beer', 'wine', 'liquor', 'non-alcoholic', 'sweets-snacks', 'tobacco', 'specialty-other')",
                         name: "brand_categories_valid_slug"
    add_check_constraint :brand_categories,
                         "sort_order >= 0",
                         name: "brand_categories_non_negative_sort_order"
    add_check_constraint :brand_categories,
                         "regulated_category = (slug IN ('beer', 'wine', 'liquor', 'tobacco'))",
                         name: "brand_categories_regulated_slugs_locked"

    create_table :brands do |t|
      t.references :brand_category, null: false, foreign_key: { to_table: :brand_categories, on_delete: :restrict }
      t.string :slug, null: false
      t.string :name, null: false
      t.string :supplier_name
      t.string :brand_family_id
      t.text :summary
      t.text :tasting_notes
      t.boolean :age_gate_21, null: false, default: true
      t.boolean :is_tobacco_corporate_only, null: false, default: false
      t.references :logo_media_asset, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.references :hero_media_asset, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.date :new_until
      t.jsonb :territory_slugs, null: false, default: []
      t.jsonb :service_market_ids, null: false, default: []
      t.string :external_url
      t.boolean :featured, null: false, default: false
      t.integer :sort_order, null: false, default: 0
      t.boolean :active, null: false, default: true
      t.boolean :is_sample, null: false, default: false

      t.timestamps
    end

    add_index :brands, :slug, unique: true
    add_index :brands, %i[active brand_category_id sort_order id], name: "index_brands_on_active_category_sort"
    add_index :brands, %i[active new_until], name: "index_brands_on_active_new_until"
    add_index :brands, :is_tobacco_corporate_only, name: "index_brands_on_tobacco_corporate_only"

    add_check_constraint :brands,
                         "NOT is_tobacco_corporate_only OR (age_gate_21 = true AND logo_media_asset_id IS NULL AND hero_media_asset_id IS NULL)",
                         name: "brands_tobacco_corporate_compliance"
    add_check_constraint :brands,
                         "sort_order >= 0",
                         name: "brands_non_negative_sort_order"
    add_check_constraint :brands,
                         "jsonb_typeof(territory_slugs) = 'array'",
                         name: "brands_territory_slugs_is_array"
    add_check_constraint :brands,
                         "jsonb_typeof(service_market_ids) = 'array'",
                         name: "brands_service_market_ids_is_array"

    reversible do |dir|
      dir.up do
        execute <<~SQL
          CREATE OR REPLACE FUNCTION enforce_brand_category_compliance()
          RETURNS trigger AS $$
          DECLARE
            category_slug text;
          BEGIN
            SELECT slug INTO category_slug
            FROM brand_categories
            WHERE id = NEW.brand_category_id;

            IF category_slug IN ('beer', 'wine', 'liquor', 'tobacco') AND NEW.age_gate_21 IS DISTINCT FROM TRUE THEN
              RAISE EXCEPTION 'brands in regulated category (%) must have age_gate_21 = true', category_slug
                USING ERRCODE = '23514';
            END IF;

            IF category_slug = 'tobacco' AND (
              NEW.is_tobacco_corporate_only IS DISTINCT FROM TRUE OR
              NEW.logo_media_asset_id IS NOT NULL OR
              NEW.hero_media_asset_id IS NOT NULL
            ) THEN
              RAISE EXCEPTION 'tobacco brands must have is_tobacco_corporate_only = true and no media assets'
                USING ERRCODE = '23514';
            END IF;

            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;

          CREATE TRIGGER enforce_brand_category_compliance
          BEFORE INSERT OR UPDATE ON brands
          FOR EACH ROW
          EXECUTE FUNCTION enforce_brand_category_compliance();
        SQL
      end

      dir.down do
        execute <<~SQL
          DROP TRIGGER IF EXISTS enforce_brand_category_compliance ON brands;
          DROP FUNCTION IF EXISTS enforce_brand_category_compliance();
        SQL
      end
    end
  end
end
