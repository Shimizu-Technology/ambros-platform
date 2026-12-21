module Api
  module V1
    module Rewards
      # Lane 2 base controller. Shares nothing with Admin::BaseController: consumer access tokens are
      # verified only by ConsumerTokens, and staff Clerk tokens are never accepted here.
      class BaseController < ApplicationController
        include RewardsAvailability
        include RewardsRefreshCookie

        wrap_parameters false

        rescue_from ConsumerAuthError do |error|
          render json: error.as_json, status: error.status
        end

        rescue_from RewardClaimError do |error|
          render json: error.as_json, status: error.status
        end

        private

        attr_reader :current_consumer_account, :current_consumer_session

        def authenticate_consumer!
          token = extract_bearer_token
          raise ConsumerAuthError.new(:missing_consumer_token) if token.blank?

          authenticated = ConsumerTokens.authenticate!(token)
          @current_consumer_account = authenticated.consumer_account
          @current_consumer_session = authenticated.consumer_session
        end

        def extract_bearer_token
          scheme, token = request.headers["Authorization"].to_s.split(" ", 2)
          return nil unless scheme&.casecmp?("Bearer") && token.present?

          token.strip
        end

        # The same answer whether or not the phone or address has an account.
        def otp_sent_payload(issued, email: false)
          payload = {
            status: "otp_sent",
            message: email ? "If this email can get a code, we sent one. It expires in 10 minutes." :
                             "If this number can receive a code, we sent one. It expires in 10 minutes.",
            preview_mode: ConsumerOtpDelivery.sandbox?,
            expires_in_seconds: ConsumerOtpChallenge::TTL.to_i
          }
          # Preview banner helper: present only in sandbox mode outside production, never in production.
          payload[:sandbox_otp] = issued.inline_code if issued&.inline_code
          payload
        end

        def serialize_consumer(account)
          {
            public_reference: account.public_reference,
            status: account.status,
            phone_masked: account.masked_phone,
            email: account.email,
            age_verified: account.age_verified?,
            age_verified_at: account.age_verified_at&.iso8601,
            email_verified: account.email_verified_at.present?,
            sms_marketing_opt_in: account.sms_marketing_opt_in,
            sms_consent_at: account.sms_consent_at&.iso8601,
            email_marketing_opt_in: account.email_marketing_opt_in,
            email_consent_at: account.email_consent_at&.iso8601,
            # When staff last unpaused this account (slice M5): the app says so once.
            # Microseconds, so two reopenings in one second still differ on the device.
            reopened_at: account.reopened_at&.iso8601(6),
            # The newest prize drawing this member currently holds a win in (slice D1): the app
            # says "You won" once. Their own wins only.
            won_at: RewardDrawingWinner.current.where(consumer_account_id: account.id).maximum(:drawn_at)&.iso8601(6),
            # The newest "Notify me" this member was told about (slice N3): { at, text }, said once.
            notify_notice: NotifyMeSender.notice_for(account),
            created_at: account.created_at.iso8601
          }
        end
      end
    end
  end
end
