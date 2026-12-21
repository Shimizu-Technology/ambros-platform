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
            platform_mode: PlatformMode.current,
            # Slice SI1: true until the person closes the Overview's welcome card (POST me/welcome_seen).
            # Reading it changes nothing, so overlapping or retried requests all agree.
            first_sign_in: current_staff_user.welcomed_at.nil?,
            help_contact: help_contact
          }
          # Warning only (spec §3a): a one-Owner POC still works.
          payload[:active_owner_count] = StaffUser.active_owners.count if current_ability.owner?
          render json: payload
        end

        def client_ip
          return head :not_found unless PlatformMode.current == "preview"

          no_store
          throttle = request.get_header("rack.attack.throttle_data")
          render json: { remote_ip: request.remote_ip, rack_attack_ip: throttle&.dig("admin/ip", :discriminator) }
        end

        # POST /api/v1/admin/me/welcome_seen: the person closed the welcome card. Takes no input; the
        # server stamps its own time, once, and later calls change nothing. Not audited: it records
        # only that this person saw a greeting, like mfa_verified_at.
        def welcome_seen
          StaffUser.where(id: current_staff_user.id, welcomed_at: nil).update_all(welcomed_at: Time.current)
          head :no_content
        end

        private

        # "Need help? Ask …" in the sidebar: the Owner who invited this person while they're still an
        # active Owner, or else another active Owner. Nobody for an Owner who is the only one.
        def help_contact
          owners = StaffUser.active_owners.where.not(id: current_staff_user.id)
          contact = (current_staff_user.invited_by_staff_user_id && owners.find_by(id: current_staff_user.invited_by_staff_user_id)) ||
                    owners.order(:id).first
          return nil unless contact

          { name: contact.full_name, email: contact.email }
        end
      end
    end
  end
end
