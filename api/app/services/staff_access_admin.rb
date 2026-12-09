# Owner-only staff and role changes (spec §3a). Every action:
#   1. takes one transaction-scoped advisory lock, so Owner changes run one at a time;
#   2. reloads the acting person inside the lock and re-checks that they are still an active
#      Owner (403 otherwise), so someone removed while waiting on the lock can't act;
#   3. refuses self-changes to assignments or deactivation (403) before anything else;
#   4. applies the change, then enforces the last-active-Owner invariant (422).
class StaffAccessAdmin
  LOCK_KEY = 7_102_001

  class Error < StandardError
    attr_reader :code

    def initialize(code, message)
      @code = code
      super(message)
    end
  end

  class Forbidden < Error; end
  class Invalid < Error; end

  class LastOwner < Invalid
    def initialize(message = "At least one active Owner must remain.")
      super("last_owner", message)
    end
  end

  AssignmentInput = Data.define(:role, :branch_id, :pickup_store_id)

  class << self
    # Runs the block as the acting Owner, under the lock, with the invariant checked at the end.
    def as_owner(actor_id)
      ActiveRecord::Base.transaction do
        lock!
        actor = StaffUser.with_access.find_by(id: actor_id)
        unless actor&.active_owner?
          raise Forbidden.new("owner_required", "Only an active Owner can do this.")
        end

        with_owner_invariant { yield actor }
      end
    end

    def lock!
      ActiveRecord::Base.connection.execute("SELECT pg_advisory_xact_lock(#{LOCK_KEY})")
    end

    # The last-active-Owner rule as a service invariant: a change that takes the number of
    # active Owners from at least one to zero is rolled back with 422.
    def with_owner_invariant
      ActiveRecord::Base.transaction(requires_new: true) do
        lock!
        before = StaffUser.active_owners.count
        result = yield
        raise LastOwner if before.positive? && StaffUser.active_owners.count.zero?

        result
      end
    end

    def refuse_self!(actor, target, what)
      return unless actor.id == target.id

      raise Forbidden.new("cannot_change_own_access", "You can't #{what} your own account. Ask another Owner.")
    end

    # Parses [{ role_id | role_slug, branch_id, pickup_store_id }] into inputs, with 422 for an
    # unknown role, a scope on Owner, or a branch and a store at once.
    def parse_assignments(raw)
      raise Invalid.new("role_assignments_invalid", "Role assignments must be a list.") unless raw.is_a?(Array)

      inputs = raw.map do |entry|
        entry = entry.respond_to?(:to_unsafe_h) ? entry.to_unsafe_h : entry.to_h
        entry = entry.with_indifferent_access
        role = find_role(entry)
        branch_id = positive_int(entry[:branch_id], :branch_id)
        pickup_store_id = positive_int(entry[:pickup_store_id], :pickup_store_id)
        if branch_id && pickup_store_id
          raise Invalid.new("assignment_scope_invalid", "An assignment is limited to one branch or one store, not both.")
        end
        if role.owner? && (branch_id || pickup_store_id)
          raise Invalid.new("owner_scope_invalid", "The Owner role can only be assigned to everything, with no branch or store limit.")
        end
        if branch_id && !Branch.exists?(id: branch_id)
          raise Invalid.new("assignment_scope_invalid", "That branch doesn't exist.")
        end
        if pickup_store_id && !PickupStore.exists?(id: pickup_store_id)
          raise Invalid.new("assignment_scope_invalid", "That pickup store doesn't exist.")
        end

        AssignmentInput.new(role: role, branch_id: branch_id, pickup_store_id: pickup_store_id)
      end

      keys = inputs.map { |input| [ input.role.id, input.branch_id, input.pickup_store_id ] }
      if keys.uniq.size != keys.size
        raise Invalid.new("duplicate_assignment", "The same role and scope is listed twice.")
      end

      inputs
    end

    # Replaces every assignment of the target. An active person needs at least one; a
    # deactivated person may be left with none (spec §3a, so an in-use role can be cleared).
    def replace_assignments!(target, inputs)
      if inputs.empty? && target.active?
        raise Invalid.new("role_assignments_required", "An active staff member needs at least one role.")
      end

      target.staff_role_assignments.destroy_all
      inputs.each do |input|
        target.staff_role_assignments.create!(
          staff_role: input.role, branch_id: input.branch_id, pickup_store_id: input.pickup_store_id
        )
      end
      target.staff_role_assignments.reset
      target
    end

    def assignments_snapshot(user)
      user.staff_role_assignments.reload.includes(:staff_role).sort_by(&:id).map do |assignment|
        {
          role_slug: assignment.staff_role.slug,
          role_label: assignment.staff_role.name,
          scope: assignment.scope_kind.to_s,
          branch_id: assignment.branch_id,
          pickup_store_id: assignment.pickup_store_id
        }
      end
    end

    def permissions_snapshot(user)
      user.staff_role_assignments.reset
      fresh = StaffUser.with_access.find(user.id)
      ability = StaffAbility.new(fresh, active: true)
      return { "owner" => true } if ability.owner?

      ability.permissions_summary.transform_values { |levels| levels.transform_values(&:as_json) }
    end

    private

    def find_role(entry)
      role =
        if entry[:role_id].present?
          StaffRole.find_by(id: StaffAbility.strict_id(entry[:role_id].is_a?(String) ? entry[:role_id].strip : entry[:role_id]))
        elsif entry[:role_slug].present?
          StaffRole.find_by(slug: entry[:role_slug].to_s)
        end
      raise Invalid.new("unknown_role", "Pick a role for every assignment.") if role.nil?

      role
    end

    def positive_int(value, field)
      return nil if value.nil? || value.to_s.strip.empty?
      return value if value.is_a?(Integer) && value.positive?
      return value.to_s.strip.to_i if value.to_s.strip.match?(/\A[1-9]\d*\z/)

      raise Invalid.new("assignment_scope_invalid", "#{field} must be a valid id.")
    end
  end
end
