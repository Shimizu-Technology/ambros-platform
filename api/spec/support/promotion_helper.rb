# Builders for the Current Guam promotions specs (p2.03). Synthetic brands only.
module PromotionHelper
  def promo_brand(slug, category_slug: "beer", family: nil, name: nil)
    Brand.find_or_create_by!(slug: slug) do |brand|
      brand.name = name || slug.titleize
      brand.brand_category = reward_category(category_slug)
      brand.brand_family_id = family
      brand.is_tobacco_corporate_only = category_slug == "tobacco"
    end
  end

  def promotion_attributes(overrides = {})
    {
      slug: "spec-promo-#{SecureRandom.hex(3)}",
      title: "Spec Watch Party",
      summary: "Scan to enter the live drawing at the watch party.",
      starts_at: 1.day.ago,
      ends_at: 10.days.from_now,
      official_rules_markdown: "**NO PURCHASE NECESSARY.** Synthetic rules.",
      sase_amoe_instructions: "Mail a 3 x 5 card with a SASE to the synthetic address."
    }.merge(overrides)
  end

  def create_promotion!(brands:, **overrides)
    promotion = Promotion.new(promotion_attributes(overrides))
    brands.each_with_index { |brand, index| promotion.promotion_brands.build(brand: brand, position: index) }
    promotion.save!
    promotion
  end
end

RSpec.configure do |config|
  config.include PromotionHelper
end
