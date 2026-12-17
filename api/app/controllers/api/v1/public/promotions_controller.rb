module Api
  module V1
    module Public
      # Current Guam promotions for the Drop tab (p2.03). Only active promotions that haven't ended
      # are listed; sample rows drop out in production. Every payload carries the share advisory
      # and the social card: an approved, cleared hero, or the default "21+ · Enjoy responsibly"
      # card (`og.default_card: true`, which the app serves as /og-default.png).
      class PromotionsController < ApplicationController
        LIMIT = 50

        def index
          # Running promotions first, so scheduled ones can never push a live one past the limit.
          now = Time.current
          running = base_scope.not_ended(at: now).where("promotions.starts_at <= ?", now)
                              .order(starts_at: :desc, id: :desc).limit(LIMIT).to_a
          scheduled = base_scope.where("promotions.starts_at > ?", now)
                                .order(:starts_at, :id).limit(LIMIT - running.size).to_a
          promotions = running + scheduled

          response.headers["Cache-Control"] = "public, max-age=60"
          render json: { promotions: promotions.map { |promotion| serialize(promotion) } }
        end

        def show
          promotion = base_scope.find_by(slug: params[:slug].to_s.strip.downcase)
          if promotion.nil?
            render json: { error: "not_found", code: "promotion_not_found", message: "Promotion not found." },
                   status: :not_found
            return
          end

          response.headers["Cache-Control"] = "public, max-age=60"
          # Slice W4: an ended promotion's shared link says when it ended. No rules or links: it
          # isn't running, so there's nothing to enter.
          if promotion.ends_at <= Time.current
            render json: { promotion: serialize_ended(promotion) }
            return
          end

          render json: { promotion: serialize(promotion) }
        end

        private

        def base_scope
          Promotion.publicly_visible.includes(:hero_media, promotion_brands: { brand: :brand_category })
        end

        def serialize_ended(promotion)
          {
            id: promotion.id,
            slug: promotion.slug,
            title: promotion.title,
            kicker: promotion.kicker,
            starts_at: promotion.starts_at.iso8601,
            ends_at: promotion.ends_at.iso8601,
            timezone: promotion.timezone,
            ended: true
          }
        end

        def serialize(promotion)
          hero = promotion.hero_payload
          {
            id: promotion.id,
            slug: promotion.slug,
            title: promotion.title,
            summary: promotion.summary,
            kicker: promotion.kicker,
            brands: promotion.ordered_brands.map { |brand| { name: brand.name, slug: brand.slug } },
            starts_at: promotion.starts_at.iso8601,
            ends_at: promotion.ends_at.iso8601,
            timezone: promotion.timezone,
            hero: hero && { url: hero[:url], alt_text: hero[:alt_text], sizes: promotion.hero_media.public_sizes },
            official_rules_markdown: promotion.official_rules_markdown,
            sase_amoe_instructions: promotion.sase_amoe_instructions,
            is_raffle_demo: promotion.is_raffle_demo,
            raffle_demo_notice: promotion.is_raffle_demo ? Promotion::RAFFLE_DEMO_NOTICE : nil,
            eligibility_note: Promotion::ELIGIBILITY_NOTE,
            share_advisory: Promotion::SHARE_ADVISORY,
            is_sample: promotion.is_sample,
            og: promotion.og_metadata,
            ended: false
          }
        end
      end
    end
  end
end
