# One brand on a Current Guam promotion. The enforce_promotion_brand_not_tobacco trigger refuses a
# tobacco brand at the database layer; the validation below mirrors it so the admin gets a 422.
class PromotionBrand < ApplicationRecord
  belongs_to :promotion, inverse_of: :promotion_brands
  belongs_to :brand

  validates :brand_id, uniqueness: { scope: :promotion_id }
  validates :position, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validate :brand_is_not_tobacco

  private

  def brand_is_not_tobacco
    return if brand.nil?
    return unless brand.tobacco_listing?

    errors.add(:brand_id, "cannot be a tobacco brand (tobacco is never on promotions)")
  end
end
