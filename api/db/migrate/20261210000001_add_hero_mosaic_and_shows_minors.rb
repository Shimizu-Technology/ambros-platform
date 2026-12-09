class AddHeroMosaicAndShowsMinors < ActiveRecord::Migration[8.1]
  def change
    add_column :media_assets, :shows_minors, :boolean, null: false, default: false

    # Homepage-owned open-page photo slots. Each one must pass MediaAsset#open_page_safe?.
    %i[hero_mosaic_target_media brands_door_media team_media].each do |slot|
      add_reference :site_settings, slot, foreign_key: { to_table: :media_assets, on_delete: :nullify }
    end

    create_table :hero_mosaic_tiles do |t|
      t.references :media_asset, null: false, index: false, foreign_key: { to_table: :media_assets, on_delete: :cascade }
      t.integer :sort_order, null: false, default: 0
      t.string :focal_point

      t.timestamps
    end

    add_index :hero_mosaic_tiles, :media_asset_id, unique: true, name: "index_hero_mosaic_tiles_on_media_asset_unique"
    add_index :hero_mosaic_tiles, :sort_order
    add_check_constraint :hero_mosaic_tiles,
                         "focal_point IS NULL OR focal_point ~ '^(100|[1-9]?[0-9])% (100|[1-9]?[0-9])%$'",
                         name: "hero_mosaic_tiles_focal_point_format"
  end
end
