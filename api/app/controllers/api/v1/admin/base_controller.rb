module Api
  module V1
    module Admin
      class BaseController < ApplicationController
        before_action :authenticate_staff_user!
        before_action :enforce_staff_mfa!

        private

        attr_reader :current_staff_user, :verified_staff_token

        def current_ability
          @current_ability ||= StaffAbility.new(current_staff_user)
        end

        def authenticate_staff_user!
          token = extract_bearer_token
          if token.blank?
            render_auth_error(:unauthorized, error: "unauthorized", code: "missing_staff_token",
                                             message: "Authentication is required to access Ambros Staff Admin.")
            return
          end

          @verified_staff_token = ClerkStaffJwtVerifier.verify(token)
          @current_staff_user = resolve_staff_user(@verified_staff_token)

          if @current_staff_user.nil?
            render_auth_error(:forbidden, error: "access_denied", code: "staff_not_invited",
                                          message: "Your account is not authorized for Ambros Staff Admin.")
            return
          end

          if @current_staff_user.deactivated?
            render_auth_error(:forbidden, error: "access_denied", code: "staff_deactivated",
                                          message: "Your staff account has been deactivated.")
          end
        rescue ClerkStaffJwtVerifier::VerificationError => e
          render_auth_error(:unauthorized, error: "unauthorized", code: "invalid_staff_token", message: e.message)
        end

        def enforce_staff_mfa!
          return unless current_staff_user&.mfa_required?
          return if staff_mfa_verified?

          render_auth_error(:forbidden, error: "mfa_required", code: "staff_mfa_required",
                                        message: "Multi-factor authentication is required for your staff role.")
        end

        def staff_mfa_verified?
          verified_staff_token&.mfa_verified? == true
        end

        def require_super_admin!
          return if current_ability.super_admin?

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_role",
                                        message: "Super Admin access is required for this action.")
        end

        def extract_bearer_token
          header = request.headers["Authorization"].to_s
          scheme, token = header.split(" ", 2)
          return nil unless scheme&.casecmp?("Bearer") && token.present?

          token.strip
        end

        def resolve_staff_user(verified_token)
          staff = StaffUser.includes(staff_role_assignments: %i[branch pickup_store])
                           .find_by(clerk_user_id: verified_token.subject)
          if staff
            if staff.active? && verified_token.mfa_verified? && staff.mfa_verified_at.nil?
              staff.update!(mfa_verified_at: Time.current)
            end
            return staff
          end

          return nil unless verified_token.email.present? && verified_token.email_verified

          invited = StaffUser.includes(staff_role_assignments: %i[branch pickup_store])
                             .where(clerk_user_id: nil)
                             .find_by(email: verified_token.email)
          return nil unless invited
          return invited if invited.deactivated?

          invited.update!(
            clerk_user_id: verified_token.subject,
            mfa_verified_at: verified_token.mfa_verified? ? Time.current : invited.mfa_verified_at
          )
          invited
        end

        def render_auth_error(status, error:, code:, message:)
          render json: { error: error, code: code, message: message }, status: status
        end

        def serialize_staff_user(staff_user)
          {
            id: staff_user.id,
            clerk_user_id: staff_user.clerk_user_id,
            email: staff_user.email,
            full_name: staff_user.full_name,
            active: staff_user.active?,
            status: staff_user.deactivated? ? "deactivated" : (staff_user.clerk_user_id.present? ? "active" : "invited"),
            clerk_invitation_id: staff_user.clerk_invitation_id,
            invited_at: staff_user.invited_at&.iso8601,
            mfa_required: staff_user.mfa_required?,
            mfa_verified_at: staff_user.mfa_verified_at&.iso8601,
            deactivated_at: staff_user.deactivated_at&.iso8601,
            roles: staff_user.staff_role_assignments.map { |assignment| serialize_role_assignment(assignment) },
            created_at: staff_user.created_at.iso8601,
            updated_at: staff_user.updated_at.iso8601
          }
        end

        def serialize_role_assignment(assignment)
          {
            id: assignment.id,
            role: assignment.role,
            branch_id: assignment.branch_id,
            branch_slug: assignment.branch&.slug,
            branch_name: assignment.branch&.name,
            pickup_store_id: assignment.pickup_store_id,
            pickup_store_slug: assignment.pickup_store&.slug,
            pickup_store_name: assignment.pickup_store&.name
          }
        end
      end
    end
  end
end
