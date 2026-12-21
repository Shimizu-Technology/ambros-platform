require "rails_helper"

RSpec.describe StaffAbility do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam HQ"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:saipan) do
    Branch.find_or_create_by!(slug: "saipan-marpac") do |b|
      b.name = "Saipan"
      b.territory_code = "MP"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store_a) do
    PickupStore.find_or_create_by!(slug: "store-a") do |s|
      s.name = "Store A"
      s.village = "Tamuning"
    end
  end
  let!(:store_b) do
    PickupStore.find_or_create_by!(slug: "store-b") do |s|
      s.name = "Store B"
      s.village = "Dededo"
    end
  end

  def build_user_with_role(role:, branch: nil, pickup_store: nil, deactivated: false)
    user = StaffUser.create!(
      email: "#{role}-#{SecureRandom.hex(4)}@example.test",
      full_name: "Synthetic #{role}",
      deactivated_at: deactivated ? Time.current : nil
    )
    LegacyStaffRoles.assign!(user, role, branch: branch, pickup_store: pickup_store)
    user.reload
  end

  it "grants super_admin full access across all domains" do
    ability = described_class.new(build_user_with_role(role: "super_admin"))
    expect(ability.manage_staff?).to be(true)
    expect(ability.manage_site_settings?).to be(true)
    expect(ability.manage_media_assets?).to be(true)
    expect(ability.manage_branches?).to be(true)
    expect(ability.manage_all_branches?).to be(true)
    expect(ability.manage_branch?(guam.id)).to be(true)
    expect(ability.manage_announcements?).to be(true)
    expect(ability.manage_global_announcements?).to be(true)
    expect(ability.manage_announcements?(branch_id: nil)).to be(true)
    expect(ability.manage_inquiries?).to be(true)
    expect(ability.manage_all_inquiries?).to be(true)
    expect(ability.manage_inquiries?(branch_id: guam.id)).to be(true)
    expect(ability.manage_history_milestones?).to be(true)
    expect(ability.view_audit_logs?).to be(true)
    expect(ability.view_applications?(branch_id: guam.id)).to be(true)
    expect(ability.fulfill_redemptions?(pickup_store_id: store_a.id)).to be(true)
    expect(ability.permitted_sections).to include("site_settings", "staff", "audit_logs", "branches", "announcements", "inquiries", "history")
  end

  it "grants marketing media asset, history, and announcement access but forbids branch profiles and site_settings" do
    ability = described_class.new(build_user_with_role(role: "marketing"))
    expect(ability.manage_media_assets?).to be(true)
    expect(ability.manage_history_milestones?).to be(true)
    expect(ability.manage_branches?).to be(false)
    expect(ability.manage_all_branches?).to be(false)
    expect(ability.manage_branch?(guam.id)).to be(false)
    expect(ability.manage_announcements?).to be(true)
    expect(ability.manage_global_announcements?).to be(true)
    expect(ability.manage_announcements?(branch_id: nil)).to be(true)
    expect(ability.manage_announcements?(branch_id: guam.id)).to be(true)
    expect(ability.manage_inquiries?).to be(true)
    expect(ability.manage_all_inquiries?).to be(true)
    expect(ability.manage_inquiries?(branch_id: guam.id)).to be(true)
    expect(ability.manage_site_settings?).to be(false)
    expect(ability.permitted_sections).to include("announcements", "inquiries", "history")
    expect(ability.permitted_sections).not_to include("branches", "site_settings")
  end

  it "scopes branch_manager to their own branch and forbids global announcements and cross-island applications" do
    ability = described_class.new(build_user_with_role(role: "branch_manager", branch: saipan))
    expect(ability.manage_branches?).to be(true)
    expect(ability.manage_all_branches?).to be(false)
    expect(ability.manage_branch?(saipan.id)).to be(true)
    expect(ability.manage_branch?(guam.id)).to be(false)
    expect(ability.manage_announcements?).to be(true)
    expect(ability.manage_global_announcements?).to be(false)
    expect(ability.manage_announcements?(branch_id: saipan.id)).to be(true)
    expect(ability.manage_announcements?(branch_id: nil)).to be(false)
    expect(ability.manage_announcements?(branch_id: guam.id)).to be(false)
    expect(ability.manage_inquiries?).to be(true)
    expect(ability.manage_all_inquiries?).to be(false)
    expect(ability.manage_inquiries?(branch_id: saipan.id)).to be(true)
    expect(ability.manage_inquiries?(branch_id: guam.id)).to be(false)
    expect(ability.manage_inquiries?(branch_id: nil)).to be(false)
    expect(ability.permitted_sections).to include("branches", "announcements", "inquiries")
    expect(ability.manage_jobs?(branch_id: saipan.id)).to be(true)
    expect(ability.manage_jobs?(branch_id: guam.id)).to be(false)
    expect(ability.view_applications?(branch_id: saipan.id)).to be(true)
    expect(ability.view_applications?(branch_id: guam.id)).to be(false)
    expect(ability_for(staff_with_roles!("island-manager")).access_applications_admin?).to be(false)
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
    expect(global_hr.manage_inquiries?).to be(false)
    expect(branch_hr.manage_inquiries?(branch_id: saipan.id)).to be(false)
    expect(global_hr.permitted_sections).not_to include("inquiries")
  end

  it "scopes rewards_ops to assigned store or all stores when nil" do
    store_clerk = described_class.new(build_user_with_role(role: "rewards_ops", pickup_store: store_a))
    hq_ops = described_class.new(build_user_with_role(role: "rewards_ops", pickup_store: nil))

    expect(store_clerk.fulfill_redemptions?(pickup_store_id: store_a.id)).to be(true)
    expect(store_clerk.fulfill_redemptions?(pickup_store_id: store_b.id)).to be(false)
    expect(store_clerk.manage_brands?).to be(false)
    expect(store_clerk.view_applications?(branch_id: guam.id)).to be(false)
    expect(store_clerk.manage_inquiries?).to be(false)
    expect(hq_ops.manage_inquiries?).to be(false)
    expect(store_clerk.permitted_sections).not_to include("inquiries")

    expect(hq_ops.fulfill_redemptions?(pickup_store_id: store_b.id)).to be(true)
  end

  it "limits Rewards QR batches to super_admin and marketing" do
    { "super_admin" => true, "marketing" => true }.each do |role, allowed|
      ability = described_class.new(build_user_with_role(role: role))
      expect(ability.manage_reward_qr_batches?).to be(allowed)
      expect(ability.permitted_sections).to include("rewards_qr")
    end

    [
      build_user_with_role(role: "hr_manager"),
      build_user_with_role(role: "hr_manager", branch: guam),
      build_user_with_role(role: "branch_manager", branch: guam),
      build_user_with_role(role: "rewards_ops"),
      build_user_with_role(role: "rewards_ops", pickup_store: store_a),
      build_user_with_role(role: "marketing", deactivated: true)
    ].each do |user|
      ability = described_class.new(user)
      expect(ability.manage_reward_qr_batches?).to be(false)
      expect(ability.permitted_sections).not_to include("rewards_qr")
    end
  end

  it "denies all permissions for deactivated staff" do
    ability = described_class.new(build_user_with_role(role: "super_admin", deactivated: true))
    expect(ability.manage_staff?).to be(false)
    expect(ability.permitted_sections).to eq([])
  end

  describe "scoped grant targets" do
    it "matches a branch target only for a plain id, never for a string with trailing junk" do
      ability = StaffAbility.new(staff_with_roles!([ "island-manager", { branch: guam } ]))
      expect(ability.can?("ambros.branches", :manage, branch_id: guam.id)).to be(true)
      expect(ability.can?("ambros.branches", :manage, branch_id: guam.id.to_s)).to be(true)
      expect(ability.can?("ambros.branches", :manage, branch_id: "#{guam.id}abc")).to be(false)
      expect(ability.can?("ambros.branches", :manage, branch_id: nil)).to be(false)
    end
  end
end
