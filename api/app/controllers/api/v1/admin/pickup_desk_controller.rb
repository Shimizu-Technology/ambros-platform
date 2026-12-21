module Api
  module V1
    module Admin
      # The Rewards pickup desk (p2.07, `pickup.fulfill`: manage, store-scoped). Pickup staff see and
      # act on their own store's pickups only; an Owner or all-store staff pick a store. Every answer
      # carries RewardShopPayload.desk_pickup: code, item and size, store and window, a masked member
      # reference. A phone number is only ever read (exact match on the deterministic encryption,
      # after the signup normalization), never sent back, and each member lookup (phone or member
      # reference) is audited and limited per staff member. Answers are never cached.
      #
      #   GET  /api/v1/admin/pickup_desk?store_id=        stores you can pick, and that store's list
      #   POST /api/v1/admin/pickup_desk/lookup           { store_id, code } or { store_id, phone }
      #   POST /api/v1/admin/pickup_desk/pickups/:id/fulfill  { idempotency_key, id_checked: true }
      #   POST /api/v1/admin/pickup_desk/pickups/:id/no_show  { idempotency_key, override_window, return_points }
      #
      # Slice R4, dated store visits:
      #   GET  /api/v1/admin/pickup_desk/visits?store_id=&date=  one store's visits on one day, by
      #        window (booked and capacity), plus each bookable day's count, so the store can prepare
      #   POST /api/v1/admin/pickup_desk/pickups/:id/rebook    { pickup_date, pickup_window }
      # Missed visits: while StoreVisitRules holds their points, no_show only marks the visit missed;
      # return_points: true gives the points back (the pickup closes as a no-show).
      class PickupDeskController < BaseController
        PERMISSION = "pickup.fulfill".freeze
        LIST_LIMIT = 200
        DONE_LIMIT = 100
        # Member lookups (phone or member reference) share one budget per staff member with the
        # Members screen and the Pickups list's member filter (AdminMemberLookupThrottle).
        LOOKUP_ACTION = "pickup_desk.member_lookup".freeze
        CODE_FORMAT = /\A(?:CG-?)?([A-Z0-9]{6})\z/
        REFERENCE_FORMAT = /\ACGR-[A-Z0-9]{10}\z/
        GUAM = RewardRedemption::GUAM_TIMEZONE
        # How far back the visit list goes (a store checking yesterday's missed visits).
        VISIT_LOOKBACK_DAYS = 7

        # Prepended, so the base controller's sign-in, deactivation and two-step refusals send
        # no-store as well.
        prepend_before_action :no_store
        before_action :require_desk_access!

        rescue_from RewardRedemptionError do |error|
          render json: error.as_json, status: error.status
        end

        def show
          stores = desk_stores
          store = chosen_store(stores, required: false)
          payload = { stores: stores.map { |s| store_json(s) }, store_fixed: stores.size == 1,
                      store_id: store&.id, today: guam_today.iso8601 }
          if store
            pending = desk_scope.where(pickup_store_id: store.id, status: "pending_pickup")
                                .order(:pickup_date, :pickup_window_ends_at, :id).limit(LIST_LIMIT).to_a
            payload[:pending] = desk_json(pending)
            payload[:done_today] = desk_json(done_today(store))
          end
          payload[:platform_mode] = PlatformMode.current.to_s
          payload[:missed_visit_policy] = StoreVisitRules.current.missed_policy
          render json: payload
        end

        # One store's visits on one Guam day (today when no date is given), oldest window first:
        # waiting and collected visits, and those marked missed. `windows` says how full each window
        # is on the chosen day. `days` lists the bookable days (the rebook dialog's choices), each
        # with its waiting count; `schedule_days` adds, for Visits by day, any day in the last
        # VISIT_LOOKBACK_DAYS or now closed that still has visits, marked past or closed.
        def visits
          store = chosen_store(desk_stores, required: true)
          rules = StoreVisitRules.current
          schedule = StoreVisitSchedule.new(store, rules: rules)
          date = params[:date].present? ? StoreVisitSchedule.parse_date(params[:date]) : schedule.today
          from = schedule.today - VISIT_LOOKBACK_DAYS
          unless date && date.between?(from, schedule.last_day)
            raise RewardRedemptionError.new(:invalid_pickup_day, message: "Pick a day from the list.")
          end

          visits = desk_scope.where(pickup_store_id: store.id, pickup_date: date, status: StoreVisitSchedule::LIVE_STATUSES)
                             .order(:pickup_window_ends_at, :id).limit(LIST_LIMIT).to_a
          bookable = schedule.days(staff: true).map { |row| Date.iso8601(row[:date]) }
          counts = RewardRedemption.where(kind: "pickup", pickup_store_id: store.id, pickup_date: from..schedule.last_day,
                                          status: StoreVisitSchedule::LIVE_STATUSES)
                                   .group(:pickup_date, :status).count
          waiting = ->(day) { counts.fetch([ day, "pending_pickup" ], 0) }
          live = ->(day) { waiting.(day) + counts.fetch([ day, "fulfilled" ], 0) }
          listed = (bookable + counts.keys.map(&:first)).uniq.sort
          render json: {
            store_id: store.id, date: date.iso8601, today: schedule.today.iso8601,
            closed: store.closed_on?(date), pickup_day: store.pickup_on?(date),
            capacity: store.visit_window_capacity, rules: rules.as_json,
            windows: schedule.day(date)[:windows],
            days: bookable.map { |day| { date: day.iso8601, waiting: waiting.(day) } },
            schedule_days: listed.map do |day|
              { date: day.iso8601, waiting: waiting.(day), visits: live.(day), bookable: bookable.include?(day),
                closed: store.closed_on?(day), past: day < schedule.today }
            end,
            visits: desk_json(visits)
          }
        end

        def rebook
          redemption = desk_redemption!
          result = RewardVisitReschedule.call(redemption: redemption, pickup_date: params[:pickup_date],
                                              pickup_window: params[:pickup_window], by: "staff",
                                              staff_user: current_staff_user, request_id: request.request_id)
          render json: { pickup: RewardShopPayload.desk_pickup(desk_scope.find(result.redemption.id)),
                         changed: result.changed }
        end

        def lookup
          stores = desk_stores
          store = chosen_store(stores, required: true)
          pickups =
            if params[:phone].present?
              phone_lookup(store)
            else
              code_lookup(params[:code].to_s, store)
            end
          render json: { pickups: desk_json(pickups) }
        end

        def fulfill
          redemption = desk_redemption!
          result = RewardPickupDesk.fulfill!(redemption: redemption, staff_user: current_staff_user,
                                             action_key: params[:idempotency_key], id_checked: params[:id_checked] == true,
                                             request_id: request.request_id)
          render_result(result)
        end

        def no_show
          redemption = desk_redemption!
          result = RewardPickupDesk.no_show!(redemption: redemption, staff_user: current_staff_user,
                                             action_key: params[:idempotency_key],
                                             override_window: params[:override_window] == true,
                                             return_points: params[:return_points] == true,
                                             request_id: request.request_id)
          render_result(result)
        end

        private

        def require_desk_access!
          return if current_ability.can_any?(PERMISSION, :manage)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to the Rewards pickup desk.")
        end

        def desk_scope
          RewardRedemption.where(kind: "pickup")
                          .includes({ reward_item: :media }, :pickup_store, :consumer_account,
                                    :id_checked_by_staff_user, :no_show_by_staff_user)
        end

        # The stores this person can work: every store for all-scope access, else their own.
        def desk_stores
          scope = current_ability.scope(PERMISSION, :manage)
          stores = scope.all ? PickupStore.all : PickupStore.where(id: scope.pickup_store_ids)
          stores.order(:sort_order, :name, :id).to_a
        end

        # One store: the only one there is, or the one asked for (403 if it isn't theirs).
        def chosen_store(stores, required:)
          return stores.first if stores.size == 1 && params[:store_id].blank?

          if params[:store_id].blank?
            raise RewardRedemptionError.new(:invalid_pickup_store, message: "Pick your store first.") if required

            return nil
          end

          store = stores.find { |s| s.id == StaffAbility.strict_id(params[:store_id].to_s) }
          return store if store

          raise RewardRedemptionError.new(:wrong_store, message: "You can't see pickups for that store.")
        end

        def guam_today
          Time.current.in_time_zone(GUAM).to_date
        end

        def done_today(store)
          start = Time.current.in_time_zone(GUAM).beginning_of_day
          desk_scope.where(pickup_store_id: store.id)
                    .where("(status = 'fulfilled' AND id_checked_at >= :start) OR (status = 'no_show' AND no_show_at >= :start)", start: start)
                    .order(updated_at: :desc, id: :desc).limit(DONE_LIMIT).to_a
        end

        # A confirmation code (with or without "CG-", any case, stray spaces) finds that pickup in
        # any state, so the desk can say "Already collected" or "Expired". A member reference finds
        # that member's pending pickups at this store. Another store's pickup is a plain 403 that
        # never says which store.
        def code_lookup(raw, store)
          text = raw.upcase.gsub(/[\s–—]/, "").tr("_", "-")
          return member_lookup!("reference", store) { ConsumerAccount.find_by(public_reference: text) } if REFERENCE_FORMAT.match?(text)

          match = CODE_FORMAT.match(text)
          raise RewardRedemptionError.new(:redemption_not_found, message: "Type the pickup code, like CG-7K3QXM.") unless match

          redemption = desk_scope.find_by(confirmation_code: "CG-#{match[1]}")
          raise RewardRedemptionError.new(:redemption_not_found, message: "We couldn't find a pickup with that code. Check it and try again.") if redemption.nil?

          ensure_store!(redemption)
          [ redemption ]
        end

        # Exact match on the encrypted phone, normalized the way signup normalizes it. Only that
        # member's pending pickups at this store come back; the number never does.
        def phone_lookup(store)
          phone = ConsumerPhone.normalize(params[:phone].to_s)
          raise RewardRedemptionError.new(:invalid_phone) if phone.nil?

          member_lookup!("phone", store) { ConsumerAccount.find_by(phone_e164: phone) }
        end

        # Phone and member-reference lookups: the shared budget, the find and the activity log entry
        # under one per-staff lock. The entry never holds the number or reference typed, and never
        # whether that person is a member (an unknown number and a member with nothing waiting read
        # the same), only whether a pickup was waiting at this store.
        def member_lookup!(method, store)
          AdminMemberLookupThrottle.lookup!(staff_user: current_staff_user, action: LOOKUP_ACTION,
                                            target_type: "PickupStore", request_id: request.request_id) do
            pickups = pending_for(yield, store)
            [ pickups, store.id, { method: method, has_pending_pickup: pickups.any? } ]
          end
        rescue AdminMemberLookupThrottle::Limited
          raise RewardRedemptionError.new(:lookup_limited)
        end

        def pending_for(account, store)
          return [] if account.nil?

          desk_scope.where(consumer_account_id: account.id, pickup_store_id: store.id, status: "pending_pickup")
                    .order(:pickup_date, :pickup_window_ends_at, :id).limit(LIST_LIMIT).to_a
        end


        def desk_redemption!
          redemption = RewardRedemption.where(kind: "pickup").find_by(id: params[:id])
          raise RewardRedemptionError.new(:redemption_not_found) if redemption.nil?

          ensure_store!(redemption)
          redemption
        end

        def ensure_store!(redemption)
          return if current_ability.fulfill_redemptions?(pickup_store_id: redemption.pickup_store_id)

          # Never which store: ids are sequential, so naming it would map other stores' orders.
          raise RewardRedemptionError.new(:wrong_store)
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end

        def render_result(result)
          redemption = desk_scope.find(result.redemption.id)
          render json: { pickup: RewardShopPayload.desk_pickup(redemption), replayed: result.replayed }
        end

        # The desk's rows, with one photo-clearance lookup for the whole list (never one per row).
        def desk_json(redemptions, now: Time.current)
          publishable = RewardItem.publishable_media_ids(redemptions.map { |r| r.reward_item.media_id })
          redemptions.map { |r| RewardShopPayload.desk_pickup(r, now: now, publishable_media_ids: publishable) }
        end

        def store_json(store)
          { id: store.id, name: store.name, village: store.village, active: store.active }
        end
      end
    end
  end
end
