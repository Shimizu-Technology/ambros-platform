# Builds staff for the RBAC parity specs. Before p2.09 this writes legacy role strings; the
# golden files under spec/fixtures/rbac_parity were recorded with this version.
module ParityStaff
  MIGRATED = false
  NEW_SECTIONS = [].freeze
  INTENDED_DIFFERENCES = {}.freeze

  module_function

  def assign!(user, legacy_role, branch: nil, pickup_store: nil)
    user.staff_role_assignments.create!(role: legacy_role, branch: branch, pickup_store: pickup_store)
  end

  def homepage_path
    "/api/v1/admin/site_settings"
  end

  def homepage_params(attrs)
    { site_settings: attrs }
  end

  def assignment_params(legacy_role, branch_id: nil, pickup_store_id: nil)
    [ { role: legacy_role, branch_id: branch_id, pickup_store_id: pickup_store_id } ]
  end

  def assignment_includes
    { staff_role_assignments: %i[branch pickup_store] }
  end

  def call(ability, method, *args, **kwargs)
    ability.public_send(method, *args, **kwargs)
  end

  def expected_unit_answers(_persona, golden)
    golden
  end
end
