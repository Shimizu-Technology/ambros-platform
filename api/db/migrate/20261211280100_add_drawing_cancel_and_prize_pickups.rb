# Slice D1 (A8 steps 2 and 4).
#
# Step 2, calling a drawing off: reward_items.drawing_called_off_at (and who) closes it for good,
# and each entry moves to 'cancelled' with its points refunded (RewardDrawingCallOff). Today
# reward_redemptions_raffle_entry_shape allows only 'entered', so it now allows 'cancelled' too.
#
# Step 4, a winner's prize: the winner books a pickup like merch, and the desk hands it over like
# merch. That pickup is a reward_redemptions row (kind 'pickup') linked to the win
# (reward_drawing_winner_id) that cost nothing, so points_spent may be 0 only on such a row. At most
# one live (waiting or collected) prize pickup per win.
#
# The CHECKs are swapped NOT VALID inside one transaction and validated after it, so the table is
# never left without them and the scans don't block writes.
class AddDrawingCancelAndPrizePickups < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  OLD_RAFFLE_SHAPE = <<~SQL.squish.freeze
    kind <> 'raffle_entry' OR (status = 'entered' AND pickup_store_id IS NULL AND pickup_date IS NULL
    AND pickup_window IS NULL AND pickup_window_ends_at IS NULL AND expires_at IS NULL AND selected_size IS NULL)
  SQL
  NEW_RAFFLE_SHAPE = <<~SQL.squish.freeze
    kind <> 'raffle_entry' OR (status IN ('entered', 'cancelled') AND pickup_store_id IS NULL AND pickup_date IS NULL
    AND pickup_window IS NULL AND pickup_window_ends_at IS NULL AND expires_at IS NULL AND selected_size IS NULL
    AND reward_drawing_winner_id IS NULL)
  SQL
  OLD_POINTS = "points_spent > 0".freeze
  NEW_POINTS = <<~SQL.squish.freeze
    CASE WHEN reward_drawing_winner_id IS NULL THEN points_spent > 0
    ELSE kind = 'pickup' AND points_spent = 0 END
  SQL

  def up
    add_column :reward_items, :drawing_called_off_at, :datetime, if_not_exists: true
    add_column :reward_items, :drawing_called_off_by_staff_user_id, :bigint, if_not_exists: true
    unless foreign_key_exists?(:reward_items, column: :drawing_called_off_by_staff_user_id)
      add_foreign_key :reward_items, :staff_users, column: :drawing_called_off_by_staff_user_id,
                                                   on_delete: :nullify, validate: false
    end
    validate_foreign_key :reward_items, column: :drawing_called_off_by_staff_user_id

    add_column :reward_redemptions, :reward_drawing_winner_id, :bigint, if_not_exists: true
    unless foreign_key_exists?(:reward_redemptions, column: :reward_drawing_winner_id)
      add_foreign_key :reward_redemptions, :reward_drawing_winners, column: :reward_drawing_winner_id,
                                                                    on_delete: :restrict, validate: false
    end
    validate_foreign_key :reward_redemptions, column: :reward_drawing_winner_id
    add_index :reward_redemptions, :reward_drawing_winner_id, unique: true,
                                                              where: "reward_drawing_winner_id IS NOT NULL AND status IN ('pending_pickup', 'fulfilled')",
                                                              name: "index_reward_redemptions_one_live_prize_pickup",
                                                              algorithm: :concurrently, if_not_exists: true

    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      remove_check_constraint :reward_redemptions, name: "reward_redemptions_raffle_entry_shape"
      add_check_constraint :reward_redemptions, NEW_RAFFLE_SHAPE, name: "reward_redemptions_raffle_entry_shape", validate: false
      remove_check_constraint :reward_redemptions, name: "reward_redemptions_points_positive"
      add_check_constraint :reward_redemptions, NEW_POINTS, name: "reward_redemptions_points_positive", validate: false
    end
    validate_check_constraint :reward_redemptions, name: "reward_redemptions_raffle_entry_shape"
    validate_check_constraint :reward_redemptions, name: "reward_redemptions_points_positive"
  end

  def down
    if select_value("SELECT 1 FROM reward_redemptions WHERE reward_drawing_winner_id IS NOT NULL " \
                    "OR (kind = 'raffle_entry' AND status = 'cancelled') LIMIT 1")
      raise ActiveRecord::IrreversibleMigration, "prize pickups or cancelled drawing entries exist"
    end

    transaction do
      remove_check_constraint :reward_redemptions, name: "reward_redemptions_points_positive"
      add_check_constraint :reward_redemptions, OLD_POINTS, name: "reward_redemptions_points_positive", validate: false
      remove_check_constraint :reward_redemptions, name: "reward_redemptions_raffle_entry_shape"
      add_check_constraint :reward_redemptions, OLD_RAFFLE_SHAPE, name: "reward_redemptions_raffle_entry_shape", validate: false
    end
    validate_check_constraint :reward_redemptions, name: "reward_redemptions_points_positive"
    validate_check_constraint :reward_redemptions, name: "reward_redemptions_raffle_entry_shape"
    remove_index :reward_redemptions, name: "index_reward_redemptions_one_live_prize_pickup",
                                      algorithm: :concurrently, if_exists: true
    remove_foreign_key :reward_redemptions, column: :reward_drawing_winner_id, if_exists: true
    remove_column :reward_redemptions, :reward_drawing_winner_id, if_exists: true
    remove_foreign_key :reward_items, column: :drawing_called_off_by_staff_user_id, if_exists: true
    remove_column :reward_items, :drawing_called_off_by_staff_user_id, if_exists: true
    remove_column :reward_items, :drawing_called_off_at, if_exists: true
  end
end
