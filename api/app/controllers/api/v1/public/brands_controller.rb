module Api
  module V1
    module Public
      class BrandsController < ApplicationController
        def index
          guam_today = Brand.guam_today
          query = params[:q].to_s.strip
          category_slug = params[:category].to_s.strip.downcase.presence
          territory_slug = params[:territory].to_s.strip.downcase.presence
          include_tobacco = ActiveModel::Type::Boolean.new.cast(params[:include_tobacco]) == true
          only_new_arrivals = ActiveModel::Type::Boolean.new.cast(params[:new_arrivals]) == true

          brands = Brand.publicly_visible.includes(:brand_category, :logo_media_asset, :hero_media_asset)

          # Q5 & 21 CFR compliance: tobacco NEVER appears in search results/suggestions when `q` is present.
          if query.present?
            brands = brands.non_tobacco.where.not(brand_categories: { slug: "tobacco" })
          elsif category_slug != "tobacco" && !include_tobacco
            brands = brands.non_tobacco.where.not(brand_categories: { slug: "tobacco" })
          end

          brands = brands.where(brand_categories: { slug: category_slug }) if category_slug.present?
          brands = brands.for_territory(territory_slug) if territory_slug.present?

          if params[:service_market_id].present?
            if params[:service_market_id].to_s.strip.match?(/\A\d+\z/)
              brands = brands.for_service_market(params[:service_market_id].to_i)
            else
              brands = brands.none
            end
          end

          brands = brands.new_arrivals(today: guam_today) if only_new_arrivals

          if query.present?
            pattern = "%#{ActiveRecord::Base.sanitize_sql_like(query)}%"
            brands = brands.where(
              "brands.name ILIKE :pat " \
              "OR COALESCE(brands.supplier_name, '') ILIKE :pat " \
              "OR COALESCE(brands.brand_family_id, '') ILIKE :pat " \
              "OR (brands.age_gate_21 = false AND brand_categories.regulated_category = false " \
              "AND brand_categories.slug NOT IN (:regulated_slugs) AND COALESCE(brands.summary, '') ILIKE :pat)",
              pat: pattern,
              regulated_slugs: BrandCategory::REGULATED_SLUGS
            )
          end

          brands = brands.ordered

          render json: {
            brands: brands.map { |brand| serialize_public_list_item(brand, guam_today) },
            guam_date: guam_today.iso8601,
            tobacco_statutory_notice: Brand::TOBACCO_STATUTORY_NOTICE
          }
        end

        def show
          guam_today = Brand.guam_today
          brand = Brand.publicly_visible
                       .includes(:brand_category, :logo_media_asset, :hero_media_asset)
                       .find_by(slug: params[:slug].to_s.strip.downcase)

          if brand.nil?
            render json: {
              error: "not_found",
              code: "brand_not_found",
              message: "We could not find that brand in our portfolio."
            }, status: :not_found
            return
          end

          territories =
            if brand.territory_slugs.present?
              Branch.active.ordered.where(slug: brand.territory_slugs).map do |branch|
                {
                  id: branch.id,
                  slug: branch.slug,
                  name: branch.name,
                  territory_code: branch.territory_code
                }
              end
            else
              []
            end

          service_markets =
            if brand.service_market_ids.present?
              ServiceMarket.where(active: true, id: brand.service_market_ids).order(:sort_order, :id).map do |market|
                {
                  id: market.id,
                  slug: market.slug,
                  name: market.name,
                  region_group: market.region_group
                }
              end
            else
              []
            end

          render json: {
            brand: serialize_public_detail(brand, guam_today),
            og: brand.og_metadata,
            territories: territories,
            service_markets: service_markets
          }
        end

        private

        def serialize_public_list_item(brand, guam_today)
          if brand.is_tobacco_corporate_only? || brand.tobacco_category?
            corporate_name = brand.supplier_name.presence || brand.name
            return {
              id: brand.id,
              slug: nil,
              name: corporate_name,
              corporate_name: corporate_name,
              supplier_name: corporate_name,
              category_slug: brand.brand_category.slug,
              category_name: brand.brand_category.name,
              age_gate_21: true,
              is_tobacco_corporate_only: true,
              statutory_notice: Brand::TOBACCO_STATUTORY_NOTICE,
              is_new_arrival: false,
              territory_slugs: brand.territory_slugs || [],
              service_market_ids: brand.service_market_ids || [],
              featured: brand.featured,
              sort_order: brand.sort_order
            }
          end

          if brand.effective_age_gate_21?
            # Critical Q5 invariant: omit logo_media, hero_media, summary, tasting_notes,
            # and external_url on open listing responses for any 21+ gated brand.
            return {
              id: brand.id,
              slug: brand.slug,
              name: brand.name,
              category_slug: brand.brand_category.slug,
              category_name: brand.brand_category.name,
              age_gate_21: true,
              is_tobacco_corporate_only: false,
              territory_slugs: brand.territory_slugs || [],
              service_market_ids: brand.service_market_ids || [],
              is_new_arrival: brand.new_arrival?(today: guam_today),
              featured: brand.featured,
              sort_order: brand.sort_order
            }
          end

          {
            id: brand.id,
            slug: brand.slug,
            name: brand.name,
            supplier_name: brand.supplier_name,
            brand_family_id: brand.brand_family_id,
            category_slug: brand.brand_category.slug,
            category_name: brand.brand_category.name,
            summary: brand.summary,
            tasting_notes: brand.tasting_notes,
            age_gate_21: false,
            is_tobacco_corporate_only: false,
            logo_media: brand.logo_media_asset&.public_payload(for_open_corporate: true),
            hero_media: brand.hero_media_asset&.public_payload(for_open_corporate: true),
            new_until: brand.new_until&.iso8601,
            is_new_arrival: brand.new_arrival?(today: guam_today),
            territory_slugs: brand.territory_slugs || [],
            service_market_ids: brand.service_market_ids || [],
            external_url: brand.external_url,
            featured: brand.featured,
            sort_order: brand.sort_order
          }
        end

        def serialize_public_detail(brand, guam_today)
          if brand.is_tobacco_corporate_only? || brand.tobacco_category?
            corporate_name = brand.supplier_name.presence || brand.name
            return {
              id: brand.id,
              slug: nil,
              name: corporate_name,
              corporate_name: corporate_name,
              supplier_name: corporate_name,
              category_slug: brand.brand_category.slug,
              category_name: brand.brand_category.name,
              age_gate_21: true,
              is_tobacco_corporate_only: true,
              statutory_notice: Brand::TOBACCO_STATUTORY_NOTICE,
              logo_media: nil,
              hero_media: nil,
              summary: nil,
              tasting_notes: nil,
              external_url: nil,
              new_until: nil,
              is_new_arrival: false,
              territory_slugs: brand.territory_slugs || [],
              service_market_ids: brand.service_market_ids || [],
              featured: brand.featured,
              sort_order: brand.sort_order,
              updated_at: brand.updated_at.iso8601
            }
          end

          effective_age_gate = brand.effective_age_gate_21?
          for_open_corporate = !effective_age_gate
          {
            id: brand.id,
            slug: brand.slug,
            name: brand.name,
            supplier_name: brand.supplier_name,
            brand_family_id: brand.brand_family_id,
            category_slug: brand.brand_category.slug,
            category_name: brand.brand_category.name,
            summary: brand.summary,
            tasting_notes: brand.tasting_notes,
            age_gate_21: effective_age_gate,
            is_tobacco_corporate_only: false,
            logo_media: brand.logo_media_asset&.public_payload(for_open_corporate: for_open_corporate),
            hero_media: brand.hero_media_asset&.public_payload(for_open_corporate: for_open_corporate),
            new_until: brand.new_until&.iso8601,
            is_new_arrival: brand.new_arrival?(today: guam_today),
            territory_slugs: brand.territory_slugs || [],
            service_market_ids: brand.service_market_ids || [],
            external_url: brand.external_url,
            featured: brand.featured,
            sort_order: brand.sort_order,
            updated_at: brand.updated_at.iso8601
          }
        end
      end
    end
  end
end
