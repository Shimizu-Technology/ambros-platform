module Api
  module V1
    module Rewards
      # A member's Rewards shop redemptions (p2.06).
      #   GET  /api/v1/rewards/redemptions                     the member's pickups and raffle entries
      #   POST /api/v1/rewards/redemptions                     redeem: a pickup or raffle entries
      #   POST /api/v1/rewards/redemptions/:code/cancel        cancel a pending pickup (points back),
      #                                                        until its visit window starts
      #   POST /api/v1/rewards/redemptions/:code/reschedule    { pickup_date, pickup_window }: move a
      #                                                        waiting visit (same store), until it starts
      #   GET  /api/v1/rewards/visit_days?pickup_store_id=     slice R4: the days and visit windows a
      #                                                        member can book at a store right now
      #   POST /api/v1/rewards/wins/:id/pickup                 a drawing winner books the prize pickup
      #                                                        (slice D1): store, day and time, free
      # Refusals: 422 insufficient_points / invalid pickup or size; 409 out_of_stock,
      # per_member_limit, or a pickup already cancelled, expired or picked up; 404 unknown item or code.
      class RedemptionsController < BaseController
        before_action :authenticate_consumer!
        before_action :no_store

        rescue_from RewardRedemptionError do |error|
          render json: error.as_json, status: error.status
        end

        LIMIT = 50

        # Every pending pickup (they carry the code and Cancel), plus the newest history. A burst of
        # raffle entries can never push a pending pickup out of the list.
        def index
          scope = current_consumer_account.reward_redemptions.includes({ reward_item: :media }, :pickup_store)
          # Uncapped: each pending pickup cost points, and its code and Cancel must never drop off.
          pending = scope.pending_pickup.order(created_at: :desc, id: :desc).to_a
          recent = scope.where.not(status: "pending_pickup").order(created_at: :desc, id: :desc).limit(LIMIT).to_a
          redemptions = pending + recent
          publishable = RewardItem.publishable_media_ids(redemptions.map { |r| r.reward_item.media_id })
          render json: {
            redemptions: redemptions.map do |redemption|
              RewardShopPayload.consumer_redemption(redemption, publishable_media_ids: publishable)
            end,
            points_balance: RewardLedgerEntry.balance_for(current_consumer_account.id),
            # Slice D1: this member's own current drawing wins, for the "You won" card.
            wins: RewardDrawingWinner.current.where(consumer_account_id: current_consumer_account.id)
                                     .includes(:reward_item, :prize_pickups).order(drawn_at: :desc, id: :desc)
                                     .map { |winner| RewardShopPayload.member_win(winner) }
          }
        end

        # { pickup_store_id, pickup_date, pickup_window, request_key }. Another member's win id is a
        # 404, the same as one that doesn't exist.
        def book_prize
          result = RewardRedemptionCreator.book_prize(
            account: current_consumer_account,
            winner_id: StaffAbility.strict_id(params[:id].to_s),
            pickup_store_ref: params[:pickup_store_id],
            pickup_date: params[:pickup_date],
            pickup_window: params[:pickup_window],
            request_key: params[:request_key]
          )
          render json: {
            redemption: RewardShopPayload.consumer_redemption(result.redemption),
            points_balance: result.balance,
            replayed: result.replayed
          }, status: result.replayed ? :ok : :created
        end

        # { reward_item_id, size, pickup_store_id, pickup_date: "YYYY-MM-DD", pickup_window: "am|mid|pm",
        #   entries (raffles), receipt_email (optional, never stored), kind and expected_points (what the
        #   member confirmed: a mismatch is 409), request_key (a retry returns the original, 200) }
        # A JSON number for reward_item_id or pickup_store_id is an id; a string is a slug.
        def create
          receipt_to = receipt_recipient
          result = RewardRedemptionCreator.call(
            account: current_consumer_account,
            item_ref: params[:reward_item_id],
            size: params[:size],
            pickup_store_ref: params[:pickup_store_id],
            pickup_date: params[:pickup_date],
            pickup_window: params[:pickup_window],
            entries: params[:entries],
            expected_kind: params[:kind],
            expected_points: params[:expected_points],
            request_key: params[:request_key]
          )
          redemption = result.redemption
          # A replay never queues a second receipt, and its first outcome isn't known here (nothing
          # about the address is kept): null, not false, so the app doesn't report a failure.
          receipt_queued = result.replayed ? nil : false
          if receipt_to && redemption.pickup? && !result.replayed
            receipt_queued = queue_receipt(redemption, receipt_to)
          end

          render json: {
            redemption: RewardShopPayload.consumer_redemption(redemption),
            points_balance: result.balance,
            receipt_queued: receipt_queued,
            replayed: result.replayed,
            preview_mode: InquiryNotificationService.preview_sandbox_mode?
          }, status: result.replayed ? :ok : :created
        end

        # The store's bookable days and windows under StoreVisitRules: each window says whether it
        # can be booked and, if not, why (too_soon, ended, full). Never anyone's booking.
        def visit_days
          ref = params[:pickup_store_id]
          ref = ref.to_s.strip
          stores = PickupStore.bookable
          store = ref.match?(/\A\d+\z/) ? stores.find_by(id: ref.to_i) || stores.find_by(slug: ref) : stores.find_by(slug: ref.downcase)
          raise RewardRedemptionError.new(:invalid_pickup_store) if ref.empty? || store.nil?

          rules = StoreVisitRules.current
          schedule = StoreVisitSchedule.new(store, rules: rules)
          render json: { pickup_store_id: store.slug, today: schedule.today.iso8601,
                         rules: rules.as_json.except(:missed_policy).merge(hold_missed: rules.hold_missed?),
                         days: schedule.days }
        end

        def reschedule
          redemption = own_redemption!
          result = RewardVisitReschedule.call(redemption: redemption, pickup_date: params[:pickup_date],
                                              pickup_window: params[:pickup_window], by: "member",
                                              request_id: request.request_id)
          render json: { redemption: RewardShopPayload.consumer_redemption(result.redemption), changed: result.changed }
        end

        def cancel
          redemption = own_redemption!
          result = RewardRedemptionRefund.cancel!(redemption: redemption, source: "consumer", request_id: request.request_id,
                                                  before_window_start: true)
          render json: {
            redemption: RewardShopPayload.consumer_redemption(result.redemption),
            points_balance: result.balance,
            refunded_points: result.refund_entry&.delta_points || 0
          }
        end

        private

        # Only the signed-in member's own pickup: anyone else's code reads like one that doesn't exist.
        def own_redemption!
          redemption = current_consumer_account.reward_redemptions
                                               .find_by(confirmation_code: params[:confirmation_code].to_s.strip.upcase)
          raise RewardRedemptionError.new(:redemption_not_found) if redemption.nil?

          redemption
        end

        # The booking has committed by now; a receipt that can't be queued must not turn it into an
        # error (a retry would book and charge again). Logs the error class only, never the address.
        def queue_receipt(redemption, email)
          RewardReceiptDeliveryJob.perform_later(redemption.id, RewardReceiptDeliveryJob.seal(email))
          true
        rescue StandardError => e
          Rails.logger.warn("[RedemptionsController] Receipt not queued redemption=#{redemption.id}: #{e.class}")
          false
        end

        def no_store
          response.set_header("Cache-Control", "no-store")
        end

        # Only the address the member typed for this receipt: the field is optional, so leaving it
        # blank means no receipt (the account's email is never used on its own). Checked before
        # anything is written; never stored by this request.
        def receipt_recipient
          given = params[:receipt_email].to_s.strip
          return nil if given.empty?
          raise RewardRedemptionError.new(:invalid_email) unless given.length <= 254 && ConsumerAccount::EMAIL_FORMAT.match?(given)

          given
        end
      end
    end
  end
end
