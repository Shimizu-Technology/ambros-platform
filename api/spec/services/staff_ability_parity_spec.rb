require "rails_helper"

# Unit parity (spec §3a "Migration with parity", level 1): every StaffAbility method, asked with
# every branch and store variant, for one staff member per legacy role. The golden file was
# recorded on the five-role code before p2.09; the migrated users must answer the same way.
#
# Re-record (only on purpose): RBAC_PARITY_RECORD=1 bundle exec rspec <this file>
RSpec.describe "StaffAbility unit parity" do
  GOLDEN_UNIT_PATH = Rails.root.join("spec/fixtures/rbac_parity/staff_ability_methods.json")

  UNIT_PERSONAS = %w[
    super_admin
    hr_manager_global
    hr_manager_guam
    marketing
    branch_manager_saipan
    rewards_ops_all_stores
    rewards_ops_store_a
    no_role
    deactivated_super_admin
  ].freeze

  let!(:guam) { Branch.create!(slug: "unit-guam", name: "Unit Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "unit-saipan", name: "Unit Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:store_a) { PickupStore.create!(slug: "unit-store-a", name: "Unit Store A", village: "Tamuning") }
  let!(:store_b) { PickupStore.create!(slug: "unit-store-b", name: "Unit Store B", village: "Dededo") }
  let!(:guam_inquiry) do
    Inquiry.create!(kind: "general", branch: guam, contact_name: "Synthetic", contact_email: "unit-guam@example.test", message: "Synthetic")
  end
  let!(:saipan_inquiry) do
    Inquiry.create!(kind: "general", branch: saipan, contact_name: "Synthetic", contact_email: "unit-saipan@example.test", message: "Synthetic")
  end

  def build(persona)
    user = StaffUser.create!(email: "unit-#{persona.tr('_', '-')}@example.test", full_name: "Synthetic #{persona}",
                             clerk_user_id: "unit_#{persona}")
    case persona
    when "super_admin" then ParityStaff.assign!(user, "super_admin")
    when "hr_manager_global" then ParityStaff.assign!(user, "hr_manager")
    when "hr_manager_guam" then ParityStaff.assign!(user, "hr_manager", branch: guam)
    when "marketing" then ParityStaff.assign!(user, "marketing")
    when "branch_manager_saipan" then ParityStaff.assign!(user, "branch_manager", branch: saipan)
    when "rewards_ops_all_stores" then ParityStaff.assign!(user, "rewards_ops")
    when "rewards_ops_store_a" then ParityStaff.assign!(user, "rewards_ops", pickup_store: store_a)
    when "deactivated_super_admin"
      ParityStaff.assign!(user, "super_admin")
      user.update!(deactivated_at: Time.current)
    end
    StaffAbility.new(StaffUser.includes(ParityStaff.assignment_includes).find(user.id))
  end

  # Ids are recorded as slugs so the golden file doesn't depend on sequence values.
  def names(value, model = Branch)
    return value unless value.is_a?(Array)

    value.map { |id| model.find_by(id: id)&.slug || id }.sort
  end

  def branch_variants
    { "guam" => guam.id, "saipan" => saipan.id, "nil" => nil }
  end

  def store_variants
    { "store_a" => store_a.id, "store_b" => store_b.id, "nil" => nil }
  end

  # The legacy public API, method by method.
  def answers(ability)
    out = {}
    %i[
      active? super_admin? hr_manager? global_hr_manager? marketing? branch_manager? rewards_ops?
      all_stores_rewards_ops? manage_staff? view_audit_logs? manage_site_settings? manage_media_assets?
      manage_history_milestones? manage_contact_desks? manage_all_contact_desks? manage_leadership_profiles?
      manage_brands? manage_promotions? manage_reward_qr_batches? manage_events? manage_branches?
      manage_all_branches? manage_global_announcements? manage_all_inquiries? access_jobs_admin?
      access_templates_admin? manage_global_application_templates? access_applications_admin?
    ].each { |m| out[m.to_s] = ParityStaff.call(ability, m) }

    %i[hr_branch_ids managed_branch_ids pickup_store_ids contact_desk_branch_ids accessible_job_branch_ids accessible_hr_branch_ids]
      .each { |m| out[m.to_s] = names(ParityStaff.call(ability, m), m == :pickup_store_ids ? PickupStore : Branch) }

    out["permitted_sections"] = ParityStaff.call(ability, :permitted_sections).then { |s| s.is_a?(Array) ? s.sort : s }

    branch_variants.each do |label, id|
      out["manage_contact_desk_branch?(#{label})"] = ParityStaff.call(ability, :manage_contact_desk_branch?, id)
      out["manage_branch?(#{label})"] = ParityStaff.call(ability, :manage_branch?, id)
      out["manage_announcements?(#{label})"] = ParityStaff.call(ability, :manage_announcements?, branch_id: id)
      out["manage_inquiries?(#{label})"] = ParityStaff.call(ability, :manage_inquiries?, branch_id: id)
      out["manage_jobs?(#{label})"] = ParityStaff.call(ability, :manage_jobs?, branch_id: id)
      out["manage_application_templates?(#{label})"] = ParityStaff.call(ability, :manage_application_templates?, branch_id: id)
      out["view_applications?(#{label})"] = ParityStaff.call(ability, :view_applications?, branch_id: id)
    end
    out["manage_announcements?(any)"] = ParityStaff.call(ability, :manage_announcements?)
    out["manage_inquiries?(any)"] = ParityStaff.call(ability, :manage_inquiries?)
    out["manage_inquiry?(guam)"] = ParityStaff.call(ability, :manage_inquiry?, guam_inquiry)
    out["manage_inquiry?(saipan)"] = ParityStaff.call(ability, :manage_inquiry?, saipan_inquiry)
    out["manage_inquiry?(nil)"] = ParityStaff.call(ability, :manage_inquiry?, nil)
    store_variants.each do |label, id|
      out["fulfill_redemptions?(#{label})"] = ParityStaff.call(ability, :fulfill_redemptions?, pickup_store_id: id)
    end
    out
  end

  if ENV["RBAC_PARITY_RECORD"] == "1"
    it "records the golden method answers" do
      golden = UNIT_PERSONAS.index_with do |persona|
        connection = ActiveRecord::Base.connection
        connection.begin_transaction(joinable: false, _lazy: false)
        answers(build(persona))
      ensure
        connection.rollback_transaction
      end
      FileUtils.mkdir_p(GOLDEN_UNIT_PATH.dirname)
      File.write(GOLDEN_UNIT_PATH, JSON.pretty_generate(golden) + "\n")
    end
  else
    golden = JSON.parse(File.read(GOLDEN_UNIT_PATH))

    UNIT_PERSONAS.each do |persona|
      it "answers every legacy StaffAbility method as before for #{persona}" do
        actual = JSON.parse(answers(build(persona)).to_json)
        expected = ParityStaff.expected_unit_answers(persona, golden.fetch(persona))
        mismatches = expected.keys.union(actual.keys).filter_map do |key|
          next if expected[key] == actual[key]

          "#{key}: expected #{expected[key].inspect}, got #{actual[key].inspect}"
        end
        expect(mismatches).to be_empty, "#{persona} unit parity mismatches:\n#{mismatches.join("\n")}"
      end
    end
  end
end
