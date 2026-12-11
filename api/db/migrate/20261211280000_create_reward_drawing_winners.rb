# Slice D1: prize drawing winners (A8 step 3). One row per winner a draw picked, kept for good:
#
#   won      the current winner for that place (position) in the drawing;
#   redrawn  staff drew someone else in this place, with a reason (didn't claim, not eligible);
#   void     the drawing was called off after the draw and every entry refunded.
#
# The pick itself never changes once written (RewardDrawingWinner makes those columns read-only):
# who won, with which entry, the draw time and staff member, and what the pick used, so an audit can
# repeat it: pool is the eligible entries at that pick as [[entry id, member id, entries], ...] in
# entry id order, pool_total their entries added up, and random_value the number SecureRandom gave
# in 0...pool_total. Walking the pool and adding entries until the total passes random_value lands
# on the winning entry.
#
# One win per member per drawing, ever (a redrawn member can't win the same place back), and one
# current winner per place.
#
# A drawing is called off with reward_items.drawing_called_off_at: no entries, draws or prize
# pickups after that.
class CreateRewardDrawingWinners < ActiveRecord::Migration[8.1]
  def change
    create_table :reward_drawing_winners do |t|
      t.references :reward_item, null: false, foreign_key: { on_delete: :restrict }, index: false
      t.references :reward_redemption, null: false, foreign_key: { on_delete: :restrict }, index: { unique: true }
      t.references :consumer_account, null: false, foreign_key: { on_delete: :restrict }
      t.integer :position, null: false
      t.string :status, null: false, default: "won"
      t.datetime :drawn_at, null: false
      t.references :drawn_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }, index: false
      t.string :request_key, null: false
      t.jsonb :pool, null: false
      t.integer :pool_total, null: false
      t.bigint :random_value, null: false
      t.datetime :claim_by, null: false
      t.references :replaces_winner, foreign_key: { to_table: :reward_drawing_winners, on_delete: :restrict },
                                     index: { unique: true, where: "replaces_winner_id IS NOT NULL" }
      t.datetime :redrawn_at
      t.references :redrawn_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }, index: false
      t.string :redraw_reason
      t.datetime :voided_at
      t.timestamps
    end

    add_index :reward_drawing_winners, %i[reward_item_id consumer_account_id], unique: true,
                                                                                name: "index_reward_drawing_winners_one_win_per_member"
    add_index :reward_drawing_winners, %i[reward_item_id position], unique: true, where: "status = 'won'",
                                                                     name: "index_reward_drawing_winners_one_current_per_place"

    add_check_constraint :reward_drawing_winners, "status IN ('won', 'redrawn', 'void')",
                         name: "reward_drawing_winners_valid_status"
    add_check_constraint :reward_drawing_winners, "position BETWEEN 1 AND 50", name: "reward_drawing_winners_position_range"
    add_check_constraint :reward_drawing_winners, "pool_total >= 1 AND random_value >= 0 AND random_value < pool_total",
                         name: "reward_drawing_winners_random_in_pool"
    add_check_constraint :reward_drawing_winners, "jsonb_typeof(pool) = 'array'", name: "reward_drawing_winners_pool_array"
    add_check_constraint :reward_drawing_winners, "request_key ~ '^[A-Za-z0-9_-]{8,64}$'",
                         name: "reward_drawing_winners_request_key_format"
    add_check_constraint :reward_drawing_winners, <<~SQL.squish, name: "reward_drawing_winners_redraw_shape"
      CASE WHEN status = 'redrawn' THEN
        redrawn_at IS NOT NULL AND redraw_reason IS NOT NULL AND redraw_reason IN ('did_not_claim', 'not_eligible')
      ELSE
        redrawn_at IS NULL AND redraw_reason IS NULL AND redrawn_by_staff_user_id IS NULL
      END
    SQL
    add_check_constraint :reward_drawing_winners, "(status = 'void') = (voided_at IS NOT NULL)",
                         name: "reward_drawing_winners_void_shape"
  end
end
