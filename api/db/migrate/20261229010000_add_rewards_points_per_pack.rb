# Display estimate only. A NULL value hides the estimate, including on existing items.
class AddRewardsPointsPerPack < ActiveRecord::Migration[8.1]
  def change
    add_column :site_settings, :rewards_points_per_pack, :integer, default: 10
    add_check_constraint :site_settings, "rewards_points_per_pack > 0", name: "site_settings_points_per_pack_positive"
  end
end
