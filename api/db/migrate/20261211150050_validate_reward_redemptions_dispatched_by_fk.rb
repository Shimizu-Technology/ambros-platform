# Slice R5: validates the "Sent to store" foreign key that 20261211150000 added NOT VALID.
#
# Its own migration, so its own transaction: VALIDATE CONSTRAINT takes only SHARE UPDATE EXCLUSIVE
# on reward_redemptions (reads and writes carry on while it scans), and never runs while
# ADD COLUMN's ACCESS EXCLUSIVE lock is still held. lock_timeout keeps it from queueing behind a
# long transaction, and everything else from queueing behind it. Already valid: nothing to do.
class ValidateRewardRedemptionsDispatchedByFk < ActiveRecord::Migration[8.1]
  FK_NAME = "fk_reward_redemptions_dispatched_by".freeze

  def up
    execute "SET LOCAL lock_timeout = '5s'"
    return if validated?

    validate_foreign_key :reward_redemptions, name: FK_NAME
  end

  # Back to NOT VALID, as 20261211150000 left it.
  def down
    execute "SET LOCAL lock_timeout = '5s'"
    return unless validated?

    remove_foreign_key :reward_redemptions, name: FK_NAME
    add_foreign_key :reward_redemptions, :staff_users, column: :dispatched_by_id, name: FK_NAME,
                                                       on_delete: :nullify, validate: false
  end

  private

  def validated?
    select_value(<<~SQL.squish) == true
      SELECT convalidated FROM pg_constraint
      WHERE conrelid = 'public.reward_redemptions'::regclass AND conname = #{quote(FK_NAME)}
    SQL
  end
end
