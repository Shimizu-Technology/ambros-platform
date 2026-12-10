module Api
  module V1
    module Admin
      # Roles: Owner-only, fixed in code (spec §3a). Built-ins can be edited and reset to their
      # defaults but never deleted; Owner can't be edited at all; a role still assigned to anyone
      # can't be deleted. Every change takes the Owner advisory lock, re-checks the actor inside
      # it, and locks the role row for the edit. Preview-as-role is read-only: it builds an
      # in-memory ability from the role and a sample scope and never touches current_ability.
      class StaffRolesController < BaseController
        before_action :require_owner!
        before_action :set_role, only: %i[update reset destroy preview]

        rescue_from StaffAccessAdmin::Forbidden do |e|
          render_auth_error(:forbidden, error: "forbidden", code: e.code, message: e.message)
        end
        rescue_from StaffAccessAdmin::Invalid do |e|
          render json: { error: "validation_failed", code: e.code, message: e.message }, status: :unprocessable_content
        end

        def index
          roles = StaffRole.ordered.includes(:staff_role_permissions, staff_role_assignments: %i[staff_user branch pickup_store])
          render json: {
            staff_roles: roles.map { |role| serialize_role(role) },
            catalog: StaffPermissionCatalog.as_json_catalog,
            staff_security: { require_staff_mfa: staff_mfa_enforced? },
            branches: Branch.active.order(:name).map { |b| { id: b.id, slug: b.slug, name: b.name } },
            pickup_stores: PickupStore.active.order(:name).map { |s| { id: s.id, slug: s.slug, name: s.name } }
          }
        end

        # { name, description, permissions: { key => level }, copy_from_role_id }
        def create
          role = nil
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            source = params[:copy_from_role_id].present? ? StaffRole.find_by(id: params[:copy_from_role_id]) : nil
            if params[:copy_from_role_id].present? && source.nil?
              raise StaffAccessAdmin::Invalid.new("unknown_role", "The role to copy doesn't exist.")
            end

            levels = params.key?(:permissions) ? parse_permissions(params[:permissions]) : copied_levels(source)
            role = StaffRole.create!(
              name: params[:name].presence || (source && available_copy_name(source)),
              description: params.key?(:description) ? params[:description] : source&.description,
              built_in: false
            )
            write_permissions!(role, levels)
            audit_role!(actor, "staff_role.created", role, before: {}, after: levels,
                                                         extra: { copied_from_role_slug: source&.slug })
          end

          render json: { staff_role: serialize_role(reload_role(role)) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: { error: "validation_failed", code: "duplicate_role_name", message: "A role with that name already exists." },
                 status: :unprocessable_content
        end

        def update
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            role = StaffRole.lock.find(@role.id)
            refuse_owner_edit!(role)
            before = role.permission_levels
            role.name = params[:name] if params.key?(:name)
            role.description = params[:description] if params.key?(:description)
            role.save!
            after = params.key?(:permissions) ? parse_permissions(params[:permissions]) : before
            write_permissions!(role, after) if params.key?(:permissions)
            audit_role!(actor, "staff_role.updated", role, before: before, after: after)
          end

          render json: { staff_role: serialize_role(reload_role(@role)) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: { error: "validation_failed", code: "duplicate_role_name", message: "A role with that name already exists." },
                 status: :unprocessable_content
        end

        def reset
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            role = StaffRole.lock.find(@role.id)
            refuse_owner_edit!(role)
            definition = StaffRoleDefaults.definition(role.slug)
            unless role.built_in? && definition
              raise StaffAccessAdmin::Invalid.new("not_built_in", "Only a built-in role can be reset to its default.")
            end

            before = role.permission_levels
            role.update!(name: definition[:name], description: definition[:description])
            write_permissions!(role, definition[:permissions])
            audit_role!(actor, "staff_role.reset_to_default", role, before: before, after: definition[:permissions])
          end

          render json: { staff_role: serialize_role(reload_role(@role)) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: { error: "validation_failed", code: "duplicate_role_name", message: "A role with that name already exists." },
                 status: :unprocessable_content
        end

        def destroy
          StaffAccessAdmin.as_owner(current_staff_user.id) do |actor|
            role = StaffRole.lock.find(@role.id)
            if role.built_in?
              raise StaffAccessAdmin::Invalid.new("built_in_role", "Built-in roles can't be deleted. You can edit them or reset them to default.")
            end
            in_use = role.staff_role_assignments.count
            if in_use.positive?
              raise StaffAccessAdmin::Invalid.new("role_in_use", "This role is still assigned to #{in_use} #{'person'.pluralize(in_use)}. Remove those assignments first.")
            end

            before = role.permission_levels
            audit_role!(actor, "staff_role.deleted", role, before: before, after: {})
            role.destroy!
          end

          render json: { deleted: true, id: @role.id }
        end

        # GET /admin/staff_roles/:id/preview?branch_id=&pickup_store_id=
        # Read-only: nothing is saved, nothing is audited, no header changes anyone's access.
        def preview
          branch_id = optional_id(params[:branch_id])
          pickup_store_id = optional_id(params[:pickup_store_id])
          if branch_id && pickup_store_id
            raise StaffAccessAdmin::Invalid.new("assignment_scope_invalid", "Preview one branch or one store, not both.")
          end
          if @role.owner? && (branch_id || pickup_store_id)
            raise StaffAccessAdmin::Invalid.new("owner_scope_invalid", "The Owner role can only be assigned to everything.")
          end
          if branch_id && !Branch.exists?(id: branch_id)
            raise StaffAccessAdmin::Invalid.new("assignment_scope_invalid", "That branch doesn't exist.")
          end
          if pickup_store_id && !PickupStore.exists?(id: pickup_store_id)
            raise StaffAccessAdmin::Invalid.new("assignment_scope_invalid", "That pickup store doesn't exist.")
          end

          ability = StaffAbility.for_role_preview(@role, branch_id: branch_id, pickup_store_id: pickup_store_id,
                                                         mfa_enforced: staff_mfa_enforced?)
          render json: {
            preview: {
              read_only: true,
              role: { id: @role.id, slug: @role.slug, name: @role.name },
              scope: { kind: preview_scope_kind(branch_id, pickup_store_id), branch_id: branch_id, pickup_store_id: pickup_store_id },
              permitted_sections: ability.permitted_sections,
              permissions: serialize_permissions(ability),
              mfa_required: ability.mfa_required?,
              access_summary: StaffAccessSummary.for_ability(ability),
              dropped_by_scope: dropped_permissions(@role, branch_id, pickup_store_id)
            }
          }
        end

        private

        def set_role
          @role = StaffRole.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "staff_role_not_found", message: "Role not found." }, status: :not_found
        end

        def reload_role(role)
          StaffRole.includes(:staff_role_permissions, staff_role_assignments: %i[staff_user branch pickup_store]).find(role.id)
        end

        def refuse_owner_edit!(role)
          return unless role.owner?

          raise StaffAccessAdmin::Invalid.new("owner_role_fixed", "The Owner role is fixed and can't be edited or reset.")
        end

        # { key => "view" | "manage" | "" }: blank or "none" drops the key; an unknown key or a
        # level the catalog doesn't allow for that key is a 422.
        def parse_permissions(raw)
          hash = raw.respond_to?(:to_unsafe_h) ? raw.to_unsafe_h : raw
          unless hash.is_a?(Hash)
            raise StaffAccessAdmin::Invalid.new("permissions_invalid", "Permissions must be a map of permission to level.")
          end

          hash.each_with_object({}) do |(key, level), out|
            key = key.to_s
            level = level.to_s.strip
            # Every key is checked, even one set to "none", so a typo never silently clears a role.
            unless StaffPermissionCatalog.key?(key)
              raise StaffAccessAdmin::Invalid.new("unknown_permission", "#{key} is not a known permission.")
            end
            next if level.empty? || level == "none"

            permission = StaffPermissionCatalog.fetch(key)
            unless permission.allows_level?(level)
              raise StaffAccessAdmin::Invalid.new(
                "level_not_allowed", "#{permission.label} can't be set to #{level} (allowed: #{permission.levels.join(', ')})."
              )
            end

            out[key] = level
          end
        end

        # Copying Owner copies "everything" as every permission at its highest allowed level; the
        # copy is a custom role and never gets the Owner-only actions.
        def copied_levels(source)
          return {} if source.nil?
          return StaffPermissionCatalog.all.to_h { |p| [ p.key, p.levels.last ] } if source.owner?

          source.permission_levels
        end

        # "Copy of HR", then "Copy of HR (2)", so copying twice never collides on the name.
        def available_copy_name(source)
          base = "Copy of #{source.name}"[0, 72].strip
          taken = StaffRole.where("LOWER(name) LIKE ?", "#{StaffRole.sanitize_sql_like(base.downcase)}%").pluck(:name).map(&:downcase)
          return base unless taken.include?(base.downcase)

          (2..).each do |n|
            candidate = "#{base} (#{n})"
            return candidate unless taken.include?(candidate.downcase)
          end
        end

        def write_permissions!(role, levels)
          role.staff_role_permissions.delete_all
          levels.each do |key, level|
            role.staff_role_permissions.create!(permission_key: key, level: level)
          end
          role.staff_role_permissions.reset
        end

        # Role names stay out of the `name` key: the audit denylist strips it, so they go under
        # role_label.
        def audit_role!(actor, action, role, before:, after:, extra: {})
          diff = permission_diff(before, after)
          AuditLog.record!(
            actor: actor,
            action: action,
            target_type: "StaffRole",
            target_id: role.id,
            metadata: {
              role_slug: role.slug,
              role_label: role.name,
              built_in: role.built_in,
              permissions_before: before,
              permissions_after: after,
              permissions_added: diff[:added],
              permissions_removed: diff[:removed],
              permissions_changed: diff[:changed],
              staff_affected: role.staff_role_assignments.distinct.count(:staff_user_id)
            }.merge(extra.compact),
            request_id: request.request_id
          )
        end

        def permission_diff(before, after)
          {
            added: (after.keys - before.keys).sort.to_h { |key| [ key, after[key] ] },
            removed: (before.keys - after.keys).sort.to_h { |key| [ key, before[key] ] },
            changed: (before.keys & after.keys).select { |key| before[key] != after[key] }.sort
                                                 .to_h { |key| [ key, { from: before[key], to: after[key] } ] }
          }
        end

        def serialize_role(role)
          {
            id: role.id,
            slug: role.slug,
            name: role.name,
            description: role.description,
            built_in: role.built_in,
            is_owner: role.owner?,
            permissions: role.permission_levels,
            default_permissions: role.built_in ? StaffRoleDefaults.definition(role.slug)&.fetch(:permissions) : nil,
            holders: role.staff_role_assignments.sort_by(&:id).map do |assignment|
              {
                assignment_id: assignment.id,
                staff_user_id: assignment.staff_user_id,
                full_name: assignment.staff_user.full_name,
                active: assignment.staff_user.active?,
                scope: assignment.scope_kind.to_s,
                branch_id: assignment.branch_id,
                branch_name: assignment.branch&.name,
                pickup_store_id: assignment.pickup_store_id,
                pickup_store_name: assignment.pickup_store&.name
              }
            end
          }
        end

        def dropped_permissions(role, branch_id, pickup_store_id)
          return [] if role.owner? || (branch_id.nil? && pickup_store_id.nil?)

          kind = branch_id ? "branch" : "store"
          role.permission_levels.keys.reject { |key| StaffPermissionCatalog.fetch(key).scope == kind }.sort
        end

        def preview_scope_kind(branch_id, pickup_store_id)
          return "branch" if branch_id
          return "store" if pickup_store_id

          "all"
        end

        def optional_id(value)
          raise StaffAccessAdmin::Invalid.new("assignment_scope_invalid", "Scope ids must be valid ids.") unless value.nil? || value.is_a?(String) || value.is_a?(Integer)
          return nil if value.blank?
          return value.to_i if value.to_s.match?(/\A[1-9]\d*\z/)

          raise StaffAccessAdmin::Invalid.new("assignment_scope_invalid", "Scope ids must be valid ids.")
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
