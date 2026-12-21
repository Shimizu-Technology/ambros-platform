module Api
  module V1
    module Admin
      # Every admin request authenticates the staff lane, then enforces two-step sign-in. Every
      # authorization decision goes through StaffAbility (spec §3a): reads check `view`, writes
      # check `manage`, and nothing checks a role name.
      class BaseController < ApplicationController
        # What staff read for any token that doesn't verify (slice SI1). The verifier's own reason
        # goes to the log, never to the screen.
        SIGN_IN_ENDED_MESSAGE = "Your sign-in has ended. Sign in again.".freeze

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
        rescue ClerkStaffJwtVerifier::JwksUnavailableError
          # Clerk can't be reached: nobody's sign-in can be checked, and it's nobody's fault.
          render_auth_error(:service_unavailable, error: "unavailable", code: "staff_auth_unavailable",
                                                  message: "We can't check sign-ins right now. Try again in a minute.")
        rescue ClerkStaffJwtVerifier::TokenExpiredError, ClerkStaffJwtVerifier::ConfigurationError => e
          # An expired token is a real one that ran out; a configuration problem is ours. Neither
          # counts as a failed sign-in.
          Rails.logger.info("[admin auth] invalid_staff_token: #{e.message.inspect}")
          render_auth_error(:unauthorized, error: "unauthorized", code: "invalid_staff_token", message: SIGN_IN_ENDED_MESSAGE)
        rescue ClerkStaffJwtVerifier::VerificationError => e
          render_failed_sign_in(e.message)
        end

        # A token that doesn't verify, counted per IP (slice M-Q1). Past the limit, only requests that
        # also fail are answered 429: a valid token from the same office IP always goes through.
        def render_failed_sign_in(message)
          if Rack::Attack.admin_auth_failure!(request.remote_ip) > Rack::Attack::ADMIN_AUTH_FAILURE_LIMIT
            retry_after = Rack::Attack::ADMIN_AUTH_FAILURE_PERIOD.to_i
            response.set_header("Retry-After", retry_after.to_s)
            render json: { error: "rate_limited", code: "rate_limited",
                           message: "Too many sign-in attempts from this connection. Please wait a few minutes and try again.",
                           retry_after_seconds: retry_after },
                   status: :too_many_requests
            return
          end
          Rails.logger.info("[admin auth] invalid_staff_token: #{message.inspect}")
          render_auth_error(:unauthorized, error: "unauthorized", code: "invalid_staff_token", message: SIGN_IN_ENDED_MESSAGE)
        end

        # Spec §3a: two-step sign-in for the whole session, on every admin request, while an Owner
        # has "Require two-step sign-in" on and the person's effective access (after scope)
        # includes Owner or any sensitive permission at view or manage (StaffAbility#mfa_required?). Computed from the rows loaded for this request and checked against this
        # request's token only, so a role edited mid-session applies on the next request.
        def enforce_staff_mfa!
          return unless current_staff_user && current_ability.mfa_required?
          return if staff_mfa_verified?

          render_auth_error(:forbidden, error: "mfa_required", code: "staff_mfa_required",
                                        message: "Two-step sign-in is required for your staff access.")
        end

        # The Owner switch, read once per request through current_ability and passed to every other
        # ability this request builds (staff list rows, Preview as role).
        def staff_mfa_enforced?
          current_ability.mfa_enforced?
        end

        def staff_mfa_verified?
          verified_staff_token&.mfa_verified? == true
        end

        # Owner-only actions are fixed in code (spec §3a); no permission can grant them.
        def require_owner!
          return if current_ability.owner?

          render_auth_error(:forbidden, error: "forbidden", code: "owner_required",
                                        message: "Only an Owner can do this.")
        end

        # Section gate: some single assignment grants the key at this level for at least one
        # target. Record-level checks still run per record.
        def require_permission!(key, level, message: nil)
          return if current_ability.can_any?(key, level)

          render_permission_denied(message)
        end

        def require_any_permission!(keys, level, message: nil)
          return if keys.any? { |key| current_ability.can_any?(key, level) }

          render_permission_denied(message)
        end

        def read_action?
          %w[index show].include?(action_name)
        end

        def required_level
          read_action? ? :view : :manage
        end

        def render_permission_denied(message = nil)
          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: message || "You don't have access to this.")
        end

        def extract_bearer_token
          header = request.headers["Authorization"].to_s
          scheme, token = header.split(" ", 2)
          return nil unless scheme&.casecmp?("Bearer") && token.present?

          token.strip
        end

        # Loads the person with every assignment, role and permission row in a fixed number of
        # queries, so building the per-request ability never runs N+1 lookups.
        def resolve_staff_user(verified_token)
          staff = StaffUser.with_access.find_by(clerk_user_id: verified_token.subject)
          if staff
            if staff.active? && verified_token.mfa_verified? && staff.mfa_verified_at.nil?
              staff.update!(mfa_verified_at: Time.current)
            end
            return staff
          end

          return nil unless verified_token.email.present? && verified_token.email_verified

          invited = StaffUser.with_access
                             .where(clerk_user_id: nil)
                             .where.not(id: StaffUser.invite_undelivered.select(:id))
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

        def serialize_staff_user(staff_user, include_access: false)
          payload = {
            id: staff_user.id,
            clerk_user_id: staff_user.clerk_user_id,
            email: staff_user.email,
            full_name: staff_user.full_name,
            active: staff_user.active?,
            status: staff_user.deactivated? ? "deactivated" : (staff_user.clerk_user_id.present? ? "active" : "invited"),
            clerk_invitation_id: staff_user.clerk_invitation_id,
            invited_at: staff_user.invited_at&.iso8601,
            mfa_required: staff_user.mfa_required?(mfa_enforced: staff_mfa_enforced?),
            mfa_verified_at: staff_user.mfa_verified_at&.iso8601,
            deactivated_at: staff_user.deactivated_at&.iso8601,
            is_owner: staff_user.owner_assignment?,
            roles: staff_user.staff_role_assignments.map { |assignment| serialize_role_assignment(assignment) },
            created_at: staff_user.created_at.iso8601,
            updated_at: staff_user.updated_at.iso8601
          }
          if include_access
            payload[:access_summary] = StaffAccessSummary.for_staff_user(staff_user, mfa_enforced: staff_mfa_enforced?)
          end
          payload
        end

        def serialize_role_assignment(assignment)
          role = assignment.staff_role
          {
            id: assignment.id,
            role_id: role&.id,
            role_slug: role&.slug,
            role_name: role&.name,
            is_owner: role&.owner? == true,
            scope: assignment.scope_kind.to_s,
            branch_id: assignment.branch_id,
            branch_slug: assignment.branch&.slug,
            branch_name: assignment.branch&.name,
            pickup_store_id: assignment.pickup_store_id,
            pickup_store_slug: assignment.pickup_store&.slug,
            pickup_store_name: assignment.pickup_store&.name
          }
        end

        # { key => { view: {all:, branch_ids:, pickup_store_ids:}, manage: {...} } }
        def serialize_permissions(ability, include_inactive: false)
          ability.permissions_summary(include_inactive: include_inactive).transform_values do |levels|
            levels.transform_values(&:as_json)
          end
        end
      end
    end
  end
end
