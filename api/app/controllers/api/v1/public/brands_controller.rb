module Api
  module V1
    module Public
      class BrandsController < ApplicationController
        RELATED_BRANDS_LIMIT = 6

        def index
          guam_today = Brand.guam_today
          query = params[:q].to_s.strip
          category_slug = params[:category].to_s.strip.downcase.presence
          territory_slug = params[:territory].to_s.strip.downcase.presence
          include_tobacco = ActiveModel::Type::Boolean.new.cast(params[:include_tobacco]) == true
          only_new_arrivals = ActiveModel::Type::Boolean.new.cast(params[:new_arrivals]) == true

          brands = Brand.publicly_visible.includes(:brand_category, :logo_media_asset, :hero_media_asset)

          # 21 CFR 1140 / Guam 11 GCA Ch. 6: tobacco never appears in search results or
          # suggestions when `q` is present (spec v8 §4.0 keeps this without any age gate).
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
              "OR COALESCE(brands.summary, '') ILIKE :pat",
              pat: pattern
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
            service_markets: service_markets,
            division: serialize_division(brand.brand_category),
            related_brands: related_brands_for(brand, guam_today)
          }
        end

        private

        # The brand's division, for the page's facts and its fallback copy when a brand has no
        # summary of its own. brand_count matches /brand_categories (publicly visible brands).
        def serialize_division(category)
          {
            slug: category.slug,
            name: category.name,
            description: category.description,
            brand_count: Brand.publicly_visible.where(brand_category_id: category.id).count
          }
        end

        # A handful of other brands from the same division, closest first: the same brand family,
        # then the same supplier, then featured brands, then A to Z, then id. The database does the
        # ranking and the limit, and the id makes the order total, so it never depends on what
        # else happens to be in the table. Tobacco never appears here, and a tobacco listing has
        # no related brands.
        def related_brands_for(brand, guam_today)
          return [] if brand.tobacco_listing?

          family = brand.brand_family_id.presence
          supplier = brand.supplier_name.to_s.strip.downcase.presence
          closeness = []
          if family
            closeness << ActiveRecord::Base.sanitize_sql_array(
              [ "CASE WHEN brands.brand_family_id = ? THEN 0 ELSE 1 END ASC", family ]
            )
          end
          if supplier
            closeness << ActiveRecord::Base.sanitize_sql_array(
              [ "CASE WHEN LOWER(TRIM(COALESCE(brands.supplier_name, ''))) = ? THEN 0 ELSE 1 END ASC", supplier ]
            )
          end

          related = Brand.publicly_visible
                         .non_tobacco
                         .where.not(brand_categories: { slug: "tobacco" })
                         .where(brand_category_id: brand.brand_category_id)
                         .where.not(id: brand.id)
          related = related.order(Arel.sql(closeness.join(", "))) if closeness.any?
          # `ordered` ends in brands.id, the tiebreaker. preload (not includes) keeps the
          # ORDER BY expressions out of an eager-load DISTINCT.
          related = related.ordered
                           .limit(RELATED_BRANDS_LIMIT)
                           .preload(:brand_category, :logo_media_asset)

          related.map do |candidate|
            {
              id: candidate.id,
              slug: candidate.slug,
              name: candidate.name,
              supplier_name: candidate.supplier_name,
              brand_family_id: candidate.brand_family_id,
              category_slug: candidate.brand_category.slug,
              category_name: candidate.brand_category.name,
              logo_media: candidate.logo_page_payload,
              is_new_arrival: candidate.new_arrival?(today: guam_today)
            }
          end
        end

        # Spec v8 §4.0: the Ambros site has no age gate, so every non-tobacco brand is an
        # ordinary open listing. Logos and hero images come from the one brand-page media
        # rule (Brand#logo_page_payload / MediaAsset#brand_page_refusal_reasons).
        def serialize_public_list_item(brand, guam_today)
          if brand.tobacco_listing?
            corporate_name = brand.supplier_name.presence || brand.name
            return {
              id: brand.id,
              slug: nil,
              name: corporate_name,
              corporate_name: corporate_name,
              supplier_name: corporate_name,
              category_slug: brand.brand_category.slug,
              category_name: brand.brand_category.name,
              is_tobacco_corporate_only: true,
              statutory_notice: Brand::TOBACCO_STATUTORY_NOTICE,
              is_new_arrival: false,
              territory_slugs: brand.territory_slugs || [],
              service_market_ids: brand.service_market_ids || [],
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
            is_tobacco_corporate_only: false,
            logo_media: brand.logo_page_payload,
            hero_media: brand.hero_page_payload,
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
          if brand.tobacco_listing?
            corporate_name = brand.supplier_name.presence || brand.name
            return {
              id: brand.id,
              slug: nil,
              name: corporate_name,
              corporate_name: corporate_name,
              supplier_name: corporate_name,
              category_slug: brand.brand_category.slug,
              category_name: brand.brand_category.name,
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
            is_tobacco_corporate_only: false,
            logo_media: brand.logo_page_payload,
            hero_media: brand.hero_page_payload,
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
