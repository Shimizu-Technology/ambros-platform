require "rails_helper"
require Rails.root.join("db/migrate/20261210110000_create_configurable_staff_roles")
require Rails.root.join("db/migrate/20261211050000_grant_media_rights_to_marketing")

# Spec §3a: fail-closed scope matrix, per-assignment (never merged) evaluation, Owner, MFA.
RSpec.describe StaffAbility, "configurable roles" do
  let!(:guam) { Branch.create!(slug: "matrix-guam", name: "Matrix Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "matrix-saipan", name: "Matrix Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:store_a) { PickupStore.create!(slug: "matrix-store-a", name: "Matrix Store A", village: "Tamuning") }
  let!(:store_b) { PickupStore.create!(slug: "matrix-store-b", name: "Matrix Store B", village: "Dededo") }

  # One role holding a global, a branch and a store permission, so a single assignment can be
  # asked every cell of the matrix.
  let!(:mixed_role) do
    custom_role!("Matrix mixed", "media.assets" => "manage", "inquiries" => "manage", "pickup.fulfill" => "manage")
  end

  def ability_with(scope)
    ability_for(staff_with_roles!([ mixed_role, scope ]))
  end

  describe "fail-closed scope matrix (every cell)" do
    # [scope label, scope, expectations: global, branch=guam, branch=saipan, branch=NULL, store=A, store=B, store=NULL]
    {
      "all" => [ {}, [ true, true, true, true, true, true, true ] ],
      "branch(Guam)" => [ :guam, [ false, true, false, false, false, false, false ] ],
      "store(A)" => [ :store_a, [ false, false, false, false, true, false, false ] ]
    }.each do |label, (scope_ref, expected)|
      it "#{label}: global / branch match / other branch / NULL branch / store match / other store / NULL store" do
        scope =
          case scope_ref
          when :guam then { branch: guam }
          when :store_a then { store: store_a }
          else {}
          end
        ability = ability_with(scope)
        actual = [
          ability.can?("media.assets", :manage),
          ability.can?("inquiries", :manage, branch_id: guam.id),
          ability.can?("inquiries", :manage, branch_id: saipan.id),
          ability.can?("inquiries", :manage, branch_id: nil),
          ability.can?("pickup.fulfill", :manage, pickup_store_id: store_a.id),
          ability.can?("pickup.fulfill", :manage, pickup_store_id: store_b.id),
          ability.can?("pickup.fulfill", :manage, pickup_store_id: nil)
        ]
        expect(actual).to eq(expected)
      end
    end

    it "a branch scope never grants a store permission even when the record has no store, and vice versa" do
      branch_scoped = ability_with(branch: guam)
      expect(branch_scoped.can?("pickup.fulfill", :manage, branch_id: guam.id, pickup_store_id: store_a.id)).to be(false)
      store_scoped = ability_with(store: store_a)
      expect(store_scoped.can?("inquiries", :manage, branch_id: guam.id, pickup_store_id: store_a.id)).to be(false)
    end

    it "reports view and manage scopes separately per key" do
      ability = ability_with(branch: guam)
      summary = ability.permissions_summary
      expect(summary.keys).to contain_exactly("inquiries")
      expect(summary["inquiries"][:manage].as_json).to eq(all: false, branch_ids: [ guam.id ], pickup_store_ids: [])
      expect(summary["inquiries"][:view].as_json).to eq(all: false, branch_ids: [ guam.id ], pickup_store_ids: [])
    end
  end

  describe "levels" do
    it "manage implies view within one assignment; view never implies manage" do
      viewer = ability_for(staff_with_roles!(custom_role!("Viewer", "ambros.brands" => "view")))
      manager = ability_for(staff_with_roles!(custom_role!("Manager", "ambros.brands" => "manage")))
      expect(viewer.can?("ambros.brands", :view)).to be(true)
      expect(viewer.can?("ambros.brands", :manage)).to be(false)
      expect(manager.can?("ambros.brands", :view)).to be(true)
      expect(manager.can?("ambros.brands", :manage)).to be(true)
    end

    it "raises on an unknown permission or level instead of guessing" do
      ability = ability_for(staff_with_roles!("owner"))
      expect { ability.can?("nope.unknown", :view) }.to raise_error(StaffPermissionCatalog::UnknownPermission)
      expect { ability.can?("ambros.brands", :admin) }.to raise_error(ArgumentError)
    end
  end

  describe "per-assignment evaluation (never merged)" do
    it "Read-only (all, with inquiries view added) + Inquiries desk (Saipan): manage Saipan, view only elsewhere" do
      read_only = StaffRoleDefaults.role!("read-only")
      read_only.staff_role_permissions.create!(permission_key: "inquiries", level: "view")
      ability = ability_for(staff_with_roles!("read-only", [ "inquiries-desk", { branch: saipan } ]))

      expect(ability.can?("inquiries", :manage, branch_id: saipan.id)).to be(true)
      expect(ability.can?("inquiries", :view, branch_id: guam.id)).to be(true)
      expect(ability.can?("inquiries", :manage, branch_id: guam.id)).to be(false)
      expect(ability.can?("inquiries", :manage, branch_id: nil)).to be(false)
      expect(ability.scope("inquiries", :manage).as_json).to eq(all: false, branch_ids: [ saipan.id ], pickup_store_ids: [])
      expect(ability.scope("inquiries", :view).all).to be(true)
    end

    it "default Read-only holds no inquiries, so the Saipan desk sees Saipan only" do
      ability = ability_for(staff_with_roles!("read-only", [ "inquiries-desk", { branch: saipan } ]))
      expect(ability.can?("inquiries", :manage, branch_id: saipan.id)).to be(true)
      expect(ability.can?("inquiries", :view, branch_id: guam.id)).to be(false)
    end

    it "never combines one assignment's level with another assignment's scope" do
      # manage at Guam only + view everywhere must not become manage everywhere.
      ability = ability_for(staff_with_roles!([ "island-manager", { branch: guam } ], "read-only"))
      expect(ability.can?("ambros.branches", :manage, branch_id: guam.id)).to be(true)
      expect(ability.can?("ambros.branches", :manage, branch_id: saipan.id)).to be(false)
      expect(ability.can?("ambros.branches", :view, branch_id: saipan.id)).to be(true)
      expect(ability.can?("ambros.branches", :manage, branch_id: nil)).to be(false)
    end
  end

  describe "Owner" do
    it "holds every permission at every scope and the Owner-only actions" do
      ability = ability_for(staff_with_roles!("owner"))
      expect(ability.owner?).to be(true)
      StaffPermissionCatalog.all.each do |permission|
        expect(ability.can?(permission.key, :view, branch_id: nil, pickup_store_id: nil)).to be(true)
        expect(ability.can?(permission.key, :manage, branch_id: saipan.id, pickup_store_id: store_b.id)).to be(true)
      end
      expect(ability.permitted_sections).to include("staff", "roles", "homepage", "site_settings", "audit_logs")
    end

    it "fails closed for an Owner assignment with a scope (rejected by the database; checked in memory too)" do
      owner = StaffRoleDefaults.owner_role
      scoped = StaffRoleAssignment.new(staff_role: owner, branch_id: guam.id)
      ability = described_class.new(nil, assignments: [ scoped ], active: true)
      expect(ability.owner?).to be(false)
      expect(ability.can?("ambros.brands", :view)).to be(false)
      expect(ability.mfa_required?).to be(false)
    end

    it "gives a deactivated person nothing" do
      ability = ability_for(staff_with_roles!("owner", deactivated: true))
      expect(ability.owner?).to be(false)
      expect(ability.can?("ambros.brands", :view)).to be(false)
      expect(ability.permitted_sections).to eq([])
    end
  end

  describe "MFA trigger (effective access after scope, switch on)" do
    before { require_staff_mfa! }

    it "is required for Owner and for any sensitive permission at view or manage" do
      expect(ability_for(staff_with_roles!("owner")).mfa_required?).to be(true)
      # Slice Q6: QR batches are sensitive (one batch can give out 5 million points).
      expect(ability_for(staff_with_roles!("current-guam-marketing")).mfa_required?).to be(true)
      expect(ability_for(staff_with_roles!("hr")).mfa_required?).to be(true)
      expect(ability_for(staff_with_roles!([ "island-manager", { branch: guam } ])).mfa_required?).to be(true)
      view_only = custom_role!("Applicant viewer", "careers.applications" => "view")
      expect(ability_for(staff_with_roles!([ view_only, { branch: guam } ])).mfa_required?).to be(true)
      audit_viewer = custom_role!("Audit viewer", "admin.audit_logs" => "view")
      expect(ability_for(staff_with_roles!(audit_viewer)).mfa_required?).to be(true)
    end

    it "is not required when the scope drops every sensitive permission, or nothing is sensitive" do
      expect(ability_for(staff_with_roles!([ "hr", { store: store_a } ])).mfa_required?).to be(false)
      expect(ability_for(staff_with_roles!("ambros-site-editor", "read-only")).mfa_required?).to be(false)
    end
  end

  describe "built-in defaults" do
    let(:roles) { StaffRoleDefaults::BY_SLUG }

    it "match the frozen copy the migration seeded, and the legacy map matches the spec helper" do
      with_later_additions = CreateConfigurableStaffRoles::BUILT_IN_ROLES.map do |role|
        added = StaffRoleDefaults::ADDED_SINCE_SEED.fetch(role[:slug], {})
        removed = StaffRoleDefaults::REMOVED_SINCE_SEED.fetch(role[:slug], [])
        next role if added.empty? && removed.empty?

        role.merge(permissions: role[:permissions].merge(added).except(*removed))
      end
      # The permission additions also changed the two public-facing role descriptions.
      with_later_additions.each do |role|
        next unless StaffRoleDefaults::REVIEW_ACCESS.key?(role[:slug])

        role[:description] = roles.fetch(role[:slug])[:description]
      end
      expect(StaffRoleDefaults::ROLES).to eq(with_later_additions)
      expect(roles["island-manager"][:description]).to include("applicants")
      expect(roles["current-guam-marketing"][:description]).to include("Approves member emails")
      # The media.rights data migration only touches a marketing role that still has its seeded set.
      seeded_marketing = CreateConfigurableStaffRoles::BUILT_IN_ROLES.find { |role| role[:slug] == "current-guam-marketing" }
      expect(GrantMediaRightsToMarketing::MARKETING_SEEDED_PERMISSIONS).to eq(seeded_marketing[:permissions])
      expect(LegacyStaffRoles::MAP).to eq(CreateConfigurableStaffRoles::LEGACY_ROLE_MAP)
    end

    it "keeps the spec's role shapes" do
      expect(roles["owner"][:permissions]).to eq({})
      expect(roles["ambros-site-editor"][:permissions]).not_to have_key("ambros.branches")
      expect(roles["ambros-site-editor"][:permissions]).to include("ambros.homepage" => "manage", "media.assets" => "manage")
      members_keys = %w[current.members current.member_points current.member_accounts]
      expect(roles["current-guam-marketing"][:permissions]).to include(
        "current.campaigns" => "view", "current.campaign_approvals" => "manage"
      )
      expect(roles["current-guam-marketing"][:permissions].keys)
        .to contain_exactly(*(StaffPermissionCatalog.all.select { |p| p.area == "current" }.map(&:key) - members_keys),
                            "media.assets", "media.rights")
      expect(roles["hr"][:permissions].keys).to contain_exactly("careers.jobs", "careers.templates", "careers.applications")
      expect(roles["island-manager"][:permissions]).to include("careers.applications" => "manage")
      expect(roles["inquiries-desk"][:permissions]).to eq("inquiries" => "manage")
      expect(roles["pickup-staff"][:permissions]).to eq("pickup.fulfill" => "manage")

      read_only = roles["read-only"][:permissions]
      expect(read_only.values.uniq).to eq([ "view" ])
      # Read-only gets every non-sensitive key that has a view level (media.rights is manage-only).
      expected_keys = StaffPermissionCatalog.all.reject { |p| p.sensitive || %w[inquiries pickup.fulfill].include?(p.key) }
                                            .select { |p| p.allows_level?("view") }.map(&:key)
      expect(read_only.keys).to match_array(expected_keys)
    end

    it "backfills unchanged defaults once and only rolls back the grants it inserted" do
      manager = StaffRoleDefaults.role!("island-manager")
      marketing = StaffRoleDefaults.role!("current-guam-marketing")
      manager.staff_role_permissions.find_by!(permission_key: "careers.applications").destroy!
      marketing.staff_role_permissions.find_by!(permission_key: "current.campaign_approvals").destroy!
      ids = StaffRoleDefaults.backfill_review_access!
      expect(ids.size).to eq(1)
      expect(manager.reload.permission_levels).to include("careers.applications" => "manage")
      expect(marketing.reload.permission_levels).not_to have_key("current.campaign_approvals")
      expect(StaffRoleDefaults.backfill_review_access!).to be_empty
      expect(StaffRoleDefaults.undo_review_access!(ids)).to eq(removed: ids, skipped: [])
      %w[granted removed].each do |action|
        log = AuditLog.find_by!(action: "staff_role.review_access_#{action}", target_id: manager.id.to_s)
        expect(log).to have_attributes(actor_staff_user_id: nil, actor_role: "system")
        expect(log.metadata_json).to include("role_slug" => manager.slug, "grant_ids" => ids)
      end
      expect(manager.reload.permission_levels).not_to have_key("careers.applications")
      expect(marketing.reload.permission_levels).to include("current.campaigns" => "view")
    end

    it "reports an Owner's replacement grants as skipped and refuses an empty undo" do
      role = StaffRoleDefaults.role!("island-manager")
      role.staff_role_permissions.find_by!(permission_key: "careers.applications").destroy!
      ids = StaffRoleDefaults.backfill_review_access!
      role.staff_role_permissions.where(id: ids).delete_all
      role.staff_role_permissions.create!(permission_key: "careers.applications", level: "manage")
      expect(StaffRoleDefaults.undo_review_access!(ids)).to eq(removed: [], skipped: ids)
      expect(role.reload.permission_levels).to include("careers.applications" => "manage")
      expect { StaffRoleDefaults.undo_review_access!([]) }.to raise_error(ArgumentError, /GRANT_IDS/)
    end

    it "every default level is allowed by the catalog" do
      StaffRoleDefaults::ROLES.each do |role|
        role[:permissions].each do |key, level|
          expect(StaffPermissionCatalog.fetch(key).allows_level?(level)).to be(true), "#{role[:slug]} #{key}=#{level}"
        end
      end
    end
  end

  describe "primary_role (audit actor_role)" do
    it "is the role slug with owner first" do
      user = staff_with_roles!("inquiries-desk", "owner")
      expect(user.primary_role).to eq("owner")
      expect(staff_with_roles!("hr", "read-only").primary_role).to eq("hr")
      expect(staff_with_roles!.primary_role).to eq("unassigned")
      custom = custom_role!("Slug check", "media.assets" => "view")
      expect(staff_with_roles!(custom).primary_role).to eq("custom-#{custom.id}")
    end
  end
end
