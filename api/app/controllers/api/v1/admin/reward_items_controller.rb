module Api
  module V1
    module Admin
      # Current Guam Rewards shop items (p2.06, spec §3 reward_items). Reads need
      # `current.rewards_catalog: view`; create, update and delete need `manage`. Everyone else
      # gets 403. The index embeds the non-tobacco brand list and the photos an item may use, so the
      # screen never needs `ambros.brands` or `media.assets`.
      #
      # POST :id/restock adds or takes away stock by a relative amount (+N / −N), applied under the
      # same row lock a redemption takes, so it never overwrites a redemption that lands meanwhile.
      class RewardItemsController < BaseController
        before_action :require_catalog_access!
        before_action :set_item, only: %i[update destroy restock]

        PERMITTED = %i[
          slug title short_name description kind category category_id brand_id points_cost stock_qty per_member_limit
          draw_at official_rules_url sase_amoe_instructions media_id image_path image_alt image_framed is_new
          on_ladder position active is_sample prize_content_attested
        ].freeze
        # One restock moves stock by at most this much either way (a typo guard, not a business rule).
        MAX_RESTOCK_CHANGE = 10_000

        def index
          items = RewardItem.includes(:brand, :media, :reward_category, :also_in_reward_categories).order(:position, :points_cost, :id).limit(500).to_a
          publishable = RewardItem.publishable_media_ids(items.map(&:media_id))
          visible = PublicVisibility.reward_item_ids(items.map(&:id))
          activity = self.class.activity_counts(items.map(&:id))
          notify = NotifyInterest.counts_for("reward_item", items.map(&:id))
          render json: {
            reward_items: items.map do |item|
              serialize(item, publishable_media_ids: publishable, visible_ids: visible, activity: activity, notify: notify)
            end,
            eligible_brands: eligible_brands.map { |brand| { id: brand.id, name: brand.name, slug: brand.slug } },
            media_options: Promotion.eligible_hero_media.order(id: :desc).limit(300)
                                    .map { |asset| { id: asset.id, alt_text: asset.alt_text, url: asset.resolved_url } },
            # Every shop category, hidden ones too (an item can sit in a hidden one), in order.
            categories: RewardCategory.ordered.map do |category|
              { id: category.id, slug: category.slug, name: category.name, active: category.active,
                system: category.system }
            end,
            # Whether this person can add brands, for the editor's "Manage brands" link.
            can_manage_brands: current_ability.can_any?("ambros.brands", :manage),
            # The restock form's "Why?" choices, in order.
            restock_reasons: RewardItem::RESTOCK_REASONS.map { |id, label| { id: id, label: label } },
            points_per_pack: SiteSetting.pick(:rewards_points_per_pack),
            raffle_notice: RewardItem::RAFFLE_DEMO_NOTICE,
            # The Overview's "running low" number: the list highlights items at or under it.
            low_stock_at: OverviewController::LOW_STOCK_AT,
            description_max: RewardItem::DESCRIPTION_MAX,
            prize_attestation_text: RewardItem::PRIZE_ATTESTATION_TEXT,
            # Production asks for the prize check before an item can show (RewardItem#prize_attestation).
            prize_check_required: PlatformMode.current == "production",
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
          item.staff_edit = true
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
        rescue ActiveRecord::InvalidForeignKey => e
          render_missing_reference(e)
        end

        # RewardItem.staff_save! locks the item row, the same lock a redemption takes, so a stock
        # edit never interleaves with a redemption's read-check-decrement. The form sends the
        # `expected_updated_at` it was opened with; if a redemption, refund or another edit changed
        # the item since (stock included), the save is refused with 409 instead of writing the old
        # stock back. A stock change without it is refused (422 expected_updated_at_required), and
        # so is a different `kind` (422 kind_locked): the type is chosen when the item is made.
        def update
          result = RewardItem.staff_save!(@item.id, item_attributes, expected_updated_at: source[:expected_updated_at],
                                                                     staff_user: current_staff_user) do |saved, changed|
            audit!("reward_item.updated", saved, { slug: saved.slug, updated_fields: changed, stock_qty: saved.stock_qty })
          end
          refusal = result.refusal
          case refusal
          when :stale
            render json: {
              error: "conflict", code: "stale_item",
              message: "This item changed since you opened it (for example, someone redeemed one). Reload it and try again.",
              reward_item: serialize(result.item.reload)
            }, status: :conflict
          when :kind_locked
            message = "Type #{RewardItem::KIND_LOCKED_MESSAGE}"
            render json: {
              error: "validation_failed", code: "kind_locked", message: message,
              details: { kind: [ RewardItem::KIND_LOCKED_MESSAGE ] }
            }, status: :unprocessable_content
          when :expected_required
            render json: {
              error: "validation_failed", code: "expected_updated_at_required",
              message: "Reload the item and try again, so the stock you save starts from the latest count.",
              details: { expected_updated_at: [ "is required to change the stock" ] }
            }, status: :unprocessable_content
          else
            queue_notify_sweep(result.item)
            render json: { reward_item: serialize(result.item.reload) }
          end
        rescue ActiveRecord::RecordNotFound
          # Deleted between finding the item and locking it.
          render json: { error: "not_found", code: "reward_item_not_found", message: "Item not found." }, status: :not_found
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
        rescue ActiveRecord::CheckViolation => e
          render_database_refusal(e)
        rescue ActiveRecord::InvalidForeignKey => e
          render_missing_reference(e)
        end

        # Relative stock change: { change: 5 } adds five, { change: -3 } takes three away, applied to
        # whatever the stock is once the row lock is held (RewardItem.change_stock!). Booked pickups
        # already left stock_qty, so "never below zero" is also "never below what's promised".
        #
        # `request_key` (8–64 letters, digits, - or _) makes a retry of the same change safe: the
        # screen keeps one key per intent, and a repeat returns the first answer (`replayed`).
        def restock
          change = restock_change
          return render_restock_refusal("invalid_change", "Enter how many to add (like 5) or take away (like -3).") if change.nil?

          key = params[:request_key].presence
          if key && !(key.is_a?(String) && RewardItem::RESTOCK_REQUEST_KEY_FORMAT.match?(key))
            return render_restock_refusal("invalid_request_key", "That didn't work. Reload the page and try again.")
          end

          reason = params[:reason]
          reason = nil unless reason.is_a?(String) && RewardItem::RESTOCK_REASONS.key?(reason)
          return render_restock_refusal("reason_required", "Pick why the stock is changing.", field: :reason) if reason.nil?

          note = params[:note].is_a?(String) ? params[:note].squish.presence : nil
          if note && note.length > RewardItem::RESTOCK_NOTE_MAX
            return render_restock_refusal("note_too_long", "Keep the note to #{RewardItem::RESTOCK_NOTE_MAX} characters.", field: :note)
          end
          if reason == "other" && note.nil?
            return render_restock_refusal("note_required", "Add a short note to say why.", field: :note)
          end

          apply = lambda do
            RewardItem.change_stock!(@item.id, change, staff_user_id: current_staff_user.id, request_key: key,
                                                       reason: reason, note: note) do |locked, was, now|
              audit!(RewardItem::RESTOCK_AUDIT_ACTION, locked,
                     { slug: locked.slug, change: change, stock_before: was, stock_after: now, request_key: key,
                       reason: reason, note: note }.compact)
            end
          end
          result = begin
            apply.call
          rescue ActiveRecord::RecordNotUnique
            # The key's entry landed first (the unique index caught it, the stock change rolled
            # back): ask again, and the lookup answers it as a replay or a reused key.
            apply.call
          end
          queue_notify_sweep(result.item)
          render json: { reward_item: serialize(result.item.reload), change: change, stock_before: result.before,
                         replayed: result.replayed }
        rescue RewardItem::StockChangeRefused => e
          render_stock_refusal(e)
        rescue ActiveRecord::RecordNotFound
          # Deleted between finding the item and locking it.
          render json: { error: "not_found", code: "reward_item_not_found", message: "Item not found." }, status: :not_found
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
          attrs = source.permit(*PERMITTED, sizes: [], also_in: [], also_in_ids: []).to_h
          attrs[:sizes_json] = attrs.delete(:sizes) if attrs.key?(:sizes)
          # `also_in_ids` (category ids) is what the admin sends; `also_in` (slugs) still works.
          attrs[:also_in_categories] = attrs.delete(:also_in) if attrs.key?(:also_in)
          attrs[:sizes_json] = [] if source.key?(:sizes) && source[:sizes].blank?
          attrs[:also_in_categories] = [] if source.key?(:also_in) && source[:also_in].blank?
          attrs[:also_in_ids] = [] if source.key?(:also_in_ids) && source[:also_in_ids].blank?
          attrs
        end

        # A whole number other than zero, sent as a JSON number or a plain "+5" / "-3" string.
        def restock_change
          raw = params[:change]
          value = raw.is_a?(Integer) ? raw : (raw.is_a?(String) && raw.strip.match?(/\A[+-]?\d{1,6}\z/) ? raw.strip.to_i : nil)
          return nil if value.nil? || value.zero? || value.abs > MAX_RESTOCK_CHANGE

          value
        end

        def render_stock_refusal(error)
          left = error.stock_qty
          case error.reason
          when :below_zero
            render_restock_refusal("stock_below_zero",
                                   "There #{left == 1 ? "is" : "are"} only #{left} in stock, so you can take away at most #{left}.",
                                   stock_qty: left)
          when :too_high
            render_restock_refusal("stock_too_high", "Stock can be at most #{RewardItem::MAX_STAFF_STOCK}.", stock_qty: left)
          else
            render json: {
              error: "conflict", code: "request_key_reused",
              message: "That didn't work. Reload the page and try again.", stock_qty: left
            }, status: :conflict
          end
        end

        def render_restock_refusal(code, message, stock_qty: nil, field: :change)
          render json: {
            error: "validation_failed", code: code, message: message,
            # The stock it found, so the screen can show it (also in details for the admin client).
            details: { field => [ message ], stock_qty: stock_qty && [ stock_qty.to_s ] }.compact, stock_qty: stock_qty
          }.compact, status: :unprocessable_content
        end

        def eligible_brands
          Brand.joins(:brand_category)
               .where(active: true, is_tobacco_corporate_only: false)
               .where.not(brand_categories: { slug: "tobacco" })
               .order(:name, :id)
        end

        # Slice R5: what members did with each item, for the list rows, in one grouped query over
        # reward_redemptions (never one per item). `redeemed`: pickups waiting or collected (not
        # cancelled, expired or no-show); `waiting`: still to be collected; `entries` and `entrants`:
        # a prize drawing's entries and the members who entered.
        def self.activity_counts(item_ids)
          empty = { redeemed: 0, waiting: 0, picked_up: 0, entries: 0, entrants: 0 }
          rows = RewardRedemption.where(reward_item_id: item_ids).group(:reward_item_id).pluck(
            :reward_item_id,
            Arel.sql("COUNT(*) FILTER (WHERE kind = 'pickup' AND status IN ('pending_pickup', 'fulfilled'))"),
            Arel.sql("COUNT(*) FILTER (WHERE kind = 'pickup' AND status = 'pending_pickup')"),
            Arel.sql("COUNT(*) FILTER (WHERE kind = 'pickup' AND status = 'fulfilled')"),
            Arel.sql("COALESCE(SUM(entries) FILTER (WHERE kind = 'raffle_entry' AND status = 'entered'), 0)"),
            Arel.sql("COUNT(DISTINCT consumer_account_id) FILTER (WHERE kind = 'raffle_entry' AND status = 'entered')")
          )
          counts = rows.to_h do |id, redeemed, waiting, picked_up, entries, entrants|
            [ id, { redeemed: redeemed, waiting: waiting, picked_up: picked_up, entries: entries.to_i, entrants: entrants } ]
          end
          Hash.new(empty).merge(counts)
        end

        # Slice N3: back in stock with members waiting on "Notify me": tell them now, not at the
        # next sweep. Never fails the save.
        def queue_notify_sweep(item)
          item = item.reload
          return unless item.stock_qty.positive? && NotifyInterest.active.for_target("reward_item", item.id).exists?

          NotifyInterestSweepJob.perform_later
        rescue StandardError => e
          Rails.logger.warn("[RewardItems] Notify me sweep not queued: #{e.class}")
        end

        # `visible_ids`: PublicVisibility.reward_item_ids for the list (looked up per item when nil).
        # `activity`: activity_counts for the list (looked up for this item when nil).
        # `notify`: NotifyInterest.counts_for the list (looked up for this item when nil).
        def serialize(item, publishable_media_ids: nil, visible_ids: nil, activity: nil, notify: nil)
          visible_ids ||= PublicVisibility.reward_item_ids([ item.id ])
          activity ||= self.class.activity_counts([ item.id ])
          notify ||= NotifyInterest.counts_for("reward_item", [ item.id ])
          RewardShopPayload.item(item, publishable_media_ids: publishable_media_ids).merge(
            id: item.id,
            slug: item.slug,
            brand_id: item.brand_id,
            category_id: item.category_id,
            # False: members don't see its row, so the item is on Current's "All" row only.
            category_active: item.reward_category&.active != false,
            also_in_ids: item.also_in_reward_categories.map(&:id),
            # `active`: the editor keeps an item's brand as a choice even after it's turned off, and
            # marks it inactive.
            brand: item.brand && { id: item.brand.id, name: item.brand.name, slug: item.brand.slug, active: item.brand.active },
            stock_qty: item.stock_qty,
            media_id: item.media_id,
            image_path: item.image_path,
            image_alt: item.image_alt,
            image_framed: item.image_framed,
            prize_content_attested: item.prize_content_attested,
            publicly_visible: visible_ids.include?(item.id),
            activity: activity[item.id],
            # Slice N3: members waiting on "Notify me", and those told once it was back in stock.
            notify_me: notify[item.id],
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

        CATEGORY_FKS = %w[fk_reward_items_category fk_reward_item_categories_category].freeze

        # Something the item points to was deleted while it was being saved (a foreign key refused
        # it): a category gets its own words; anything else (the brand, the photo) a general reload.
        def render_missing_reference(error)
          if CATEGORY_FKS.any? { |name| error.message.include?(name) }
            render json: {
              error: "validation_failed", code: "category_gone",
              message: "That category was just deleted. Pick another one and save again.",
              details: { category_id: [ "was just deleted" ] }
            }, status: :unprocessable_content
          else
            render json: {
              error: "validation_failed", code: "reference_gone",
              message: "Something this item uses (like its brand or photo) was just removed. Reload the item and try again.",
              details: {}
            }, status: :unprocessable_content
          end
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
