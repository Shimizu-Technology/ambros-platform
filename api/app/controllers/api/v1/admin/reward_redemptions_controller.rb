module Api
  module V1
    module Admin
      # Rewards redemption oversight (p2.06, `current.redemptions`): the list needs `view`, a staff
      # cancel needs `manage`. Everyone else gets 403. Rows carry a masked member reference only,
      # never a phone, email or date of birth. Store-scoped pickup fulfillment is p2.07.
      class RewardRedemptionsController < BaseController
        STATUSES = RewardRedemption::STATUSES
        LIMIT = 200

        before_action :require_redemptions_access!

        rescue_from RewardRedemptionError do |error|
          render json: error.as_json, status: error.status
        end

        def index
          scope = RewardRedemption.includes(:reward_item, :pickup_store, :consumer_account)
                                  .order(created_at: :desc, id: :desc)
          status = params[:status].to_s
          scope = scope.where(status: status) if STATUSES.include?(status)
          code = params[:q].to_s.strip.upcase
          scope = scope.where(confirmation_code: code) if code.present?

          render json: {
            reward_redemptions: scope.limit(LIMIT).map { |redemption| RewardShopPayload.staff_redemption(redemption) },
            statuses: STATUSES,
            can_manage: current_ability.can?("current.redemptions", :manage)
          }
        end

        # POST /api/v1/admin/reward_redemptions/:id/cancel: a pending pickup only (409 otherwise).
        # Refunds the points once and puts the item back in stock.
        def cancel
          redemption = RewardRedemption.find_by(id: params[:id])
          raise RewardRedemptionError.new(:redemption_not_found) if redemption.nil?

          result = RewardRedemptionRefund.cancel!(redemption: redemption, source: "staff",
                                                  staff_user: current_staff_user, request_id: request.request_id)
          render json: { reward_redemption: RewardShopPayload.staff_redemption(result.redemption) }
        end

        private

        def require_redemptions_access!
          return if current_ability.can?("current.redemptions", required_level)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to Rewards redemptions.")
        end
      end
    end
  end
end
