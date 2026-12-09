class AddHeroMosaicAndShowsMinors < ActiveRecord::Migration[8.1]
  def change
    add_column :media_assets, :shows_minors, :boolean, null: false, default: false

    add_reference :site_settings,
                  :hero_mosaic_target_media,
                  foreign_key: { to_table: :media_assets, on_delete: :nullify }

    create_table :hero_mosaic_tiles do |t|
      t.references :media_asset, null: false, index: false, foreign_key: { to_table: :media_assets, on_delete: :cascade }
      t.integer :sort_order, null: false, default: 0
      t.string :focal_point

      t.timestamps
    end

    add_index :hero_mosaic_tiles, :media_asset_id, unique: true, name: "index_hero_mosaic_tiles_on_media_asset_unique"
    add_index :hero_mosaic_tiles, :sort_order
    add_check_constraint :hero_mosaic_tiles,
                         "focal_point IS NULL OR focal_point ~ '^[0-9]{1,3}% [0-9]{1,3}%$'",
                         name: "hero_mosaic_tiles_focal_point_format"
  end
end
