module Api
  module V1
    module Admin
      # Current Guam promotions (p2.03, spec §3 promotions & promotion_brands). Reads need
      # `current.promotions: view`; create, update and delete need `manage`. Everyone else gets 403.
      #
      # An active promotion publishes the moment it's saved. The index embeds what the screen needs
      # so it never needs `ambros.brands` or `media.assets`: the non-tobacco brand list (with each
      # brand's division and family, so the form can warn about NA/alcohol pairs before saving),
      # the hero photos a promotion may use, and the reusable compliance + SASE/AMOE template.
      class PromotionsController < BaseController
        before_action :require_promotions_access!
        before_action :set_promotion, only: %i[update destroy]

        def index
          promotions = Promotion.includes(:hero_media, promotion_brands: { brand: :brand_category })
                                .order(starts_at: :desc, id: :desc)
                                .limit(200)
          promotions = promotions.to_a
          @public_promotion_ids = PublicVisibility.promotion_ids(promotions.map(&:id))
          @notify_counts = NotifyInterest.counts_for("promotion", promotions.map(&:id))
          render json: {
            promotions: promotions.map { |promotion| serialize(promotion) },
            eligible_brands: eligible_brands.map { |brand| serialize_brand(brand) },
            hero_media_options: hero_media_options.map { |asset| serialize_media(asset) },
            compliance_template: PromotionComplianceTemplate.as_json,
            can_manage: current_ability.can?("current.promotions", :manage)
          }
        end

        def create
          promotion = Promotion.new(promotion_attributes)
          promotion.created_by_staff_user = current_staff_user
          promotion.updated_by_staff_user = current_staff_user
          assign_brands(promotion, brand_ids_param || [])

          ActiveRecord::Base.transaction do
            promotion.save!
            audit!("promotion.created", promotion, audit_metadata(promotion))
          end

          render json: { promotion: serialize(reload_for_render(promotion)) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
        rescue ActiveRecord::CheckViolation => e
          render_check_violation(e)
        end

        def update
          ActiveRecord::Base.transaction do
            @promotion.lock!
            @promotion.assign_attributes(promotion_attributes)
            @promotion.updated_by_staff_user = current_staff_user
            requested_brand_ids = brand_ids_param
            assign_brands(@promotion, requested_brand_ids) unless requested_brand_ids.nil?
            changed_fields = @promotion.changed.sort - %w[updated_by_staff_user_id]
            changed_fields << "brand_ids" if requested_brand_ids && brands_changed?(@promotion)
            @promotion.save!
            audit!("promotion.updated", @promotion, audit_metadata(@promotion).merge(updated_fields: changed_fields))
          end

          render json: { promotion: serialize(reload_for_render(@promotion)) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
        rescue ActiveRecord::CheckViolation => e
          render_check_violation(e)
        end

        def destroy
          deleted_id = @promotion.id
          slug = @promotion.slug
          ActiveRecord::Base.transaction do
            @promotion.lock!
            @promotion.destroy!
            audit!("promotion.deleted", @promotion, { slug: slug })
          end

          render json: { deleted: true, id: deleted_id }
        end

        private

        def require_promotions_access!
          return if current_ability.can?("current.promotions", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to Current Guam promotions."
          )
        end

        def set_promotion
          @promotion = Promotion.includes(promotion_brands: { brand: :brand_category }).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "promotion_not_found", message: "Promotion not found." },
                 status: :not_found
        end

        def promotion_source
          params[:promotion].is_a?(ActionController::Parameters) ? params[:promotion] : params
        end

        def promotion_attributes
          promotion_source.permit(
            :slug, :title, :summary, :timezone, :starts_at, :ends_at, :hero_media_id,
            :official_rules_markdown, :sase_amoe_instructions, :og_image_approved,
            :is_raffle_demo, :active, :is_sample
          )
        end

        # nil when the request doesn't mention brands (an update that leaves them alone).
        def brand_ids_param
          source = promotion_source
          return nil unless source.key?(:brand_ids)

          Array(source[:brand_ids]).map { |value| StaffAbility.strict_id(value.is_a?(Integer) ? value : value.to_s) }
        end

        # Replaces the promotion's brand set with `brand_ids`, in that order. Unknown ids keep a
        # link with no brand, so the model reports them (422) instead of dropping them silently.
        def assign_brands(promotion, brand_ids)
          brands = Brand.includes(:brand_category).where(id: brand_ids.compact).index_by(&:id)
          existing = promotion.promotion_brands.index_by(&:brand_id)
          wanted = brand_ids.uniq

          existing.each do |brand_id, link|
            link.mark_for_destruction unless wanted.include?(brand_id)
          end
          wanted.each_with_index do |brand_id, position|
            if (link = existing[brand_id])
              link.position = position
            else
              promotion.promotion_brands.build(brand: brand_id && brands[brand_id], brand_id: brand_id, position: position)
            end
          end
          # Duplicates in the request are reported, not merged.
          if brand_ids.compact.size != brand_ids.compact.uniq.size
            promotion.errors.add(:brand_ids, "cannot list the same brand twice")
            raise ActiveRecord::RecordInvalid, promotion
          end
        end

        def brands_changed?(promotion)
          promotion.promotion_brands.any? { |link| link.new_record? || link.marked_for_destruction? || link.position_changed? }
        end

        def reload_for_render(promotion)
          Promotion.includes(:hero_media, promotion_brands: { brand: :brand_category }).find(promotion.id)
        end

        def eligible_brands
          Brand.includes(:brand_category)
               .joins(:brand_category)
               .where(active: true, is_tobacco_corporate_only: false)
               .where.not(brand_categories: { slug: "tobacco" })
               .order(:name, :id)
        end

        # Photos a promotion hero may use: filtered in SQL first, newest first, then limited.
        def hero_media_options
          Promotion.eligible_hero_media.order(id: :desc).limit(300)
        end

        def audit!(action, promotion, metadata)
          AuditLog.record!(
            actor: current_staff_user,
            action: action,
            target_type: "Promotion",
            target_id: promotion.id,
            metadata: metadata,
            request_id: request.request_id
          )
        end

        def audit_metadata(promotion)
          {
            slug: promotion.slug,
            brand_ids: promotion.promotion_brands.reject(&:marked_for_destruction?).map(&:brand_id),
            active: promotion.active,
            og_image_approved: promotion.og_image_approved,
            is_raffle_demo: promotion.is_raffle_demo
          }
        end

        # "See it on the website" (PublicVisibility): one query for the whole list on index, or one
        # for the single record a create or update returns.
        def publicly_visible_promotion?(record)
          ids = @public_promotion_ids || PublicVisibility.promotion_ids([ record.id ])
          ids.include?(record.id)
        end

        def serialize(promotion)
          brands = promotion.ordered_brands
          {
            id: promotion.id,
            publicly_visible: publicly_visible_promotion?(promotion),
            slug: promotion.slug,
            title: promotion.title,
            summary: promotion.summary,
            kicker: promotion.kicker,
            timezone: promotion.timezone,
            starts_at: promotion.starts_at.iso8601,
            ends_at: promotion.ends_at.iso8601,
            status: status_for(promotion),
            hero_media_id: promotion.hero_media_id,
            hero_media: promotion.hero_media && serialize_media(promotion.hero_media),
            official_rules_markdown: promotion.official_rules_markdown,
            sase_amoe_instructions: promotion.sase_amoe_instructions,
            og_image_approved: promotion.og_image_approved,
            og: promotion.og_metadata,
            is_raffle_demo: promotion.is_raffle_demo,
            active: promotion.active,
            is_sample: promotion.is_sample,
            brand_ids: brands.map(&:id),
            brands: brands.map { |brand| serialize_brand(brand) },
            # Slice N3: members waiting on "Notify me", and those told once it started.
            notify_me: (@notify_counts || NotifyInterest.counts_for("promotion", [ promotion.id ]))[promotion.id],
            created_at: promotion.created_at.iso8601,
            updated_at: promotion.updated_at.iso8601
          }
        end

        def status_for(promotion, now: Time.current)
          return "inactive" unless promotion.active?
          return "scheduled" if promotion.starts_at > now
          return "ended" if promotion.ends_at <= now

          "live"
        end

        def serialize_brand(brand)
          {
            id: brand.id,
            name: brand.name,
            slug: brand.slug,
            category_slug: brand.brand_category&.slug,
            brand_family_id: brand.brand_family_id
          }
        end

        def serialize_media(asset)
          {
            id: asset.id,
            alt_text: asset.alt_text,
            usage_scope: asset.usage_scope,
            license_status: asset.license_status,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            needs_supplier_clearance: asset.needs_supplier_clearance,
            url: asset.ready? ? asset.resolved_url : nil,
            thumb_url: asset.list_thumb_url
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

        def render_duplicate_slug
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A promotion with that slug already exists.",
            details: { slug: [ "has already been taken" ] }
          }, status: :unprocessable_content
        end

        # The database refused the write (the tobacco trigger or a check constraint) after the
        # model checks passed, for example when a brand moved into tobacco mid-request.
        def render_check_violation(error)
          tobacco = error.message.include?("tobacco")
          render json: {
            error: "validation_failed",
            code: tobacco ? "tobacco_brand_refused" : "validation_failed",
            message: tobacco ? "Tobacco brands can't be on a promotion." : "The promotion couldn't be saved.",
            details: tobacco ? { brand_ids: [ "cannot include a tobacco brand" ] } : {}
          }, status: :unprocessable_content
        end
      end
    end
  end
end
