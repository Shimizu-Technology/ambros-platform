module Api
  module V1
    module Rewards
      class MeController < BaseController
        before_action :authenticate_consumer!

        # GET /api/v1/rewards/me
        def show
          render json: {
            consumer: serialize_consumer(current_consumer_account),
            age_verified: current_consumer_account.age_verified?,
            points_balance: RewardLedgerEntry.balance_for(current_consumer_account.id)
          }
        end

        # PATCH /api/v1/rewards/me: the member's own email and marketing choices (slice N2; see
        # ConsumerPreferences). Answers like GET.
        def update
          ConsumerPreferences.update!(account: current_consumer_account, params: preference_params)
          current_consumer_account.reload
          show
        end

        # DELETE /api/v1/rewards/me: closes the account and anonymizes its PII.
        def destroy
          account = current_consumer_account
          ConsumerAccountClosure.call(account: account, request_id: request.request_id)
          render json: { status: "closed", public_reference: account.public_reference }, status: :ok
        end

        private

        def preference_params
          source = params[:me].is_a?(ActionController::Parameters) ? params[:me] : params
          source.permit(:email, :email_marketing_opt_in, :email_consent_text_version,
                        :sms_marketing_opt_in, :sms_consent_text_version).to_h.symbolize_keys
        end
      end
    end
  end
end
