# Slice D1, review round 1.
#
# reward_items.drawing_drawn_at: when a drawing's winners were drawn. Kept on the item, apart from
# the winner rows, so the drawing stays drawn (no second draw, no new entries) even after the
# preview purge removes a winner's personal record.
#
# reward_drawing_winners.redraw_note: why staff drew someone else because the winner couldn't win.
# Required for not_eligible (1 to 300 characters), so the reason is on record; the activity log
# keeps only the reason code.
class AddDrawnAtAndRedrawNote < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  OLD_SHAPE = <<~SQL.squish.freeze
    CASE WHEN status = 'redrawn' THEN
      redrawn_at IS NOT NULL AND redraw_reason IS NOT NULL AND redraw_reason IN ('did_not_claim', 'not_eligible')
    ELSE
      redrawn_at IS NULL AND redraw_reason IS NULL AND redrawn_by_staff_user_id IS NULL
    END
  SQL
  NEW_SHAPE = <<~SQL.squish.freeze
    CASE WHEN status = 'redrawn' THEN
      redrawn_at IS NOT NULL AND redraw_reason IS NOT NULL AND redraw_reason IN ('did_not_claim', 'not_eligible')
      AND (redraw_reason <> 'not_eligible'
           OR (redraw_note IS NOT NULL AND char_length(btrim(redraw_note)) BETWEEN 1 AND 300))
    ELSE
      redrawn_at IS NULL AND redraw_reason IS NULL AND redrawn_by_staff_user_id IS NULL AND redraw_note IS NULL
    END
  SQL

  def up
    add_column :reward_items, :drawing_drawn_at, :datetime, if_not_exists: true
    add_column :reward_drawing_winners, :redraw_note, :text, if_not_exists: true
    execute <<~SQL.squish
      UPDATE reward_items SET drawing_drawn_at = w.first_drawn
      FROM (SELECT reward_item_id, min(drawn_at) AS first_drawn FROM reward_drawing_winners GROUP BY reward_item_id) w
      WHERE reward_items.id = w.reward_item_id AND reward_items.drawing_drawn_at IS NULL
    SQL
    # Older not_eligible redraws (before notes) get a placeholder, so the new CHECK holds.
    execute "UPDATE reward_drawing_winners SET redraw_note = 'No note (redrawn before notes were required)' " \
            "WHERE redraw_reason = 'not_eligible' AND redraw_note IS NULL"
    replace_shape(NEW_SHAPE)
  end

  def down
    replace_shape(OLD_SHAPE)
    remove_column :reward_drawing_winners, :redraw_note, if_exists: true
    remove_column :reward_items, :drawing_drawn_at, if_exists: true
  end

  private

  def replace_shape(expression)
    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      remove_check_constraint :reward_drawing_winners, name: "reward_drawing_winners_redraw_shape", if_exists: true
      add_check_constraint :reward_drawing_winners, expression, name: "reward_drawing_winners_redraw_shape", validate: false
    end
    validate_check_constraint :reward_drawing_winners, name: "reward_drawing_winners_redraw_shape"
  end
end
