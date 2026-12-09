module Api
  module V1
    module Rewards
      class OtpChallengesController < BaseController
        # POST /api/v1/rewards/otp: sign-in code for an existing member.
        def create
          issued = ConsumerOtpRequest.call(params: params.permit(:phone, :turnstile_token), remote_ip: request.remote_ip)
          render json: otp_sent_payload(issued), status: :accepted
        end
      end
    end
  end
end
