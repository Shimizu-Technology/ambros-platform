module Api
  module V1
    module Rewards
      class OtpVerificationsController < BaseController
        # POST /api/v1/rewards/otp/verify: phone or email, and the code. From the Current app's
        # Origin, the refresh token is set as the httpOnly cookie; it is never in the body.
        def create
          verified = ConsumerOtpVerification.call(params: params.permit(:phone, :email, :code))
          write_refresh_cookie(verified.tokens) if app_origin_request?
          render json: {
            session: verified.tokens.as_json,
            consumer: serialize_consumer(verified.consumer_account),
            age_verified: verified.consumer_account.age_verified?
          }, status: :ok
        end
      end
    end
  end
end
