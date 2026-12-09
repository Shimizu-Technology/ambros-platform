module Api
  module V1
    module Admin
      # Staff and assignments: Owner-only, fixed in code (spec §3a). Every change runs through
      # StaffAccessAdmin.as_owner: advisory lock, actor reloaded and re-checked inside the lock,
      # self-changes refused (403) before the last-active-Owner invariant (422).
      class StaffUsersController < BaseController
        before_action :require_owner!
        before_action :set_staff_user, only: %i[update resend_invite deactivate reactivate]

        rescue_from StaffAccessAdmin::Forbidden do |e|
          render_auth_error(:forbidden, error: "forbidden", code: e.code, message: e.message)
        end
        rescue_from StaffAccessAdmin::Invalid do |e|
          render json: { error: "validation_failed", code: e.code, message: e.message }, status: :unprocessable_content
        end

        def index
          staff_users = StaffUser.with_access
                                 .order(Arel.sql("deactivated_at IS NOT NULL ASC"), created_at: :desc)

          render json: {
            staff_users: staff_users.map { |user| serialize_staff_user(user, include_access: true) },
            roles: StaffRole.ordered.includes(:staff_role_permissions).map { |role| serialize_role_option(role) },
            catalog: StaffPermissionCatalog.as_json_catalog,
            active_owner_count: StaffUser.active_owners.count,
            branches: Branch.active.order(:name).map { |b| { id: b.id, slug: b.slug, name: b.name, territory_code: b.territory_code, timezone: b.timezone } },
            pickup_stores: PickupStore.active.order(:name).map { |s| { id: s.id, slug: s.slug, name: s.name, village: s.village } }
          }
        end

        def create
          staff_user = nil
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            inputs = required_assignment_inputs
            staff_user = StaffUser.create!(
              email: staff_create_params[:email],
              full_name: staff_create_params[:full_name],
              invited_by: actor
            )
            StaffAccessAdmin.replace_assignments!(staff_user, inputs)
            invitation = ClerkInvitationClient.deliver!(staff_user)
            staff_user.record_invitation!(invited_by: actor, clerk_invitation_id: invitation.invitation_id)

            AuditLog.record!(
              actor: actor,
              action: "staff.invited",
              target_type: "StaffUser",
              target_id: staff_user.id,
              metadata: {
                assignments: StaffAccessAdmin.assignments_snapshot(staff_user),
                clerk_invitation_dispatched: invitation.dispatched
              },
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(reloaded(staff_user), include_access: true) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: { error: "validation_failed", code: "duplicate_record", message: "A staff user with that email or duplicate role assignment already exists." },
                 status: :unprocessable_content
        rescue ClerkInvitationClient::DeliveryError => e
          render json: { error: "upstream_error", code: "clerk_invitation_failed", message: e.message },
                 status: :bad_gateway
        end

        def update
          changing_assignments = params.key?(:role_assignments)

          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            target = StaffUser.with_access.lock.find(@staff_user.id)
            StaffAccessAdmin.refuse_self!(actor, target, "change the roles on") if changing_assignments
            inputs = changing_assignments ? StaffAccessAdmin.parse_assignments(params[:role_assignments]) : nil

            assignments_before = StaffAccessAdmin.assignments_snapshot(target)
            permissions_before = StaffAccessAdmin.permissions_snapshot(target)

            target.update!(staff_update_params) if staff_update_params.present?
            StaffAccessAdmin.replace_assignments!(target, inputs) if inputs

            metadata = { updated_fields: updated_field_names(changing_assignments) }
            if changing_assignments
              metadata.merge!(
                assignments_before: assignments_before,
                assignments_after: StaffAccessAdmin.assignments_snapshot(target),
                permissions_before: permissions_before,
                permissions_after: StaffAccessAdmin.permissions_snapshot(target)
              )
            end

            AuditLog.record!(
              actor: actor,
              action: "staff.updated",
              target_type: "StaffUser",
              target_id: target.id,
              metadata: metadata,
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(reloaded(@staff_user), include_access: true) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: { error: "validation_failed", code: "duplicate_record", message: "Duplicate role assignment is not permitted." },
                 status: :unprocessable_content
        end

        def resend_invite
          if @staff_user.deactivated?
            render json: {
              error: "validation_failed",
              code: "staff_deactivated",
              message: "Cannot resend an invite to a deactivated staff account."
            }, status: :unprocessable_content
            return
          end

          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            invitation = ClerkInvitationClient.deliver!(@staff_user)
            @staff_user.record_invitation!(invited_by: actor, clerk_invitation_id: invitation.invitation_id)
            AuditLog.record!(
              actor: actor,
              action: "staff.invite_resent",
              target_type: "StaffUser",
              target_id: @staff_user.id,
              metadata: {
                invited_at: @staff_user.invited_at.iso8601,
                clerk_invitation_dispatched: invitation.dispatched
              },
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(reloaded(@staff_user), include_access: true) }
        rescue ClerkInvitationClient::DeliveryError => e
          render json: { error: "upstream_error", code: "clerk_invitation_failed", message: e.message },
                 status: :bad_gateway
        end

        def deactivate
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            target = StaffUser.with_access.lock.find(@staff_user.id)
            StaffAccessAdmin.refuse_self!(actor, target, "deactivate")
            next if target.deactivated?

            target.deactivate!
            AuditLog.record!(
              actor: actor,
              action: "staff.deactivated",
              target_type: "StaffUser",
              target_id: target.id,
              metadata: { assignments: StaffAccessAdmin.assignments_snapshot(target) },
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(reloaded(@staff_user), include_access: true) }
        end

        # The admin shows the assignments that will come back before the Owner confirms; the
        # audit row records exactly which ones were restored.
        def reactivate
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            target = StaffUser.with_access.lock.find(@staff_user.id)
            next unless target.deactivated?

            target.update!(deactivated_at: nil)
            AuditLog.record!(
              actor: actor,
              action: "staff.reactivated",
              target_type: "StaffUser",
              target_id: target.id,
              metadata: { assignments_restored: StaffAccessAdmin.assignments_snapshot(target) },
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(reloaded(@staff_user), include_access: true) }
        end

        private

        def set_staff_user
          @staff_user = StaffUser.with_access.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "staff_not_found", message: "Staff user not found." }, status: :not_found
        end

        def reloaded(staff_user)
          StaffUser.with_access.find(staff_user.id)
        end

        def staff_create_params
          params.permit(:email, :full_name)
        end

        def staff_update_params
          params.permit(:full_name)
        end

        def required_assignment_inputs
          raw = params[:role_assignments]
          if !raw.is_a?(Array) || raw.empty?
            raise StaffAccessAdmin::Invalid.new("role_assignments_required", "At least one role assignment is required.")
          end

          StaffAccessAdmin.parse_assignments(raw)
        end

        def updated_field_names(changing_assignments)
          fields = []
          fields << "full_name" if staff_update_params.key?(:full_name)
          fields << "role_assignments" if changing_assignments
          fields
        end

        def serialize_role_option(role)
          {
            id: role.id,
            slug: role.slug,
            name: role.name,
            description: role.description,
            built_in: role.built_in,
            is_owner: role.owner?,
            permissions: role.permission_levels
          }
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end
