class AddNoAlcoholServedToCuratedEvents < ActiveRecord::Migration[8.1]
  def change
    add_column :curated_events, :no_alcohol_served, :boolean
  end
end
