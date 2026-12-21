module Api
  module V1
    module Admin
      # Current Guam Rewards pickup stores (p2.06, spec §3 pickup_stores), managed with the catalog
      # under `current.rewards_catalog` (view for reads, manage for writes; everyone else 403).
      # A store with redemptions or staff assignments can't be deleted (422): hide it instead.
      #
      # Slice R5: each store carries its waiting pickups and the counter staff assigned to it, from
      # two grouped queries for the whole list. Staff never type a slug: a new store gets one made
      # from its name (PickupStore.slug_from_name).
      class PickupStoresController < BaseController
        # A pickup_weekdays value that isn't a flat list of scalars (e.g. [[1]]) would otherwise be
        # dropped by strong params and leave the old schedule in place with a 200.
        class MalformedWeekdays < StandardError; end
        # Slice R4: the same for closed_dates (a string, an object or a nested list).
        class MalformedClosedDates < StandardError; end

        before_action :require_catalog_access!
        before_action :set_store, only: %i[update destroy]

        def index
          stores = PickupStore.ordered.to_a
          usage = self.class.usage_counts(stores.map(&:id))
          # The visit window length, read once for the whole list.
          minutes = StoreVisitRules.current.window_minutes
          render json: {
            pickup_stores: stores.map { |store| serialize(store, usage: usage, window_minutes: minutes) },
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
        rescue MalformedClosedDates
          render_validation_error(nil, message: "Closed dates must be a list of dates like 2026-12-25.",
                                       details: { closed_dates: [ "must be a list of dates" ] })
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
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
        rescue MalformedClosedDates
          render_validation_error(nil, message: "Closed dates must be a list of dates like 2026-12-25.",
                                       details: { closed_dates: [ "must be a list of dates" ] })
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug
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
            render_validation_error(nil, message: "This store has pickups or counter staff, so it can't be deleted. " \
                                                  "Hide it instead: members stop seeing it, and its history stays.",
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
          attrs = source.permit(:slug, :name, :village, :address, :hours_text, :sort_order, :active,
                                :visit_window_capacity, pickup_weekdays: [], closed_dates: []).to_h
          # Slice R4: only an empty list clears the closed dates (strong params drop an empty array).
          # Anything else that isn't a list of date strings ("", {}, false, null) is a 422, never a wipe.
          if source.key?(:closed_dates)
            raw = source[:closed_dates]
            if raw == []
              attrs[:closed_dates] = []
            elsif !raw.is_a?(Array) || !raw.all? { |date| date.is_a?(String) }
              raise MalformedClosedDates
            end
          end
          if source.key?(:pickup_slots)
            # Never let strong params silently drop malformed entries or turn a
            # single object into an array of one window.
            attrs[:hours_text] = nil
            raw_slots = source[:pickup_slots]
            attrs[:pickup_slots] = if raw_slots.is_a?(Array)
              raw_slots.map do |slot|
                slot.permit(:start, :end).to_h if slot.is_a?(ActionController::Parameters) && slot.keys.sort == %w[end start]
              end
            end
          end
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

        # { store_id => { waiting:, pickups:, staff:, in_use: } }, from two grouped queries for any
        # number of stores. waiting: pickups waiting there now; pickups: every pickup ever booked
        # there; staff: active staff assigned to the store; in_use: any pickup or any assignment
        # (active or not), which keeps the store from being deleted.
        def self.usage_counts(store_ids)
          return {} if store_ids.empty?

          pickups = RewardRedemption.where(pickup_store_id: store_ids).group(:pickup_store_id).pluck(
            :pickup_store_id, Arel.sql("COUNT(*) FILTER (WHERE status = 'pending_pickup')"), Arel.sql("COUNT(*)")
          ).to_h { |id, waiting, total| [ id, [ waiting, total ] ] }
          staff = StaffRoleAssignment.joins(:staff_user).where(pickup_store_id: store_ids).group(:pickup_store_id).pluck(
            :pickup_store_id, Arel.sql("COUNT(*)"),
            Arel.sql("COUNT(DISTINCT staff_role_assignments.staff_user_id) FILTER (WHERE staff_users.deactivated_at IS NULL)")
          ).to_h { |id, assigned, active| [ id, [ assigned, active ] ] }
          store_ids.index_with do |id|
            waiting, total = pickups.fetch(id, [ 0, 0 ])
            assigned, active = staff.fetch(id, [ 0, 0 ])
            { waiting: waiting, pickups: total, staff: active, in_use: total.positive? || assigned.positive? }
          end
        end

        def serialize(store, usage: nil, window_minutes: nil)
          usage ||= self.class.usage_counts([ store.id ])
          counts = usage.fetch(store.id)
          RewardShopPayload.store(store, window_minutes: window_minutes).merge(id: store.id, slug: store.slug, sort_order: store.sort_order,
                                               pickup_slots: store.pickup_slots,
                                               visit_window_capacity: store.visit_window_capacity,
                                               closed_dates: Array(store.closed_dates).map(&:iso8601),
                                               active: store.active, is_sample: store.is_sample,
                                               waiting_pickups: counts[:waiting], staff_count: counts[:staff],
                                               in_use: counts[:in_use], updated_at: store.updated_at.iso8601)
        end

        # A web address another store already has (two saves racing past the uniqueness check). A
        # slug staff typed (older clients) keeps the error on the slug; otherwise it is about the
        # name the address was made from, since the screen never shows the slug.
        def render_duplicate_slug
          if store_source[:slug].present?
            render_validation_error(nil, message: "Another store already uses that web address. Pick a different one.",
                                         details: { slug: [ "is already used by another store" ] })
          else
            render_validation_error(nil, message: "Another store was saved with this name at the same moment. Save again.",
                                         details: { name: [ "was just used by another store" ] })
          end
        end

        def store_source
          params[:pickup_store].is_a?(ActionController::Parameters) ? params[:pickup_store] : params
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
