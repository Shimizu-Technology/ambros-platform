module Api
  module V1
    module Admin
      # Owner-only staff security switches (one row). Today that is "Require two-step sign-in",
      # off by default. Writes run through StaffAccessAdmin.as_owner (advisory lock, Owner
      # re-checked inside it) and are audited with the value before and after.
      class StaffSecuritySettingsController < BaseController
        before_action :require_owner!

        rescue_from StaffAccessAdmin::Forbidden do |e|
          render_auth_error(:forbidden, error: "forbidden", code: e.code, message: e.message)
        end

        def show
          render json: { staff_security_settings: StaffSecuritySetting.current.admin_payload }
        end

        # { require_staff_mfa: true | false }
        def update
          value = parse_require_staff_mfa
          return if performed?

          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            setting = StaffSecuritySetting.lock.first || StaffSecuritySetting.ensure_defaults!
            before = setting.require_staff_mfa
            setting.update!(require_staff_mfa: value, updated_by_staff_user: actor)
            AuditLog.record!(
              actor: actor,
              action: "staff_security.mfa_requirement_changed",
              target_type: "StaffSecuritySetting",
              target_id: setting.id,
              metadata: { require_staff_mfa_before: before, require_staff_mfa_after: value },
              request_id: request.request_id
            )
          end

          render json: { staff_security_settings: StaffSecuritySetting.current.admin_payload }
        end

        private

        def parse_require_staff_mfa
          raw = params[:require_staff_mfa]
          return raw if [ true, false ].include?(raw)

          render json: { error: "validation_failed", code: "require_staff_mfa_invalid",
                         message: "require_staff_mfa must be true or false." },
                 status: :unprocessable_content
          nil
        end
      end
    end
  end
end
