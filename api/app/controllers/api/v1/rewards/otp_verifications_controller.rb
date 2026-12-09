module Api
  module V1
    module Rewards
      class OtpVerificationsController < BaseController
        # POST /api/v1/rewards/otp/verify
        def create
          verified = ConsumerOtpVerification.call(params: params.permit(:phone, :code))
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
