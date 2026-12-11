module Api
  module V1
    module Admin
      # The Rewards shop's Drawings tab (slice D1, A12), under `current.redemptions`: `view` to see
      # each drawing, its entries and winners; `manage` to draw, redraw and call off. Every action is
      # checked here and written to the activity log by its service. Members show as a masked
      # reference only, never a phone, email or name. Answers are never cached.
      #
      #   GET  /api/v1/admin/reward_drawings?page=               prize drawings, newest draw first, LIMIT a page
      #   POST /api/v1/admin/reward_drawings/:id/draw             { count, request_key }
      #   POST /api/v1/admin/reward_drawings/:id/call_off         refunds the entries (idempotent; a big
      #                                                           drawing finishes in RewardDrawingCallOffJob)
      #   POST /api/v1/admin/reward_drawing_winners/:id/redraw    { reason: did_not_claim | not_eligible, note }
      class RewardDrawingsController < BaseController
        PERMISSION = "current.redemptions".freeze
        LIMIT = 100

        prepend_before_action :no_store
        before_action :require_access!

        rescue_from RewardRedemptionError do |error|
          render json: error.as_json, status: error.status
        end

        def index
          page = [ StaffAbility.strict_id(params[:page].to_s) || 1, 10_000 ].min
          items = RewardItem.where(kind: "raffle").order(Arel.sql("draw_at DESC NULLS LAST"), id: :desc)
                            .offset((page - 1) * LIMIT).limit(LIMIT + 1).to_a
          more = items.size > LIMIT
          render json: {
            drawings: drawings_json(items.first(LIMIT)),
            next_page: more ? page + 1 : nil,
            can_manage: current_ability.can?(PERMISSION, :manage),
            claim_days: RewardDrawingWinner::CLAIM_DAYS,
            max_winners: RewardDrawingWinner::MAX_WINNERS
          }
        end

        def draw
          item = find_drawing!
          result = RewardDrawingDraw.draw!(item: item, count: params[:count], staff_user: current_staff_user,
                                           request_key: params[:request_key], request_id: request.request_id)
          RewardDrawingNotice.queue_emails(result.winners) unless result.replayed
          render json: { drawing: drawings_json([ item.reload ]).first, replayed: result.replayed }
        end

        def redraw
          winner = RewardDrawingWinner.find_by(id: StaffAbility.strict_id(params[:id].to_s))
          raise RewardRedemptionError.new(:winner_not_found) if winner.nil?

          fresh = RewardDrawingDraw.redraw!(winner: winner, reason: params[:reason], note: params[:note],
                                            staff_user: current_staff_user, request_id: request.request_id)
          RewardDrawingNotice.queue_emails([ fresh ])
          render json: { drawing: drawings_json([ fresh.reward_item ]).first }
        end

        def call_off
          item = find_drawing!
          result = RewardDrawingCallOff.call!(item: item, staff_user: current_staff_user, request_id: request.request_id,
                                              limit: RewardDrawingCallOff::REQUEST_BATCH)
          finishing = result.remaining_entries.positive? && queue_finish(item)
          render json: {
            drawing: drawings_json([ result.item ]).first,
            refunded_entries: result.refunded_entries,
            refunded_points: result.refunded_points,
            remaining_entries: result.remaining_entries,
            finishing_in_background: finishing
          }
        end

        private

        def require_access!
          level = action_name == "index" ? :view : :manage
          return if current_ability.can?(PERMISSION, level)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: level == :view ? "You don't have access to prize drawings." :
                                                                  "You can look at prize drawings, but not draw or change them.")
        end

        def find_drawing!
          item = RewardItem.find_by(id: StaffAbility.strict_id(params[:id].to_s), kind: "raffle")
          raise RewardRedemptionError.new(:drawing_not_found) if item.nil?

          item
        end

        # The rest of a big drawing's refunds. A queue hiccup isn't an error: the tab shows what is
        # left and "Finish refunding".
        def queue_finish(item)
          RewardDrawingCallOffJob.perform_later(item.id, current_staff_user.id)
          true
        rescue StandardError => e
          Rails.logger.warn("[RewardDrawingsController] Call-off finish not queued item=#{item.id}: #{e.class}")
          false
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end

        # A few grouped queries for the whole list, never one per drawing.
        def drawings_json(items)
          ids = items.map(&:id)
          entries = RewardRedemption.where(reward_item_id: ids, kind: "raffle_entry")
          entered = entries.where(status: "entered").group(:reward_item_id)
          totals = entered.sum(:entries)
          members = entered.distinct.count(:consumer_account_id)
          eligible = entered.joins(:consumer_account).where(consumer_accounts: { status: "active" })
                            .distinct.count(:consumer_account_id)
          refunded = entries.where(status: "cancelled").group(:reward_item_id).sum(:entries)
          # Everything but the pool (a long JSON list per winner that only an audit needs).
          winners = RewardDrawingWinner.select(RewardDrawingWinner.column_names - [ "pool" ])
                                       .where(reward_item_id: ids)
                                       .includes(:consumer_account, :drawn_by_staff_user, :redrawn_by_staff_user,
                                                 prize_pickups: :pickup_store)
                                       .order(:position, :id).group_by(&:reward_item_id)
          all_winners = winners.values.flatten
          member_entries = member_entry_counts(all_winners)
          emails = email_statuses(all_winners)
          now = Time.current
          items.map do |item|
            rows = winners.fetch(item.id, [])
            {
              id: item.id,
              title: item.title,
              active: item.active,
              draw_at: item.draw_at&.iso8601,
              draw_due: item.draw_due?(now),
              called_off_at: item.drawing_called_off_at&.iso8601,
              entries_total: totals.fetch(item.id, 0),
              members_count: members.fetch(item.id, 0),
              eligible_members_count: eligible.fetch(item.id, 0),
              refunded_entries_count: refunded.fetch(item.id, 0),
              # A called-off drawing whose refunds haven't all gone through yet ("Finish refunding").
              entries_left_to_refund: item.drawing_called_off? ? totals.fetch(item.id, 0) : 0,
              points_cost: item.points_cost,
              drawn: item.drawn? || rows.any?,
              winners: rows.map { |w| winner_json(w, member_entries, emails, now) }
            }
          end
        end

        def winner_json(winner, member_entries, emails, now)
          pickup = winner.live_prize_pickup || winner.prize_pickups.max_by(&:id)
          {
            id: winner.id,
            position: winner.position,
            status: winner.status,
            member_reference: ConsumerAccount.mask_reference(winner.consumer_account&.public_reference),
            member_status: winner.consumer_account&.status,
            member_entries: member_entries.fetch([ winner.reward_item_id, winner.consumer_account_id ], 0),
            pool_total: winner.pool_total,
            drawn_at: winner.drawn_at.iso8601,
            drawn_by: RewardShopPayload.staff_name(winner.drawn_by_staff_user),
            claim_by: winner.claim_by.iso8601,
            claim_open: winner.claim_open?(now),
            prize_pickup: pickup && {
              confirmation_code: pickup.confirmation_code, status: pickup.status,
              store_name: pickup.pickup_store&.name, pickup_date: pickup.pickup_date&.iso8601,
              pickup_window_label: pickup.window_label
            },
            email: emails.fetch(winner.id, "none"),
            redrawn_at: winner.redrawn_at&.iso8601,
            redrawn_by: RewardShopPayload.staff_name(winner.redrawn_by_staff_user),
            redraw_reason: winner.redraw_reason,
            redraw_note: winner.redraw_note,
            replaces_winner_id: winner.replaces_winner_id
          }
        end

        # Each winner's own entries in that drawing (what weighted their chance).
        def member_entry_counts(winners)
          return {} if winners.empty?

          RewardRedemption.where(kind: "raffle_entry", reward_item_id: winners.map(&:reward_item_id).uniq,
                                 consumer_account_id: winners.map(&:consumer_account_id).uniq)
                          .group(:reward_item_id, :consumer_account_id).sum(:entries)
        end

        # The newest "You won" email per winner: queued, delivered, failed or skipped. No row: "none".
        def email_statuses(winners)
          return {} if winners.empty?

          NotificationDelivery.where(alert_kind: "drawing_winner", subject_id: winners.map(&:id))
                              .order(:id).pluck(:subject_id, :status).to_h
        end
      end
    end
  end
end
