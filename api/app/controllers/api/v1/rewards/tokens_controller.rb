module Api
  module V1
    module Rewards
      class TokensController < BaseController
        # POST /api/v1/rewards/token/refresh: rotates the refresh token.
        def refresh
          pair = ConsumerTokens.refresh!(params[:refresh_token])
          render json: { session: pair.as_json }, status: :ok
        end

        # DELETE /api/v1/rewards/session: signs this device out, by refresh token when one is sent,
        # otherwise by the Bearer access token's session. Neither present: 401.
        def destroy
          if params[:refresh_token].present?
            ConsumerTokens.revoke_by_refresh_token!(params[:refresh_token])
          else
            authenticate_consumer!
            ConsumerTokens.revoke_session!(current_consumer_session, reason: "signed_out")
          end
          head :no_content
        end
      end
    end
  end
end
