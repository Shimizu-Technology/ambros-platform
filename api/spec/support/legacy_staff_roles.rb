# Gives a spec user the built-in roles a legacy five-role assignment migrated to (spec §3a), with
# the same scope. The mapping mirrors CreateConfigurableStaffRoles::LEGACY_ROLE_MAP; a spec keeps
# the two equal.
module LegacyStaffRoles
  MAP = {
    "super_admin" => %w[owner],
    "hr_manager" => %w[hr],
    "marketing" => %w[ambros-site-editor current-guam-marketing inquiries-desk],
    "branch_manager" => %w[island-manager],
    "rewards_ops" => %w[pickup-staff]
  }.freeze

  module_function

  def assign!(user, legacy_role, branch: nil, pickup_store: nil, branch_id: nil, pickup_store_id: nil)
    branch_id ||= branch&.id
    pickup_store_id ||= pickup_store&.id
    MAP.fetch(legacy_role.to_s).map do |slug|
      user.staff_role_assignments.create!(staff_role: role(slug), branch_id: branch_id, pickup_store_id: pickup_store_id)
    end.tap { user.staff_role_assignments.reset }
  end

  def role(slug)
    StaffRoleDefaults.role!(slug)
  end

  def assign_role!(user, slug, branch: nil, pickup_store: nil)
    user.staff_role_assignments.create!(staff_role: role(slug), branch: branch, pickup_store: pickup_store).tap do
      user.staff_role_assignments.reset
    end
  end
end

RSpec.configure do |config|
  config.before(:suite) { StaffRoleDefaults.ensure_seeded! }
end
