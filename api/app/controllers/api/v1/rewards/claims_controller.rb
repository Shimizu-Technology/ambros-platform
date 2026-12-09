module Api
  module V1
    module Rewards
      class ClaimsController < BaseController
        before_action :authenticate_consumer!

        # POST /api/v1/rewards/claims { "code": "<token from /s/{code} or typed>" }
        # 200 for a first claim and for the same member's retry (replayed: true, no new points);
        # 409 another member already claimed it; 404 unknown code; 410 expired or void.
        # The code is a filtered parameter, never logged or echoed.
        def create
          result = RewardQrClaim.call(account: current_consumer_account, raw_code: params[:code])
          response.set_header("Cache-Control", "no-store")
          render json: result.as_json, status: :ok
        end
      end
    end
  end
end
