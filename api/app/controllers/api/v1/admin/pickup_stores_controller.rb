module Api
  module V1
    module Admin
      # Current Guam Rewards pickup stores (p2.06, spec §3 pickup_stores), managed with the catalog
      # under `current.rewards_catalog` (view for reads, manage for writes; everyone else 403).
      # A store with redemptions or staff assignments can't be deleted (422): turn it off instead.
      class PickupStoresController < BaseController
        # A pickup_weekdays value that isn't a flat list of scalars (e.g. [[1]]) would otherwise be
        # dropped by strong params and leave the old schedule in place with a 200.
        class MalformedWeekdays < StandardError; end

        before_action :require_catalog_access!
        before_action :set_store, only: %i[update destroy]

        def index
          render json: {
            pickup_stores: PickupStore.ordered.map { |store| serialize(store) },
            pickup_windows: RewardShopPayload.pickup_windows,
            can_manage: current_ability.can?("current.rewards_catalog", :manage)
          }
        end

        def create
          store = PickupStore.new(store_attributes)
          ActiveRecord::Base.transaction do
            store.save!
            audit!("pickup_store.created", store, { slug: store.slug })
          end
          render json: { pickup_store: serialize(store) }, status: :created
        rescue MalformedWeekdays
          render_validation_error(nil, message: "Pickup days must be a list of weekdays 0 (Sunday) to 6 (Saturday).",
                                       details: { pickup_weekdays: [ "must be a list of weekdays" ] })
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_validation_error(nil, message: "A store with that slug already exists.", details: { slug: [ "has already been taken" ] })
        end

        def update
          ActiveRecord::Base.transaction do
            @store.lock!
            @store.assign_attributes(store_attributes)
            changed = @store.changed.sort
            @store.save!
            audit!("pickup_store.updated", @store, { slug: @store.slug, updated_fields: changed })
          end
          render json: { pickup_store: serialize(@store) }
        rescue MalformedWeekdays
          render_validation_error(nil, message: "Pickup days must be a list of weekdays 0 (Sunday) to 6 (Saturday).",
                                       details: { pickup_weekdays: [ "must be a list of weekdays" ] })
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_validation_error(nil, message: "A store with that slug already exists.", details: { slug: [ "has already been taken" ] })
        end

        # In-use check and delete under the store row lock (PickupStoreRemoval).
        def destroy
          id = @store.id
          case PickupStoreRemoval.call(store: @store, staff_user: current_staff_user, request_id: request.request_id)
          when :deleted
            render json: { deleted: true, id: id }
          when :not_found
            render json: { error: "not_found", code: "pickup_store_not_found", message: "Store not found." }, status: :not_found
          else
            render_validation_error(nil, message: "This store has pickups or staff assigned. Turn it off instead of deleting it.",
                                         details: { base: [ "is in use" ] }, code: "pickup_store_in_use")
          end
        end

        private

        def require_catalog_access!
          return if current_ability.can?("current.rewards_catalog", required_level)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to the Rewards pickup stores.")
        end

        def set_store
          @store = PickupStore.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "pickup_store_not_found", message: "Store not found." }, status: :not_found
        end

        def store_attributes
          source = params[:pickup_store].is_a?(ActionController::Parameters) ? params[:pickup_store] : params
          attrs = source.permit(:slug, :name, :village, :address, :hours_text, :sort_order, :active, pickup_weekdays: []).to_h
          if source.key?(:pickup_weekdays)
            raw = source[:pickup_weekdays]
            if raw.blank?
              attrs[:pickup_weekdays] = []
            elsif !raw.is_a?(Array) || !raw.all? { |day| day.is_a?(String) || day.is_a?(Integer) }
              raise MalformedWeekdays
            end
          end
          attrs
        end

        def serialize(store)
          RewardShopPayload.store(store).merge(id: store.id, slug: store.slug, sort_order: store.sort_order,
                                               active: store.active, is_sample: store.is_sample,
                                               updated_at: store.updated_at.iso8601)
        end

        def audit!(action, store, metadata)
          AuditLog.record!(actor: current_staff_user, action: action, target_type: "PickupStore",
                           target_id: store.id, metadata: metadata, request_id: request.request_id)
        end

        def render_validation_error(record, message: nil, details: nil, code: "validation_failed")
          render json: {
            error: "validation_failed", code: code,
            message: message || record.errors.full_messages.to_sentence,
            details: details || record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end
