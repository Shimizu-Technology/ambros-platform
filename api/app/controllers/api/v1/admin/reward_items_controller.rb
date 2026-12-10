module Api
  module V1
    module Admin
      # Current Guam Rewards shop items (p2.06, spec §3 reward_items). Reads need
      # `current.rewards_catalog: view`; create, update and delete need `manage`. Everyone else
      # gets 403. The index embeds the non-tobacco brand list and the photos an item may use, so the
      # screen never needs `ambros.brands` or `media.assets`.
      class RewardItemsController < BaseController
        before_action :require_catalog_access!
        before_action :set_item, only: %i[update destroy]

        PERMITTED = %i[
          slug title short_name description kind category brand_id points_cost stock_qty per_member_limit
          draw_at official_rules_url sase_amoe_instructions media_id image_path image_alt image_framed is_new
          on_ladder position active is_sample
        ].freeze

        def index
          items = RewardItem.includes(:brand, :media).order(:position, :points_cost, :id).limit(500).to_a
          publishable = RewardItem.publishable_media_ids(items.map(&:media_id))
          render json: {
            reward_items: items.map { |item| serialize(item, publishable_media_ids: publishable) },
            eligible_brands: eligible_brands.map { |brand| { id: brand.id, name: brand.name, slug: brand.slug } },
            media_options: Promotion.eligible_hero_media.order(id: :desc).limit(300)
                                    .map { |asset| { id: asset.id, alt_text: asset.alt_text, url: asset.resolved_url } },
            categories: RewardItem::SHOP_CATEGORIES,
            raffle_notice: RewardItem::RAFFLE_DEMO_NOTICE,
            # For the editor's member preview: the stores members can book now ("one of 7
            # stores"; sample stores count only outside production, as PickupStore.bookable says),
            # and the mode, which decides whether a drawing with rules and free entry is still a demo.
            bookable_store_count: PickupStore.bookable.count,
            platform_mode: PlatformMode.current.to_s,
            can_manage: current_ability.can?("current.rewards_catalog", :manage)
          }
        end

        def create
          item = RewardItem.new(item_attributes)
          item.created_by_staff_user = current_staff_user
          item.updated_by_staff_user = current_staff_user
          ActiveRecord::Base.transaction do
            item.save!
            audit!("reward_item.created", item, { slug: item.slug, kind: item.kind, stock_qty: item.stock_qty })
          end
          render json: { reward_item: serialize(item.reload) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
        rescue ActiveRecord::CheckViolation => e
          render_database_refusal(e)
        end

        # Locks the item row, the same lock a redemption takes, so a stock edit never interleaves
        # with a redemption's read-check-decrement. The form sends the `expected_updated_at` it was
        # opened with; if a redemption, refund or another edit changed the item since (stock
        # included), the save is refused with 409 instead of writing the old stock back.
        def update
          stale = false
          ActiveRecord::Base.transaction do
            @item.lock!
            expected = source[:expected_updated_at].to_s.strip
            if expected.present? && expected != @item.updated_at.utc.iso8601(6)
              stale = true
              raise ActiveRecord::Rollback
            end
            @item.assign_attributes(item_attributes)
            @item.updated_by_staff_user = current_staff_user
            changed = @item.changed.sort - %w[updated_by_staff_user_id]
            @item.save!
            audit!("reward_item.updated", @item, { slug: @item.slug, updated_fields: changed, stock_qty: @item.stock_qty })
          end
          if stale
            render json: {
              error: "conflict", code: "stale_item",
              message: "This item changed since you opened it (for example, someone redeemed one). Reload it and try again.",
              reward_item: serialize(@item.reload)
            }, status: :conflict
            return
          end
          render json: { reward_item: serialize(@item.reload) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
        rescue ActiveRecord::CheckViolation => e
          render_database_refusal(e)
        end

        # An item anyone has redeemed keeps its row (the redemptions and ledger point at it):
        # deactivate it instead (422 here).
        def destroy
          id = @item.id
          slug = @item.slug
          ActiveRecord::Base.transaction do
            @item.lock!
            unless @item.destroy
              render json: {
                error: "validation_failed", code: "reward_item_in_use",
                message: "This item has redemptions. Turn it off instead of deleting it.",
                details: { base: [ "has redemptions" ] }
              }, status: :unprocessable_content
              raise ActiveRecord::Rollback
            end
            audit!("reward_item.deleted", @item, { slug: slug })
          end
          render json: { deleted: true, id: id } unless performed?
        end

        private

        def require_catalog_access!
          return if current_ability.can?("current.rewards_catalog", required_level)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to the Rewards shop.")
        end

        def set_item
          @item = RewardItem.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "reward_item_not_found", message: "Item not found." }, status: :not_found
        end

        def source
          params[:reward_item].is_a?(ActionController::Parameters) ? params[:reward_item] : params
        end

        def item_attributes
          attrs = source.permit(*PERMITTED, sizes: [], also_in: []).to_h
          attrs[:sizes_json] = attrs.delete(:sizes) if attrs.key?(:sizes)
          attrs[:also_in_categories] = attrs.delete(:also_in) if attrs.key?(:also_in)
          attrs[:sizes_json] = [] if source.key?(:sizes) && source[:sizes].blank?
          attrs[:also_in_categories] = [] if source.key?(:also_in) && source[:also_in].blank?
          attrs
        end

        def eligible_brands
          Brand.joins(:brand_category)
               .where(active: true, is_tobacco_corporate_only: false)
               .where.not(brand_categories: { slug: "tobacco" })
               .order(:name, :id)
        end

        def serialize(item, publishable_media_ids: nil)
          RewardShopPayload.item(item, publishable_media_ids: publishable_media_ids).merge(
            id: item.id,
            slug: item.slug,
            brand_id: item.brand_id,
            brand: item.brand && { id: item.brand.id, name: item.brand.name, slug: item.brand.slug },
            stock_qty: item.stock_qty,
            media_id: item.media_id,
            image_path: item.image_path,
            image_alt: item.image_alt,
            image_framed: item.image_framed,
            position: item.position,
            active: item.active,
            is_sample: item.is_sample,
            updated_at: item.updated_at.utc.iso8601(6)
          )
        end

        def audit!(action, item, metadata)
          AuditLog.record!(actor: current_staff_user, action: action, target_type: "RewardItem",
                           target_id: item.id, metadata: metadata, request_id: request.request_id)
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed", code: "validation_failed",
            message: record.errors.full_messages.to_sentence, details: record.errors.messages
          }, status: :unprocessable_content
        end

        def render_duplicate_slug
          render json: {
            error: "validation_failed", code: "duplicate_record",
            message: "An item with that slug already exists.", details: { slug: [ "has already been taken" ] }
          }, status: :unprocessable_content
        end

        # The database refused the write after the model checks passed (the tobacco trigger, or a
        # check constraint such as stock_qty >= 0), for example a brand moved into tobacco mid-request.
        def render_database_refusal(error)
          tobacco = error.message.include?("tobacco")
          render json: {
            error: "validation_failed",
            code: tobacco ? "tobacco_brand_refused" : "validation_failed",
            message: tobacco ? "Tobacco brands can't be in the Rewards shop." : "The item couldn't be saved.",
            details: tobacco ? { brand_id: [ "cannot be a tobacco brand" ] } : {}
          }, status: :unprocessable_content
        end
      end
    end
  end
end
