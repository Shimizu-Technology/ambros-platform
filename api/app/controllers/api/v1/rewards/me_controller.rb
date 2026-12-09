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

        # DELETE /api/v1/rewards/me: closes the account and anonymizes its PII.
        def destroy
          account = current_consumer_account
          ConsumerAccountClosure.call(account: account, request_id: request.request_id)
          render json: { status: "closed", public_reference: account.public_reference }, status: :ok
        end
      end
    end
  end
end
