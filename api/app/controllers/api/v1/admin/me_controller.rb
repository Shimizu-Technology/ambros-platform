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
            # Slice SI1: true on the person's first visit only, so the Overview shows its welcome card once.
            first_sign_in: first_sign_in!,
            help_contact: help_contact
          }
          # Warning only (spec §3a): a one-Owner POC still works.
          payload[:active_owner_count] = StaffUser.active_owners.count if current_ability.owner?
          render json: payload
        end

        private

        # Stamps welcomed_at in the same statement that checks it, so two tabs opening at once
        # can't both get the card.
        def first_sign_in!
          return false if current_staff_user.welcomed_at.present?

          StaffUser.where(id: current_staff_user.id, welcomed_at: nil).update_all(welcomed_at: Time.current) == 1
        end

        # "Need help? Ask …" in the sidebar: the Owner who invited this person, or else another
        # active Owner. Nobody for an Owner who is the only one.
        def help_contact
          contact = current_staff_user.invited_by
          unless contact&.active? && contact.clerk_user_id.present? && contact.id != current_staff_user.id
            contact = StaffUser.active_owners.where.not(id: current_staff_user.id).order(:id).first
          end
          return nil unless contact

          { name: contact.full_name, email: contact.email }
        end
      end
    end
  end
end
