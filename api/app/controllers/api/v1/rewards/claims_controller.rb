module Api
  module V1
    module Rewards
      class ClaimsController < BaseController
        before_action :authenticate_consumer!

        # POST /api/v1/rewards/claims { "code": "<token from /s/{code} or typed>" }
        # Add source "legacy" for an older printed code. Reuse returns 409.
        # Native codes return 200 for a first claim and for the same member's retry (replayed: true, no new points);
        # 409 another member already claimed it; 404 unknown code; 410 expired or void.
        # The code is a filtered parameter, never logged or echoed.
        def create
          response.set_header("Cache-Control", "no-store")
          # Share the IP budget across both formats. A member changing IPs also has
          # one budget, keyed only after consumer authentication.
          attempts = Rack::Attack.cache.count("reward_claims:member:#{current_consumer_account.id}",
                                              Rack::Attack::REWARDS_RATE_PERIOD.to_i)
          if attempts.to_i > Rack::Attack::REWARDS_THROTTLES.fetch("rewards/claims/ip").last
            response.set_header("Retry-After", Rack::Attack::REWARDS_RATE_PERIOD.to_i.to_s)
            raise RewardClaimError.new(:rate_limited)
          end

          result = RewardQrClaim.call(account: current_consumer_account, raw_code: params[:code],
                                      legacy: params[:source] == "legacy")
          render json: result.as_json, status: :ok
        end
      end
    end
  end
end
