module Api
  module V1
    module Admin
      class LegacyRewardBatchesController < BaseController
        before_action :require_owner!

        def void
          response.cache_control.replace(no_store: true)
          LegacyRewardBatch.transaction do
            batch = LegacyRewardBatch.lock.find_by!(reference: params[:reference])
            unless batch.voided_at
              batch.update!(voided_at: Time.current)
              AuditLog.record!(actor: current_staff_user, action: "legacy_rewards.void",
                               target_type: "LegacyRewardBatch", target_id: batch.id,
                               metadata: { reference: batch.reference }, request_id: request.request_id)
            end
          end
          head :no_content
        end
      end
    end
  end
end
