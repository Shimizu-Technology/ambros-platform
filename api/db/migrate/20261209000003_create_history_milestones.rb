class CreateHistoryMilestones < ActiveRecord::Migration[8.1]
  def change
    create_table :history_milestones do |t|
      t.string :year_label, null: false
      t.string :era_slug, null: false
      t.string :stop_location, null: false
      t.string :title, null: false
      t.text :body, null: false
      t.references :media, null: true, foreign_key: { to_table: :media_assets, on_delete: :nullify }
      t.integer :sort_order, null: false, default: 0
      t.boolean :active, null: false, default: true

      t.timestamps
    end

    add_index :history_milestones, :era_slug, unique: true
    add_index :history_milestones, %i[active sort_order id]
  end
end
