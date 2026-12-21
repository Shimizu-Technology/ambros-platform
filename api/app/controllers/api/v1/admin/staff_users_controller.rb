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
            staff_security: StaffSecuritySetting.current.admin_payload,
            branches: Branch.active.order(:name).map { |b| { id: b.id, slug: b.slug, name: b.name, territory_code: b.territory_code, timezone: b.timezone } },
            pickup_stores: PickupStore.active.order(:name).map { |s| { id: s.id, slug: s.slug, name: s.name, village: s.village } }
          }
        end

        # The person and their assignments are saved under the Owner lock; the Clerk invite goes
        # out after that commits, so a slow HTTPS call never holds the global lock. If Clerk
        # refuses, the never-invited person is removed again (502, nothing left behind) only if
        # nothing about them changed since this request created them; the failure is audited.
        def create
          staff_user = nil
          actor = nil
          StaffAccessAdmin.as_owner(current_staff_user.id) do |owner|
            actor = owner
            inputs = required_assignment_inputs
            staff_user = StaffUser.create!(
              email: staff_create_params[:email],
              full_name: staff_create_params[:full_name],
              invited_by: owner
            )
            StaffAccessAdmin.replace_assignments!(staff_user, inputs)
          end
          created_state = invite_attempt_state(staff_user.id)

          invitation = deliver_invitation(staff_user, actor, resend: false, created_state: created_state)
          ActiveRecord::Base.transaction do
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
        rescue ActiveRecord::RecordNotUnique => e
          render_duplicate(e)
        rescue ClerkInvitationClient::DeliveryError => e
          render_invitation_failure(e)
        end

        def update
          changing_assignments = params.key?(:role_assignments)

          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            target = StaffUser.with_access.lock.find(@staff_user.id)
            refuse_invite_in_flight!(target)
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
        rescue ActiveRecord::RecordNotUnique => e
          render_duplicate(e)
        end

        # The target is loaded and checked inside the Owner lock (a revoked Owner gets 403 before
        # any 422); Clerk is called after that commits.
        def resend_invite
          target = nil
          actor = nil
          StaffAccessAdmin.as_owner(current_staff_user.id) do |owner|
            actor = owner
            target = StaffUser.with_access.lock.find(@staff_user.id)
            refuse_invite_in_flight!(target)
            if target.deactivated?
              raise StaffAccessAdmin::Invalid.new("staff_deactivated", "Cannot resend an invite to a deactivated staff account.")
            end
          end

          invitation = deliver_invitation(target, actor, resend: true)
          ActiveRecord::Base.transaction do
            target.record_invitation!(invited_by: actor, clerk_invitation_id: invitation.invitation_id)
            AuditLog.record!(
              actor: actor,
              action: "staff.invite_resent",
              target_type: "StaffUser",
              target_id: target.id,
              metadata: {
                invited_at: target.invited_at.iso8601,
                clerk_invitation_dispatched: invitation.dispatched
              },
              request_id: request.request_id
            )
          end

          render json: { staff_user: serialize_staff_user(reloaded(target), include_access: true) }
        rescue ClerkInvitationClient::DeliveryError => e
          render_invitation_failure(e)
        end

        def deactivate
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            target = StaffUser.with_access.lock.find(@staff_user.id)
            refuse_invite_in_flight!(target)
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

        # The admin shows the assignments that will come back and sends them as
        # `expected_assignments`; if another Owner changed them since, nothing is reactivated
        # (422 assignments_changed) and the Owner confirms again. The audit records what returned.
        def reactivate
          expected = expected_assignment_keys
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            target = StaffUser.with_access.lock.find(@staff_user.id)
            next unless target.deactivated?

            current = target.staff_role_assignments.map { |a| [ a.staff_role_id, a.branch_id, a.pickup_store_id ] }
                            .sort_by { |ids| ids.map(&:to_i) }
            unless current == expected
              raise StaffAccessAdmin::Invalid.new("assignments_changed", "This person's roles changed since you opened them. Review them and confirm again.")
            end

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

        # A new person's first invite is still on its way to Clerk; if Clerk refuses it, that
        # request removes the person, so no other change may land on them meanwhile.
        def refuse_invite_in_flight!(target)
          return unless target.invite_in_flight?

          raise StaffAccessAdmin::Invalid.new("invite_in_flight", "This person's invite is still being sent. Try again in a minute.")
        end

        def set_staff_user
          @staff_user = StaffUser.with_access.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "staff_not_found", message: "Staff user not found." }, status: :not_found
        end

        # A unique index refused the write: the email is taken, or the same role is listed twice for
        # the same place. Each gets its own code and a plain sentence.
        def render_duplicate(error)
          if error.message.include?("index_staff_users_on_email")
            render json: { error: "validation_failed", code: "duplicate_staff_email",
                           message: "Someone with that email is already on the staff list." },
                   status: :unprocessable_content
          else
            render json: { error: "validation_failed", code: "duplicate_role_assignment",
                           message: "That role is listed twice for the same place. Remove one of them." },
                   status: :unprocessable_content
          end
        end

        # Staff see a plain sentence; upstream messages can contain private details. A
        # mistyped email is the person's to fix (422); anything else is on the sending side (502).
        def render_invitation_failure(error)
          Rails.logger.warn("[StaffUsers] Staff invite failed status=#{error.http_status || "unknown"} code=#{error.error_code || "unknown"}")
          if error.invalid_email?
            render json: { error: "validation_failed", code: "invite_email_invalid",
                           message: "That email address doesn't look right. Check it for typos.",
                           details: { email: [ "doesn't look right" ] } },
                   status: :unprocessable_content
          else
            render json: { error: "upstream_error", code: "clerk_invitation_failed",
                           message: "We couldn't send the invite just now. Wait a minute and try again." },
                   status: :bad_gateway
          end
        end

        # Calls Clerk, then sends the branded invite email, outside any transaction. Clerk creates
        # the invitation without its own email (notify: false); StaffInviteEmail carries Clerk's
        # link. If either step fails: audits `staff.invite_failed`, removes a newly created person
        # who was never invited or signed in (so a failed invite leaves nothing behind, as before),
        # then re-raises for the plain 502. Create and resend both come through here.
        def deliver_invitation(staff_user, actor, resend:, created_state: nil)
          invitation = ClerkInvitationClient.deliver!(staff_user)
          send_invite_email!(staff_user, actor, invitation)
          invitation
        rescue ClerkInvitationClient::DeliveryError
          record_invitation_failure!(staff_user, actor, resend: resend, created_state: created_state)
          raise
        end

        # No Clerk call happened (local dev without CLERK_SECRET_KEY): nothing to email. A missing
        # RESEND_API_KEY is tolerated the same way outside enforced environments. Any other unsent
        # email revokes the invitation Clerk just made, so its link never works, and fails the
        # request like a Clerk refusal: the Owner can simply try again.
        def send_invite_email!(staff_user, actor, invitation)
          return unless invitation.dispatched

          status =
            begin
              result = StaffInviteEmail.deliver(
                staff_user: staff_user, inviter: actor, url: invitation.url, expires_at: invitation.expires_at
              )
              return if result.delivered
              return if result.status == "skipped_unconfigured" && !PlatformMode.enforced?

              result.status
            rescue StandardError => e
              # Anything unexpected while building or sending still ends in the cleanup below,
              # never as an orphaned person that blocks a retry. The log names the class and the
              # first app frame only: e.message can carry the invitee's name or email.
              frame = Rails.backtrace_cleaner.clean(e.backtrace || []).first
              Rails.logger.error(
                "[StaffUsers] Invite email raised staff_user=#{staff_user.id} error=#{e.class} at=#{frame}"
              )
              "error_#{e.class}"
            end

          revoked = ClerkInvitationClient.revoke!(invitation.invitation_id)
          raise ClerkInvitationClient::DeliveryError,
                "Invite email not sent (#{status}); Clerk invitation revoked=#{revoked}."
        end

        # This attempt's view of the person it created: if another Owner changed them (after the
        # in-flight window, say), the state differs and the failed attempt leaves them alone.
        def invite_attempt_state(staff_user_id)
          user = StaffUser.find_by(id: staff_user_id)
          return nil if user.nil?

          [
            user.updated_at, user.deactivated_at, user.clerk_user_id, user.invited_at,
            user.staff_role_assignments.reload.map { |a| [ a.id, a.staff_role_id, a.branch_id, a.pickup_store_id ] }
          ]
        end

        def record_invitation_failure!(staff_user, actor, resend:, created_state: nil)
          ActiveRecord::Base.transaction do
            StaffAccessAdmin.lock!
            target = StaffUser.lock.find_by(id: staff_user.id)
            removed = !resend && target.present? && !created_state.nil? &&
                      invite_attempt_state(target.id) == created_state
            target.destroy! if removed

            AuditLog.record!(
              actor: actor,
              action: "staff.invite_failed",
              target_type: "StaffUser",
              target_id: staff_user.id,
              metadata: { resend: resend, staff_record_removed: removed },
              request_id: request.request_id
            )
          end
        end

        def expected_assignment_keys
          raw = params[:expected_assignments]
          unless raw.is_a?(Array)
            raise StaffAccessAdmin::Invalid.new("expected_assignments_required", "Confirm the roles that will come back.")
          end

          raw.map do |entry|
            entry = entry.respond_to?(:to_unsafe_h) ? entry.to_unsafe_h : entry.to_h
            entry = entry.with_indifferent_access
            ids = [ entry[:role_id], entry[:branch_id], entry[:pickup_store_id] ].map { |v| v.nil? ? nil : StaffAbility.strict_id(v) }
            if ids.first.nil? || [ entry[:branch_id], entry[:pickup_store_id] ].zip(ids.drop(1)).any? { |raw_id, id| !raw_id.nil? && id.nil? }
              raise StaffAccessAdmin::Invalid.new("expected_assignments_invalid", "Each confirmed role needs a valid role id and scope.")
            end

            ids
          end.sort_by { |ids| ids.map(&:to_i) }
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
