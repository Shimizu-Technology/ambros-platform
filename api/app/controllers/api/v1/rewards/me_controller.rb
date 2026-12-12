module Api
  module V1
    module Rewards
      class MeController < BaseController
        before_action :authenticate_consumer!

        # GET /api/v1/rewards/me
        def show
          render json: me_payload
        end

        # PATCH /api/v1/rewards/me: the member's own email and marketing choices (slice N2; see
        # ConsumerPreferences). Answers like GET, plus email_confirmation_queued (slice N3): whether a
        # "Confirm your email" link was just queued.
        def update
          outcome = ConsumerPreferences.apply!(account: current_consumer_account, params: preference_params)
          current_consumer_account.reload
          render json: me_payload.merge(email_confirmation_queued: outcome.confirmation_queued)
        end

        # POST /api/v1/rewards/me/email_confirmation: "Send the link again" (slice N3). 202 when
        # queued; 429 with retry_after_seconds when one went out too recently.
        def email_confirmation
          case EmailConfirmation.request!(current_consumer_account)
          when :queued
            render json: { status: "sent" }, status: :accepted
          when :already_confirmed
            render json: { status: "already_confirmed" }
          when :no_email
            raise ConsumerAuthError.new(:email_required)
          when :queue_failed
            render json: {
              error: "service_unavailable", code: "confirmation_not_sent",
              message: "We couldn’t send the link just now. Try again in a minute."
            }, status: :service_unavailable
          else
            render json: {
              error: "rate_limited", code: "confirmation_rate_limited",
              message: "We just sent a link. Check your email, or try again in a few minutes.",
              retry_after_seconds: EmailConfirmation.retry_after(current_consumer_account)
            }, status: :too_many_requests
          end
        end

        # DELETE /api/v1/rewards/me: closes the account and anonymizes its PII. Every session is
        # revoked, and this browser's refresh cookie is cleared.
        def destroy
          account = current_consumer_account
          ConsumerAccountClosure.call(account: account, request_id: request.request_id)
          clear_refresh_cookie
          render json: { status: "closed", public_reference: account.public_reference }, status: :ok
        end

        private

        def me_payload
          {
            consumer: serialize_consumer(current_consumer_account),
            age_verified: current_consumer_account.age_verified?,
            points_balance: RewardLedgerEntry.balance_for(current_consumer_account.id)
          }
        end

        def preference_params
          source = params[:me].is_a?(ActionController::Parameters) ? params[:me] : params
          source.permit(:email, :email_marketing_opt_in, :email_consent_text_version,
                        :sms_marketing_opt_in, :sms_consent_text_version).to_h.symbolize_keys
        end
      end
    end
  end
end
