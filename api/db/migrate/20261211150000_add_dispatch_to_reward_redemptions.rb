# Slice R5: the warehouse's "Sent to store" mark on a pickup (internal only; members never see it).
#
# The warehouse in Harmon ticks a pickup as sent once it goes on the truck to the member's store,
# and the pickup desk shows "Sent from Harmon <date>" or "Not sent from Harmon yet". Two nullable
# columns with no default: on PostgreSQL that is a catalog-only change, so the live table is not
# rewritten. The foreign key is added NOT VALID (no scan while holding the lock) and then validated,
# which takes only a SHARE UPDATE EXCLUSIVE lock; every value is NULL at this point anyway. A staff
# account that is ever deleted leaves its past dispatches in place (ON DELETE SET NULL).
# lock_timeout keeps the ALTERs from queueing behind a long transaction on this live table.
class AddDispatchToRewardRedemptions < ActiveRecord::Migration[8.1]
  FK_NAME = "fk_reward_redemptions_dispatched_by".freeze

  def up
    execute "SET LOCAL lock_timeout = '5s'"
    add_column :reward_redemptions, :dispatched_at, :datetime unless column_exists?(:reward_redemptions, :dispatched_at)
    add_column :reward_redemptions, :dispatched_by_id, :bigint unless column_exists?(:reward_redemptions, :dispatched_by_id)
    unless foreign_key_exists?(:reward_redemptions, name: FK_NAME)
      add_foreign_key :reward_redemptions, :staff_users, column: :dispatched_by_id, name: FK_NAME,
                                                         on_delete: :nullify, validate: false
    end
    validate_foreign_key :reward_redemptions, name: FK_NAME
  end

  def down
    execute "SET LOCAL lock_timeout = '5s'"
    remove_foreign_key :reward_redemptions, name: FK_NAME if foreign_key_exists?(:reward_redemptions, name: FK_NAME)
    remove_column :reward_redemptions, :dispatched_by_id if column_exists?(:reward_redemptions, :dispatched_by_id)
    remove_column :reward_redemptions, :dispatched_at if column_exists?(:reward_redemptions, :dispatched_at)
  end
end
