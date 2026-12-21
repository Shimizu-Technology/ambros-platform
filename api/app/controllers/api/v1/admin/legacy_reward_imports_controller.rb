module Api
  module V1
    module Admin
      class LegacyRewardImportsController < BaseController
        before_action :require_owner!

        def create
          response.cache_control.replace(no_store: true)
          body = request.request_parameters
          render json: LegacyRewardImport.new.call(csv: body["csv"], actor: current_staff_user,
                                                    dry_run: body["dry_run"] != false, request_id: request.request_id)
        rescue LegacyRewardImport::Invalid
          render json: { error: "invalid_import", message: "Check the CSV format and existing batch terms." },
                 status: :unprocessable_content
        end
      end
    end
  end
end
