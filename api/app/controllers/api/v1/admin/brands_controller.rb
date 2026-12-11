module Api
  module V1
    module Admin
      # Spec v8 §4.0: the Ambros site has no age gate, so brands carry no 21+ toggle here.
      # `age_gate_21` stays in the table as data only (the model keeps it true for regulated
      # categories, which the database still requires); staff can neither read nor set it.
      class BrandsController < BaseController
        # The tables whose brand_id foreign key keeps a brand from being deleted: model, plain words.
        IN_USE = {
          "promotion_brands" => [ "PromotionBrand", "promotions" ],
          "reward_items" => [ "RewardItem", "Rewards shop items" ],
          "reward_qr_batches" => [ "RewardQrBatch", "Rewards QR batches" ]
        }.freeze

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

          brands = brands.to_a
          @public_brand_ids = PublicVisibility.brand_ids(brands.map(&:id))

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

          ActiveRecord::Base.transaction do
            brand.save!

            metadata = {
              slug: brand.slug,
              category_slug: brand.brand_category&.slug,
              is_tobacco_corporate_only: brand.is_tobacco_corporate_only,
              active: brand.active
            }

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

          @brand.assign_attributes(attrs)
          target_category = BrandCategory.find_by(id: @brand.brand_category_id)
          if target_category&.tobacco? && !raw_source.key?(:is_tobacco_corporate_only)
            @brand.is_tobacco_corporate_only = true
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
              active: @brand.active
            }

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
        rescue ActiveRecord::RecordNotDestroyed
          # A brand on a promotion, a Rewards shop item or a Rewards QR batch keeps its row.
          render_brand_in_use
        rescue ActiveRecord::InvalidForeignKey => e
          # One of those rows committed after the restrict check but before the DELETE: the
          # foreign key still refuses it. Only those three constraints map to brand_in_use; any
          # other FK error is re-raised as itself.
          raise unless IN_USE.key?(foreign_key_table(e))

          render_brand_in_use
        end

        private

        # The table whose foreign key refused the DELETE: Postgres names it in the error's
        # PG_DIAG_TABLE_NAME field; the message text is only read when that field is missing.
        def foreign_key_table(error)
          result = error.cause.respond_to?(:result) ? error.cause.result : nil
          table = result&.error_field(PG::PG_DIAG_TABLE_NAME) if defined?(PG::PG_DIAG_TABLE_NAME)
          table.presence || error.message[/violates foreign key constraint "[^"]+" on table "([^"]+)"/, 1]
        end

        def render_brand_in_use
          places = brand_in_use_places
          where = places.empty? ? "other records" : places.to_sentence
          render json: {
            error: "validation_failed",
            code: "brand_in_use",
            message: "This brand is used on #{where}, so it can't be deleted. Hide it instead."
          }, status: :unprocessable_content
        end

        # Read after the failed delete rolled back, so a row that won the race is named too.
        def brand_in_use_places
          IN_USE.filter_map do |_table, (model, words)|
            words if model.constantize.where(brand_id: @brand.id).exists?
          end
        end

        def require_brands_access!
          return if current_ability.can?("ambros.brands", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to brands."
          )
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

        def permitted_brand_params(source)
          permitted = source.permit(
            :brand_category_id,
            :slug,
            :name,
            :supplier_name,
            :brand_family_id,
            :summary,
            :tasting_notes,
            :is_tobacco_corporate_only,
            :logo_media_asset_id,
            :hero_media_asset_id,
            :new_until,
            :external_url,
            :featured,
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
            is_tobacco_corporate_only: brand.is_tobacco_corporate_only,
            alcohol_brand: brand.alcohol_brand?,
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
            publicly_visible: publicly_visible_brand?(brand),
            created_at: brand.created_at.iso8601,
            updated_at: brand.updated_at.iso8601
          }
        end

        # "See it on the website" (PublicVisibility): one query for the whole list on index, or one
        # for the single record a create or update returns.
        def publicly_visible_brand?(record)
          ids = @public_brand_ids || PublicVisibility.brand_ids([ record.id ])
          ids.include?(record.id)
        end

        def serialize_admin_media(asset)
          return nil unless asset

          {
            id: asset.id,
            object_key: asset.object_key,
            url: asset.ready? ? asset.resolved_url : nil,
            thumb_url: asset.list_thumb_url,
            alt_text: asset.alt_text,
            license_status: asset.license_status,
            usage_scope: asset.usage_scope,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            waiting_for_approval: asset.waiting_for_approval?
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
