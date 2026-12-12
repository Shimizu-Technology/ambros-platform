module Api
  module V1
    module Rewards
      class OtpChallengesController < BaseController
        # POST /api/v1/rewards/otp: sign-in code for an existing member, by phone or email.
        def create
          permitted = params.permit(:phone, :email, :turnstile_token)
          issued = ConsumerOtpRequest.call(params: permitted, remote_ip: request.remote_ip)
          render json: otp_sent_payload(issued, email: permitted[:phone].blank? && permitted[:email].present?),
                 status: :accepted
        end
      end
    end
  end
end
