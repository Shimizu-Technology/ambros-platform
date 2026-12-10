# p2.07: the Rewards pickup desk.
#
# * A real `no_show` status: staff mark a pickup nobody came for, and the member's points go back
#   through RewardRedemptionRefund like a cancel or the 7-day expiry. no_show_at is required by a
#   CHECK; no_show_by_staff_user_id is nulled if that staff row is ever deleted (like
#   id_checked_by_staff_user_id), so it isn't part of the CHECK.
# * staff_action_key: the desk's idempotency key for the one hand-over or no-show a pickup gets. A
#   retry with the same key replays the first answer instead of acting twice.
# * A fulfilled pickup always records when the ID was checked. Added NOT VALID: no code path wrote
#   'fulfilled' before this desk, but a hand-edited preview row must not abort the deploy. Every
#   new write is checked.
# * A store-scoped index for "Today at my store", and one on audit_logs for the desk's
#   per-staff member-lookup limit (actor, action, recent).
#
# Down is safe on any data: a no-show becomes the staff cancel it is equivalent to (its refund
# already happened), then the columns go.
class AddNoShowToRewardRedemptions < ActiveRecord::Migration[8.1]
  OLD_STATUSES = %w[pending_pickup fulfilled cancelled expired entered].freeze
  NEW_STATUSES = (OLD_STATUSES + %w[no_show]).freeze

  def up
    add_column :reward_redemptions, :no_show_at, :datetime
    add_reference :reward_redemptions, :no_show_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
    add_column :reward_redemptions, :staff_action_key, :string

    replace_status_check(NEW_STATUSES)
    add_check_constraint :reward_redemptions, "status <> 'no_show' OR no_show_at IS NOT NULL",
                         name: "reward_redemptions_no_show_at_present"
    add_check_constraint :reward_redemptions, "status <> 'fulfilled' OR id_checked_at IS NOT NULL",
                         name: "reward_redemptions_fulfilled_id_checked", validate: false
    add_check_constraint :reward_redemptions, "staff_action_key IS NULL OR staff_action_key ~ '^[A-Za-z0-9_-]{8,64}$'",
                         name: "reward_redemptions_staff_action_key_format"
    add_index :reward_redemptions, %i[pickup_store_id status pickup_date], name: "index_reward_redemptions_on_store_status_date"
    add_index :audit_logs, %i[actor_staff_user_id action created_at], name: "index_audit_logs_on_actor_action_created_at"
  end

  def down
    execute <<~SQL.squish
      UPDATE reward_redemptions
         SET status = 'cancelled', cancel_source = 'staff',
             cancelled_at = no_show_at, cancelled_by_staff_user_id = no_show_by_staff_user_id
       WHERE status = 'no_show'
    SQL
    remove_index :audit_logs, name: "index_audit_logs_on_actor_action_created_at"
    remove_index :reward_redemptions, name: "index_reward_redemptions_on_store_status_date"
    remove_check_constraint :reward_redemptions, name: "reward_redemptions_staff_action_key_format"
    remove_check_constraint :reward_redemptions, name: "reward_redemptions_fulfilled_id_checked"
    remove_check_constraint :reward_redemptions, name: "reward_redemptions_no_show_at_present"
    replace_status_check(OLD_STATUSES)
    remove_column :reward_redemptions, :staff_action_key
    remove_reference :reward_redemptions, :no_show_by_staff_user, foreign_key: { to_table: :staff_users }
    remove_column :reward_redemptions, :no_show_at
  end

  private

  def replace_status_check(statuses)
    remove_check_constraint :reward_redemptions, name: "reward_redemptions_valid_status"
    add_check_constraint :reward_redemptions, "status IN (#{statuses.map { |s| "'#{s}'" }.join(', ')})",
                         name: "reward_redemptions_valid_status"
  end
end
