module Api
  module V1
    module Admin
      class BrandsController < BaseController
        MIN_OVERRIDE_REASON_LENGTH = 10

        before_action :require_brands_access!
        before_action :set_brand, only: %i[show update destroy]

        def index
          brands = Brand.includes(:brand_category, :logo_media_asset, :hero_media_asset).ordered
          if params[:category].present?
            brands = brands.joins(:brand_category).where(brand_categories: { slug: params[:category].to_s.strip.downcase })
          end
          if params[:q].present?
            pattern = "%#{ActiveRecord::Base.sanitize_sql_like(params[:q].to_s.strip)}%"
            brands = brands.where(
              "brands.name ILIKE :pat OR COALESCE(brands.supplier_name, '') ILIKE :pat OR brands.slug ILIKE :pat",
              pat: pattern
            )
          end

          categories = BrandCategory.ordered
          branches = Branch.active.ordered
          service_markets = ServiceMarket.where(active: true).order(:sort_order, :id)
          guam_today = Brand.guam_today

          render json: {
            brands: brands.map { |brand| serialize_brand(brand, guam_today) },
            brand_categories: categories.map do |cat|
              {
                id: cat.id,
                slug: cat.slug,
                name: cat.name,
                description: cat.description,
                regulated_category: cat.regulated_category,
                sort_order: cat.sort_order,
                active: cat.active
              }
            end,
            branches: branches.map do |branch|
              {
                id: branch.id,
                slug: branch.slug,
                name: branch.name,
                territory_code: branch.territory_code,
                timezone: branch.timezone
              }
            end,
            service_markets: service_markets.map do |market|
              {
                id: market.id,
                slug: market.slug,
                name: market.name,
                region_group: market.region_group
              }
            end,
            can_override_age_gate: current_ability.downgrade_age_gate_21?,
            guam_date: guam_today.iso8601
          }
        end

        def show
          render json: { brand: serialize_brand(@brand, Brand.guam_today) }
        end

        def create
          raw_source = raw_brand_source
          attrs = permitted_brand_params(raw_source)
          target_category = BrandCategory.find_by(id: attrs[:brand_category_id])

          if target_category&.tobacco? && !raw_source.key?(:is_tobacco_corporate_only)
            attrs[:is_tobacco_corporate_only] = true
          end

          brand = Brand.new(attrs)
          override_reason = extract_override_reason(raw_source)
          unlocking_gate =
            target_category.present? &&
            !target_category.regulated? &&
            brand.age_gate_21 == false

          if unlocking_gate
            return unless authorize_age_gate_override!(override_reason)
          end

          ActiveRecord::Base.transaction do
            brand.save!

            metadata = {
              slug: brand.slug,
              category_slug: brand.brand_category&.slug,
              age_gate_21: brand.age_gate_21,
              is_tobacco_corporate_only: brand.is_tobacco_corporate_only,
              active: brand.active
            }
            metadata[:age_gate_override_reason] = override_reason if unlocking_gate

            AuditLog.record!(
              actor: current_staff_user,
              action: "brand.created",
              target_type: "Brand",
              target_id: brand.id,
              metadata: metadata,
              request_id: request.request_id
            )
          end

          render json: { brand: serialize_brand(brand.reload, Brand.guam_today) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A brand with that slug already exists."
          }, status: :unprocessable_content
        end

        def update
          raw_source = raw_brand_source
          attrs = permitted_brand_params(raw_source)
          was_gated = @brand.age_gate_21?
          was_non_alcoholic = @brand.brand_category&.slug == "non-alcoholic"

          @brand.assign_attributes(attrs)
          target_category = BrandCategory.find_by(id: @brand.brand_category_id)
          if target_category&.tobacco? && !raw_source.key?(:is_tobacco_corporate_only)
            @brand.is_tobacco_corporate_only = true
          end

          override_reason = extract_override_reason(raw_source)
          will_be_open = (@brand.age_gate_21 == false)
          unlocking_gate =
            will_be_open &&
            target_category.present? &&
            !target_category.regulated? &&
            (was_gated || (target_category.slug == "non-alcoholic" && !was_non_alcoholic))

          if unlocking_gate
            return unless authorize_age_gate_override!(override_reason)
          end

          changed_fields = @brand.changed.sort
          if changed_fields.empty?
            render json: { brand: serialize_brand(@brand, Brand.guam_today) }
            return
          end

          ActiveRecord::Base.transaction do
            @brand.save!

            metadata = {
              slug: @brand.slug,
              category_slug: @brand.brand_category&.slug,
              updated_fields: changed_fields,
              age_gate_21: @brand.age_gate_21,
              active: @brand.active
            }
            metadata[:age_gate_override_reason] = override_reason if unlocking_gate

            AuditLog.record!(
              actor: current_staff_user,
              action: "brand.updated",
              target_type: "Brand",
              target_id: @brand.id,
              metadata: metadata,
              request_id: request.request_id
            )
          end

          render json: { brand: serialize_brand(@brand.reload, Brand.guam_today) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A brand with that slug already exists."
          }, status: :unprocessable_content
        end

        def destroy
          deleted_id = @brand.id
          deleted_slug = @brand.slug
          deleted_category = @brand.brand_category&.slug

          ActiveRecord::Base.transaction do
            @brand.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "brand.deleted",
              target_type: "Brand",
              target_id: deleted_id,
              metadata: {
                slug: deleted_slug,
                category_slug: deleted_category
              },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: deleted_id }
        end

        private

        def require_brands_access!
          return if current_ability.manage_brands?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "Super Admin or Marketing access is required to manage brands."
          )
        end

        def authorize_age_gate_override!(reason)
          unless current_ability.downgrade_age_gate_21?
            render_auth_error(
              :forbidden,
              error: "forbidden",
              code: "age_gate_override_forbidden",
              message: "Only a Super Admin can set age_gate_21 to false on this brand."
            )
            return false
          end

          if reason.blank? || reason.length < MIN_OVERRIDE_REASON_LENGTH
            render json: {
              error: "validation_failed",
              code: "age_gate_override_reason_required",
              message: "An audit reason of at least #{MIN_OVERRIDE_REASON_LENGTH} characters is required to unlock the 21+ gate.",
              details: {
                age_gate_override_reason: [ "must be at least #{MIN_OVERRIDE_REASON_LENGTH} characters" ]
              }
            }, status: :unprocessable_content
            return false
          end

          true
        end

        def set_brand
          @brand = Brand.includes(:brand_category, :logo_media_asset, :hero_media_asset).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "brand_not_found",
            message: "Brand not found."
          }, status: :not_found
        end

        def raw_brand_source
          params[:brand].is_a?(ActionController::Parameters) ? params[:brand] : params
        end

        def extract_override_reason(source)
          raw = source[:age_gate_override_reason].presence || params[:age_gate_override_reason].presence
          raw.to_s.strip
        end

        def permitted_brand_params(source)
          permitted = source.permit(
            :brand_category_id,
            :slug,
            :name,
            :supplier_name,
            :brand_family_id,
            :summary,
            :tasting_notes,
            :age_gate_21,
            :is_tobacco_corporate_only,
            :logo_media_asset_id,
            :hero_media_asset_id,
            :new_until,
            :external_url,
            :featured,
            :sort_order,
            :active,
            :is_sample,
            territory_slugs: [],
            service_market_ids: []
          ).to_h.symbolize_keys

          # Preserve non-array invalid input so model validation returns 422 cleanly
          if source.key?(:territory_slugs) && !source[:territory_slugs].is_a?(Array)
            permitted[:territory_slugs] = source[:territory_slugs]
          end
          if source.key?(:service_market_ids) && !source[:service_market_ids].is_a?(Array)
            permitted[:service_market_ids] = source[:service_market_ids]
          end

          permitted
        end

        def serialize_brand(brand, guam_today)
          {
            id: brand.id,
            brand_category_id: brand.brand_category_id,
            category_slug: brand.brand_category&.slug,
            category_name: brand.brand_category&.name,
            regulated_category: brand.brand_category&.regulated? == true,
            slug: brand.slug,
            name: brand.name,
            supplier_name: brand.supplier_name,
            brand_family_id: brand.brand_family_id,
            summary: brand.summary,
            tasting_notes: brand.tasting_notes,
            age_gate_21: brand.age_gate_21,
            is_tobacco_corporate_only: brand.is_tobacco_corporate_only,
            logo_media_asset_id: brand.logo_media_asset_id,
            logo_media: serialize_admin_media(brand.logo_media_asset),
            hero_media_asset_id: brand.hero_media_asset_id,
            hero_media: serialize_admin_media(brand.hero_media_asset),
            new_until: brand.new_until&.iso8601,
            is_new_arrival: brand.new_arrival?(today: guam_today),
            territory_slugs: brand.territory_slugs || [],
            service_market_ids: brand.service_market_ids || [],
            external_url: brand.external_url,
            featured: brand.featured,
            sort_order: brand.sort_order,
            active: brand.active,
            is_sample: brand.is_sample,
            created_at: brand.created_at.iso8601,
            updated_at: brand.updated_at.iso8601
          }
        end

        def serialize_admin_media(asset)
          return nil unless asset

          {
            id: asset.id,
            object_key: asset.object_key,
            url: asset.resolved_url,
            alt_text: asset.alt_text,
            license_status: asset.license_status,
            usage_scope: asset.usage_scope,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco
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
