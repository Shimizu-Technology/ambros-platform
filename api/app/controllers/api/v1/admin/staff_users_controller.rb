module Api
  module V1
    module Admin
      class StaffUsersController < BaseController
        class LastSuperAdminError < StandardError; end

        SUPER_ADMIN_GUARD_LOCK_KEY = 7_102_001

        before_action :require_super_admin!
        before_action :set_staff_user, only: %i[update resend_invite deactivate]

        def index
          staff_users = StaffUser.includes(staff_role_assignments: %i[branch pickup_store])
                                 .order(Arel.sql("deactivated_at IS NOT NULL ASC"), created_at: :desc)

          render json: {
            staff_users: staff_users.map { |user| serialize_staff_user(user) },
            branches: Branch.active.order(:name).map { |b| { id: b.id, slug: b.slug, name: b.name, territory_code: b.territory_code, timezone: b.timezone } },
            pickup_stores: PickupStore.active.order(:name).map { |s| { id: s.id, slug: s.slug, name: s.name, village: s.village } }
          }
        end

        def create
          assignments_attrs = extract_role_assignments_param(required: true)
          return if performed?

          staff_user = nil
          ActiveRecord::Base.transaction do
            staff_user = StaffUser.create!(
              email: staff_create_params[:email],
              full_name: staff_create_params[:full_name],
              invited_by: current_staff_user
            )
            replace_role_assignments!(staff_user, assignments_attrs)
            invitation = ClerkInvitationClient.deliver!(staff_user)
            staff_user.record_invitation!(
              invited_by: current_staff_user,
              clerk_invitation_id: invitation.invitation_id
            )

            AuditLog.record!(
              actor: current_staff_user,
              action: "staff.invited",
              target_type: "StaffUser",
              target_id: staff_user.id,
              metadata: assignment_audit_metadata(staff_user).merge(
                clerk_invitation_dispatched: invitation.dispatched
              ),
              request_id: request.request_id
            )
          end

          staff_user.reload
          render json: { staff_user: serialize_staff_user(staff_user) }, status: :created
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
          assignments_attrs = params.key?(:role_assignments) ? extract_role_assignments_param(required: true) : nil
          return if performed?

          ActiveRecord::Base.transaction do
            acquire_super_admin_guard_lock!
            @staff_user.reload

            if removing_last_super_admin?(@staff_user, assignments_attrs)
              raise LastSuperAdminError, "Cannot remove super_admin from the last active Super Admin."
            end

            @staff_user.update!(staff_update_params) if staff_update_params.present?
            replace_role_assignments!(@staff_user, assignments_attrs) if assignments_attrs

            AuditLog.record!(
              actor: current_staff_user,
              action: "staff.updated",
              target_type: "StaffUser",
              target_id: @staff_user.id,
              metadata: assignment_audit_metadata(@staff_user).merge(updated_fields: updated_field_names(assignments_attrs)),
              request_id: request.request_id
            )
          end

          @staff_user.reload
          render json: { staff_user: serialize_staff_user(@staff_user) }
        rescue LastSuperAdminError => e
          render json: { error: "validation_failed", code: "last_super_admin", message: e.message },
                 status: :unprocessable_content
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

          ActiveRecord::Base.transaction do
            invitation = ClerkInvitationClient.deliver!(@staff_user)
            @staff_user.record_invitation!(
              invited_by: current_staff_user,
              clerk_invitation_id: invitation.invitation_id
            )
            AuditLog.record!(
              actor: current_staff_user,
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

          render json: { staff_user: serialize_staff_user(@staff_user) }
        rescue ClerkInvitationClient::DeliveryError => e
          render json: { error: "upstream_error", code: "clerk_invitation_failed", message: e.message },
                 status: :bad_gateway
        end

        def deactivate
          if @staff_user.id == current_staff_user.id
            render json: {
              error: "validation_failed",
              code: "cannot_deactivate_self",
              message: "You cannot deactivate your own active staff account."
            }, status: :unprocessable_content
            return
          end

          ActiveRecord::Base.transaction do
            acquire_super_admin_guard_lock!
            @staff_user.reload
            break if @staff_user.deactivated?

            if removing_last_super_admin?(@staff_user, [])
              raise LastSuperAdminError, "Cannot deactivate the last active Super Admin."
            end

            @staff_user.deactivate!
            AuditLog.record!(
              actor: current_staff_user,
              action: "staff.deactivated",
              target_type: "StaffUser",
              target_id: @staff_user.id,
              metadata: assignment_audit_metadata(@staff_user),
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(@staff_user) }
        rescue LastSuperAdminError => e
          render json: { error: "validation_failed", code: "last_super_admin", message: e.message },
                 status: :unprocessable_content
        end

        private

        def set_staff_user
          @staff_user = StaffUser.includes(staff_role_assignments: %i[branch pickup_store]).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "staff_not_found", message: "Staff user not found." }, status: :not_found
        end

        def staff_create_params
          params.permit(:email, :full_name)
        end

        def staff_update_params
          params.permit(:full_name)
        end

        def extract_role_assignments_param(required:)
          raw = params[:role_assignments]
          if required && (!raw.is_a?(Array) || raw.empty?)
            render json: {
              error: "validation_failed",
              code: "role_assignments_required",
              message: "At least one role assignment is required."
            }, status: :unprocessable_content
            return nil
          end

          raw.map do |entry|
            permitted = entry.respond_to?(:permit) ? entry.permit(:role, :branch_id, :pickup_store_id).to_h : entry.to_h
            {
              role: permitted["role"].to_s.strip,
              branch_id: permitted["branch_id"].presence&.to_i,
              pickup_store_id: permitted["pickup_store_id"].presence&.to_i
            }
          end
        end

        def replace_role_assignments!(staff_user, assignments_attrs)
          staff_user.staff_role_assignments.destroy_all
          assignments_attrs.each do |attrs|
            staff_user.staff_role_assignments.create!(attrs)
          end
          staff_user.staff_role_assignments.reload
        end

        def acquire_super_admin_guard_lock!
          ActiveRecord::Base.connection.execute(
            "SELECT pg_advisory_xact_lock(#{SUPER_ADMIN_GUARD_LOCK_KEY})"
          )
        end

        def removing_last_super_admin?(target_user, assignments_attrs)
          return false if assignments_attrs.nil?
          return false unless target_user.active? && target_user.has_role?("super_admin")
          return false if assignments_attrs.any? { |a| a[:role] == "super_admin" }

          active_super_admin_count = StaffUser.active
                                              .joins(:staff_role_assignments)
                                              .where(staff_role_assignments: { role: "super_admin" })
                                              .distinct
                                              .count
          active_super_admin_count <= 1
        end

        def assignment_audit_metadata(staff_user)
          assignments = staff_user.staff_role_assignments.reload
          {
            roles: assignments.map(&:role).uniq.sort,
            roles_count: assignments.size,
            branch_ids: assignments.filter_map(&:branch_id).uniq.sort,
            pickup_store_ids: assignments.filter_map(&:pickup_store_id).uniq.sort
          }
        end

        def updated_field_names(assignments_attrs)
          fields = []
          fields << "full_name" if staff_update_params.key?(:full_name)
          fields << "role_assignments" if assignments_attrs.present?
          fields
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
