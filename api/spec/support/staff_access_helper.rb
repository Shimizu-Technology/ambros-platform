# Builders for configurable-role specs (spec §3a): staff with built-in or custom roles at a
# given scope, and custom roles from a { key => level } map.
module StaffAccessHelper
  # staff_with_roles!("owner"), staff_with_roles!(["hr", { branch: guam }], "read-only")
  def staff_with_roles!(*assignments, bound: true, deactivated: false)
    tag = SecureRandom.hex(5)
    user = StaffUser.create!(
      email: "staff-#{tag}@example.test",
      full_name: "Synthetic Staff #{tag}",
      clerk_user_id: bound ? "user_staff_#{tag}" : nil
    )
    assignments.each do |entry|
      role, scope = Array(entry)
      scope ||= {}
      staff_role = role.is_a?(StaffRole) ? role : StaffRoleDefaults.role!(role)
      user.staff_role_assignments.create!(staff_role: staff_role, branch: scope[:branch], pickup_store: scope[:store])
    end
    user.update!(deactivated_at: Time.current) if deactivated
    StaffUser.with_access.find(user.id)
  end

  def custom_role!(name, levels)
    role = StaffRole.create!(name: name)
    levels.each { |key, level| role.staff_role_permissions.create!(permission_key: key, level: level) }
    role.reload
  end

  def ability_for(user)
    StaffAbility.new(StaffUser.with_access.find(user.id))
  end

  # The Owner's "Require two-step sign-in" switch (staff_security_settings, off by default).
  # Specs that test MFA enforcement turn it on.
  def require_staff_mfa!(enabled = true)
    StaffSecuritySetting.ensure_defaults!.update!(require_staff_mfa: enabled)
  end

  def staff_headers(user, mfa: true)
    auth_headers(build_staff_jwt(sub: user.clerk_user_id, mfa: mfa))
  end
end

RSpec.configure do |config|
  config.include StaffAccessHelper
end
