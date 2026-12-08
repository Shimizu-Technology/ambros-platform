module Api
  module V1
    module Admin
      class BrandCategoriesController < BaseController
        before_action :require_brands_access!
        before_action :set_brand_category, only: %i[update]

        def index
          categories = BrandCategory.ordered
          counts = Brand.group(:brand_category_id).count

          render json: {
            brand_categories: categories.map { |cat| serialize_category(cat, counts.fetch(cat.id, 0)) }
          }
        end

        def update
          @brand_category.assign_attributes(brand_category_params)
          changed_fields = @brand_category.changed.sort

          if changed_fields.empty?
            render json: {
              brand_category: serialize_category(@brand_category, @brand_category.brands.count)
            }
            return
          end

          ActiveRecord::Base.transaction do
            @brand_category.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "brand_category.updated",
              target_type: "BrandCategory",
              target_id: @brand_category.id,
              metadata: {
                slug: @brand_category.slug,
                updated_fields: changed_fields,
                active: @brand_category.active
              },
              request_id: request.request_id
            )
          end

          render json: {
            brand_category: serialize_category(@brand_category, @brand_category.brands.count)
          }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        end

        private

        def require_brands_access!
          return if current_ability.manage_brands?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "Super Admin or Marketing access is required to manage brand divisions."
          )
        end

        def set_brand_category
          @brand_category = BrandCategory.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "brand_category_not_found",
            message: "Brand division not found."
          }, status: :not_found
        end

        def brand_category_params
          source = params[:brand_category].is_a?(ActionController::Parameters) ? params[:brand_category] : params
          source.permit(:name, :description, :sort_order, :active)
        end

        def serialize_category(category, brand_count)
          {
            id: category.id,
            slug: category.slug,
            name: category.name,
            description: category.description,
            regulated_category: category.regulated_category,
            sort_order: category.sort_order,
            active: category.active,
            brand_count: brand_count,
            created_at: category.created_at.iso8601,
            updated_at: category.updated_at.iso8601
          }
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end
