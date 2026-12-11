# An extra "Shop all" category a merch item also shows under ("Also show it under" in the admin).
# A join row, not an array of ids, so the database itself refuses deleting a category an item still
# lists (fk_reward_item_categories_category, ON DELETE RESTRICT); deleting the item removes its rows.
class RewardItemCategory < ApplicationRecord
  belongs_to :reward_item
  belongs_to :reward_category
end
