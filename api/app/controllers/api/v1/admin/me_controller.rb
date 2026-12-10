module Api
  module V1
    module Admin
      # The admin app drives its navigation and screens from `permissions` (view and manage
      # scopes, separately per key) and `permitted_sections`; it never reads role names.
      class MeController < BaseController
        def show
          payload = {
            staff_user: serialize_staff_user(current_staff_user),
            mfa_required: current_ability.mfa_required?,
            mfa_verified: staff_mfa_verified?,
            is_owner: current_ability.owner?,
            permitted_sections: current_ability.permitted_sections,
            permissions: serialize_permissions(current_ability),
            # The admin shows a small "Test site" label when this is "preview".
            platform_mode: PlatformMode.current
          }
          # Warning only (spec §3a): a one-Owner POC still works.
          payload[:active_owner_count] = StaffUser.active_owners.count if current_ability.owner?
          render json: payload
        end
      end
    end
  end
end
