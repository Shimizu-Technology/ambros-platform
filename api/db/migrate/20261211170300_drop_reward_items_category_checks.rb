# Slice C1-Shop, step 4 of 4: every item now has a category_id, so
#   * the NOT VALID "category_id IS NOT NULL" check from step 3 is validated (a scan under SHARE
#     UPDATE EXCLUSIVE), and SET NOT NULL then uses it instead of scanning again under ACCESS
#     EXCLUSIVE; the check is dropped once the column carries NOT NULL itself;
#   * the two CHECKs that copied the fixed list go: reward_items_valid_category (now the foreign
#     key to reward_categories) and reward_items_valid_also_in_categories (now the
#     reward_item_categories join table, whose foreign key also refuses deleting a category in use).
#
# reward_items_raffle_category_matches_kind stays: the trigger keeps the old string equal to the
# category's slug, and only the system category has the slug "raffle".
#
# Rolling back puts the two CHECKs back. It's refused while any item uses a category staff added
# (as its category or an extra one): the previous release can't save such an item, and rolling
# back further would drop the category it points to. Move those items to one of the five starting
# categories first. The CHECKs come back NOT VALID only to skip the scan; every row passes them.
class DropRewardItemsCategoryChecks < ActiveRecord::Migration[8.1]
  NOT_NULL_CHECK = "reward_items_category_id_not_null".freeze
  OLD_CHECKS = {
    "reward_items_valid_category" =>
      "category::text = ANY (ARRAY['hats', 'shirts', 'outdoor', 'holiday', 'raffle']::text[])",
    "reward_items_valid_also_in_categories" =>
      "also_in_categories <@ ARRAY['hats', 'shirts', 'outdoor', 'holiday']::character varying[]"
  }.freeze

  def up
    execute "SET LOCAL lock_timeout = '5s'"
    unless not_null?
      execute "ALTER TABLE reward_items VALIDATE CONSTRAINT #{NOT_NULL_CHECK}" if constraint_exists?(NOT_NULL_CHECK)
      change_column_null :reward_items, :category_id, false
    end
    remove_check_constraint :reward_items, name: NOT_NULL_CHECK if constraint_exists?(NOT_NULL_CHECK)
    OLD_CHECKS.each_key do |name|
      remove_check_constraint :reward_items, name: name if constraint_exists?(name)
    end
  end

  STARTING = %w[hats shirts outdoor holiday raffle].freeze

  def down
    execute "SET LOCAL lock_timeout = '5s'"
    custom = select_value(<<~SQL.squish).to_i
      SELECT COUNT(*) FROM reward_items
      WHERE category::text <> ALL (ARRAY[#{STARTING.map { |s| quote(s) }.join(', ')}])
         OR NOT (also_in_categories <@ ARRAY[#{STARTING.first(4).map { |s| quote(s) }.join(', ')}]::varchar[])
    SQL
    if custom.positive?
      raise ActiveRecord::IrreversibleMigration,
            "#{custom} reward item(s) use a category staff added. Move them to Hats, Shirts, Outdoor, Holiday or " \
            "Prize drawings first: the previous release can't save them, and rolling back further drops those categories."
    end
    OLD_CHECKS.each do |name, expression|
      add_check_constraint :reward_items, expression, name: name, validate: false unless constraint_exists?(name)
    end
    change_column_null :reward_items, :category_id, true if not_null?
    unless constraint_exists?(NOT_NULL_CHECK)
      add_check_constraint :reward_items, "category_id IS NOT NULL", name: NOT_NULL_CHECK, validate: false
    end
  end

  private

  def constraint_exists?(name)
    select_value(<<~SQL.squish).present?
      SELECT 1 FROM pg_constraint WHERE conrelid = 'public.reward_items'::regclass AND conname = #{quote(name)}
    SQL
  end

  def not_null?
    !connection.columns(:reward_items).find { |c| c.name == "category_id" }.null
  end
end
