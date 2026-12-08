require "rails_helper"

RSpec.describe StaffAbility do
  let!(:guam) { Branch.create!(slug: "guam-hq", name: "Guam HQ", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "saipan-marpac", name: "Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:store_a) { PickupStore.create!(slug: "store-a", name: "Store A", village: "Tamuning") }
  let!(:store_b) { PickupStore.create!(slug: "store-b", name: "Store B", village: "Dededo") }

  def build_user_with_role(role:, branch: nil, pickup_store: nil, deactivated: false)
    user = StaffUser.create!(
      email: "#{role}-#{SecureRandom.hex(4)}@example.test",
      full_name: "Synthetic #{role}",
      deactivated_at: deactivated ? Time.current : nil
    )
    user.staff_role_assignments.create!(role: role, branch: branch, pickup_store: pickup_store)
    user.reload
  end

  it "grants super_admin full access across all domains" do
    ability = described_class.new(build_user_with_role(role: "super_admin"))
    expect(ability.manage_staff?).to be(true)
    expect(ability.view_audit_logs?).to be(true)
    expect(ability.downgrade_age_gate_21?).to be(true)
    expect(ability.view_applications?(branch_id: guam.id)).to be(true)
    expect(ability.fulfill_redemptions?(pickup_store_id: store_a.id)).to be(true)
  end

  it "scopes branch_manager to their own branch and forbids applications" do
    ability = described_class.new(build_user_with_role(role: "branch_manager", branch: saipan))
    expect(ability.manage_branch?(saipan.id)).to be(true)
    expect(ability.manage_branch?(guam.id)).to be(false)
    expect(ability.manage_jobs?(branch_id: saipan.id)).to be(true)
    expect(ability.manage_jobs?(branch_id: guam.id)).to be(false)
    expect(ability.view_applications?(branch_id: saipan.id)).to be(false)
    expect(ability.manage_staff?).to be(false)
    expect(ability.manage_brands?).to be(false)
  end

  it "distinguishes global vs branch-scoped hr_manager" do
    global_hr = described_class.new(build_user_with_role(role: "hr_manager", branch: nil))
    branch_hr = described_class.new(build_user_with_role(role: "hr_manager", branch: saipan))

    expect(global_hr.view_applications?(branch_id: guam.id)).to be(true)
    expect(global_hr.manage_application_templates?(branch_id: nil)).to be(true)

    expect(branch_hr.view_applications?(branch_id: saipan.id)).to be(true)
    expect(branch_hr.view_applications?(branch_id: guam.id)).to be(false)
    expect(branch_hr.manage_application_templates?(branch_id: nil)).to be(false)
    expect(branch_hr.manage_brands?).to be(false)
  end

  it "scopes rewards_ops to assigned store or all stores when nil" do
    store_clerk = described_class.new(build_user_with_role(role: "rewards_ops", pickup_store: store_a))
    hq_ops = described_class.new(build_user_with_role(role: "rewards_ops", pickup_store: nil))

    expect(store_clerk.fulfill_redemptions?(pickup_store_id: store_a.id)).to be(true)
    expect(store_clerk.fulfill_redemptions?(pickup_store_id: store_b.id)).to be(false)
    expect(store_clerk.manage_brands?).to be(false)
    expect(store_clerk.view_applications?(branch_id: guam.id)).to be(false)

    expect(hq_ops.fulfill_redemptions?(pickup_store_id: store_b.id)).to be(true)
  end

  it "denies all permissions for deactivated staff" do
    ability = described_class.new(build_user_with_role(role: "super_admin", deactivated: true))
    expect(ability.manage_staff?).to be(false)
    expect(ability.permitted_sections).to eq([])
  end
end
