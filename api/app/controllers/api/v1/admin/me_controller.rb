module Api
  module V1
    module Admin
      class MeController < BaseController
        def show
          render json: {
            staff_user: serialize_staff_user(current_staff_user),
            mfa_required: current_staff_user.mfa_required?,
            mfa_verified: staff_mfa_verified?,
            permitted_sections: current_ability.permitted_sections
          }
        end
      end
    end
  end
end
