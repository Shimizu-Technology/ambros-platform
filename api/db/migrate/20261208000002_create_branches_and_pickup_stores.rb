class CreateBranchesAndPickupStores < ActiveRecord::Migration[8.1]
  def change
    create_table :branches do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.string :territory_code, null: false
      t.string :timezone, null: false
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :branches, :slug, unique: true

    create_table :pickup_stores do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.string :village, null: false
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :pickup_stores, :slug, unique: true
  end
end
