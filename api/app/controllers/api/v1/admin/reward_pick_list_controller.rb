module Api
  module V1
    module Admin
      # The warehouse's "To send to stores" pick list (slice R5): waiting pickups for a Guam day or
      # range, grouped by store, then item and size (RewardPickList, shared with the daily digest).
      #
      # Who sees it:
      #   * `current.redemptions: manage` or `current.rewards_catalog: manage` (the Rewards team):
      #     every store, and they can mark lines "Sent to store";
      #   * `pickup.fulfill` (the pickup desk): all-store desk staff see every store and can mark
      #     lines; store-scoped desk staff see their own store only and can't mark anything (the
      #     warehouse does that). Another store's id is a plain 403 that never names the store.
      # Everyone else gets 403. Rows never carry a member at all, only counts.
      #
      #   GET  /api/v1/admin/reward_pick_list?from=YYYY-MM-DD&to=YYYY-MM-DD&store_id=
      #   POST /api/v1/admin/reward_pick_list/sent  { store_id, redemption_ids: [...], sent: true|false }
      class RewardPickListController < BaseController
        GUAM = RewardRedemption::GUAM_TIMEZONE
        DATE_FORMAT = /\A\d{4}-\d{2}-\d{2}\z/
        MAX_IDS = 500

        prepend_before_action :no_store
        before_action :require_pick_list_access!

        def show
          from, to = read_range
          return if performed?

          store_ids = visible_store_ids
          if params[:store_id].present?
            store_id = StaffAbility.strict_id(params[:store_id].to_s)
            return render_wrong_store unless store_id && (store_ids.nil? || store_ids.include?(store_id))

            store_ids = [ store_id ]
          end

          stores = RewardPickList.call(from: from, to: to, store_ids: store_ids)
          render json: {
            from: from.iso8601, to: to.iso8601, today: guam_today.iso8601,
            stores: stores.map { |entry| store_json(entry) },
            store_choices: store_choices(visible_store_ids),
            can_mark_sent: can_mark_sent?,
            platform_mode: PlatformMode.current.to_s
          }
        end

        # Marks pickups as sent to their store, or takes the mark off. Only waiting pickups at that
        # store change. Written to the activity log with the count, never the member.
        def sent
          return render_permission_denied("Only the Rewards team or all-store pickup staff can mark pickups as sent.") unless can_mark_sent?

          store_id = StaffAbility.strict_id(params[:store_id].to_s)
          store = store_id && PickupStore.find_by(id: store_id)
          return render_wrong_store if store.nil?

          ids = Array(params[:redemption_ids]).filter_map { |id| StaffAbility.strict_id(id.is_a?(Integer) ? id : id.to_s) }.uniq
          if ids.size > MAX_IDS
            return render json: { error: "validation_failed", code: "too_many_pickups",
                                  message: "That's more than #{MAX_IDS} pickups at once. Mark them a few lines at a time." },
                          status: :unprocessable_content
          end
          if ids.empty? || ![ true, false ].include?(params[:sent])
            return render json: { error: "validation_failed", code: "invalid_request",
                                  message: "Pick the pickups to mark, then try again." }, status: :unprocessable_content
          end

          changed = 0
          ActiveRecord::Base.transaction do
            changed = RewardPickList.mark_sent!(store: store, ids: ids, sent: params[:sent], staff_user: current_staff_user)
            if changed.positive?
              AuditLog.record!(actor: current_staff_user,
                               action: params[:sent] ? "reward_redemption.dispatched" : "reward_redemption.dispatch_undone",
                               target_type: "PickupStore", target_id: store.id,
                               metadata: { pickup_store_id: store.id, pickup_count: changed }, request_id: request.request_id)
            end
          end
          render json: { changed: changed, sent: params[:sent] }
        end

        private

        def require_pick_list_access!
          return if rewards_team? || current_ability.can_any?("pickup.fulfill", :manage)

          render_permission_denied("You don't have access to the pick list.")
        end

        def rewards_team?
          current_ability.can?("current.redemptions", :manage) || current_ability.can?("current.rewards_catalog", :manage)
        end

        def can_mark_sent?
          rewards_team? || current_ability.scope("pickup.fulfill", :manage).all
        end

        # nil = every store; otherwise the desk stores this person works.
        def visible_store_ids
          return nil if rewards_team?

          scope = current_ability.scope("pickup.fulfill", :manage)
          scope.all ? nil : scope.pickup_store_ids
        end

        def store_choices(ids)
          stores = ids.nil? ? PickupStore.all : PickupStore.where(id: ids)
          stores.ordered.pluck(:id, :name).map { |id, name| { id: id, name: name } }
        end

        # One day (from only), or a range of at most RewardPickList::MAX_DAYS. Defaults to tomorrow,
        # the first day members can book.
        def read_range
          from = read_date(:from) || (guam_today + 1)
          to = read_date(:to) || from
          return if performed?

          if to < from
            render_invalid(:to, "The end date is before the start date.")
          elsif (to - from).to_i >= RewardPickList::MAX_DAYS
            render_invalid(:to, "Pick at most #{RewardPickList::MAX_DAYS} days at a time.")
          else
            [ from, to ]
          end
        end

        def read_date(key)
          raw = params[key].to_s.strip
          return nil if raw.empty? || performed?
          return Date.iso8601(raw) if DATE_FORMAT.match?(raw)

          render_invalid(key, "Use a date like 2026-12-31.")
          nil
        rescue Date::Error
          render_invalid(key, "Use a date like 2026-12-31.")
          nil
        end

        def render_invalid(field, message)
          render json: { error: "validation_failed", code: "invalid_filter", message: message,
                         details: { field => [ message ] } }, status: :unprocessable_content
        end

        # Never which store: ids are sequential.
        def render_wrong_store
          render json: { error: "forbidden", code: "wrong_store", message: "You can't see that store's pick list." },
                 status: :forbidden
        end

        def guam_today
          Time.current.in_time_zone(GUAM).to_date
        end

        def store_json(entry)
          store = entry[:store]
          {
            store: { id: store.id, name: store.name, village: store.village },
            total: entry[:total],
            sent: entry[:sent],
            lines: entry[:lines].map do |line|
              {
                item: line.item, size: line.size, count: line.count, sent_count: line.sent_count,
                waiting_count: line.waiting_count, pickup_dates: line.pickup_dates.map(&:iso8601),
                waiting_ids: line.waiting_ids, sent_ids: line.sent_ids, last_sent_at: line.last_sent_at&.utc&.iso8601
              }
            end
          }
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end
      end
    end
  end
end
