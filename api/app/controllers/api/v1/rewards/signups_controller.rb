module Api
  module V1
    module Rewards
      class SignupsController < BaseController
        # POST /api/v1/rewards/signup
        # Every Rewards signup goes through ConsumerSignup, whose first step is the 21+ check.
        def create
          permitted = signup_params
          outcome = ConsumerSignup.call(params: permitted, remote_ip: request.remote_ip)
          render json: otp_sent_payload(outcome.issued, email: permitted[:phone].blank?), status: :accepted
        end

        private

        def signup_params
          source = params[:signup].is_a?(ActionController::Parameters) ? params[:signup] : params
          source.permit(:birth_date, :phone, :email, :exclusion_attested, :guam_residency_attested,
                        :sms_marketing_opt_in, :sms_consent_text_version, :email_marketing_opt_in,
                        :email_consent_text_version, :turnstile_token)
        end
      end
    end
  end
end
