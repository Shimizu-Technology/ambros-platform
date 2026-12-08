module Api
  module V1
    module Public
      class BrandCategoriesController < ApplicationController
        def index
          categories = BrandCategory.active.ordered
          counts_by_category_id = Brand.publicly_visible.group(:brand_category_id).count

          render json: {
            brand_categories: categories.map do |category|
              {
                id: category.id,
                slug: category.slug,
                name: category.name,
                description: category.description,
                regulated_category: category.regulated_category,
                sort_order: category.sort_order,
                brand_count: counts_by_category_id.fetch(category.id, 0)
              }
            end
          }
        end
      end
    end
  end
end
