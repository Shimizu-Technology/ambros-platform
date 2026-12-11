# Slice C1-Shop, step 3 of 4: validates the category foreign key that 20261211170000 added
# NOT VALID, and adds "category_id IS NOT NULL" as a NOT VALID check for step 4 to validate.
#
# Its own migration, so its own transaction: VALIDATE CONSTRAINT takes only SHARE UPDATE EXCLUSIVE
# on reward_items (bookings and edits carry on while it scans), and never runs while ADD COLUMN's
# ACCESS EXCLUSIVE lock is held. Adding a NOT VALID check takes that lock only for a moment and
# scans nothing. lock_timeout keeps both from queueing behind a long transaction.
class ValidateRewardItemsCategoryFk < ActiveRecord::Migration[8.1]
  FK_NAME = "fk_reward_items_category".freeze
  NOT_NULL_CHECK = "reward_items_category_id_not_null".freeze

  def up
    execute "SET LOCAL lock_timeout = '5s'"
    validate_foreign_key :reward_items, name: FK_NAME unless validated?(FK_NAME)
    return if constraint_exists?(NOT_NULL_CHECK) || not_null?

    add_check_constraint :reward_items, "category_id IS NOT NULL", name: NOT_NULL_CHECK, validate: false
  end

  # Back to a NOT VALID key, as step 1 left it.
  def down
    execute "SET LOCAL lock_timeout = '5s'"
    remove_check_constraint :reward_items, name: NOT_NULL_CHECK if constraint_exists?(NOT_NULL_CHECK)
    return unless validated?(FK_NAME)

    remove_foreign_key :reward_items, name: FK_NAME
    add_foreign_key :reward_items, :reward_categories, column: :category_id, name: FK_NAME,
                                                       on_delete: :restrict, validate: false
  end

  private

  def validated?(name)
    select_value(<<~SQL.squish) == true
      SELECT convalidated FROM pg_constraint
      WHERE conrelid = 'public.reward_items'::regclass AND conname = #{quote(name)}
    SQL
  end

  def constraint_exists?(name)
    select_value(<<~SQL.squish).present?
      SELECT 1 FROM pg_constraint WHERE conrelid = 'public.reward_items'::regclass AND conname = #{quote(name)}
    SQL
  end

  def not_null?
    !connection.columns(:reward_items).find { |c| c.name == "category_id" }.null
  end
end
