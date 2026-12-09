require "rails_helper"

# Spec §3a: the last-active-Owner rule is a service-level invariant (an HTTP request can't reach
# it: the actor is an Owner and can't target themselves), and every Owner-only action re-checks
# the actor inside the advisory lock.
RSpec.describe StaffAccessAdmin do
  let(:owner_role) { StaffRoleDefaults.owner_role }

  describe ".with_owner_invariant (last active Owner, 422)" do
    it "rolls back removing the only active Owner's assignment" do
      owner = staff_with_roles!("owner")
      inputs = described_class.parse_assignments([ { role_slug: "read-only" } ])

      expect do
        described_class.with_owner_invariant { described_class.replace_assignments!(owner, inputs) }
      end.to raise_error(StaffAccessAdmin::LastOwner) { |e| expect(e.code).to eq("last_owner") }

      expect(owner.reload.active_owner?).to be(true)
    end

    it "rolls back deactivating the only active Owner" do
      owner = staff_with_roles!("owner")
      expect { described_class.with_owner_invariant { owner.deactivate! } }.to raise_error(StaffAccessAdmin::LastOwner)
      expect(owner.reload.deactivated?).to be(false)
    end

    it "counts only bound, active, all-scope Owners (a pending invite is not an active Owner)" do
      owner = staff_with_roles!("owner")
      staff_with_roles!("owner", bound: false)
      staff_with_roles!("owner", deactivated: true)
      expect(StaffUser.active_owners.pluck(:id)).to eq([ owner.id ])
      expect { described_class.with_owner_invariant { owner.deactivate! } }.to raise_error(StaffAccessAdmin::LastOwner)
    end

    it "allows the change while another active Owner remains" do
      owner = staff_with_roles!("owner")
      staff_with_roles!("owner")
      described_class.with_owner_invariant { owner.deactivate! }
      expect(owner.reload.deactivated?).to be(true)
      expect(StaffUser.active_owners.count).to eq(1)
    end
  end

  describe ".as_owner" do
    it "refuses an actor who is not an active Owner when re-checked inside the lock (403)" do
      [ staff_with_roles!("read-only"), staff_with_roles!("owner", deactivated: true), staff_with_roles!("owner", bound: false) ].each do |actor|
        expect { described_class.as_owner(actor.id) { raise "must not run" } }
          .to raise_error(StaffAccessAdmin::Forbidden) { |e| expect(e.code).to eq("owner_required") }
      end
    end

    it "refuses self-changes with 403 before the last-Owner invariant could answer 422" do
      owner = staff_with_roles!("owner")
      expect do
        described_class.as_owner(owner.id) do |actor|
          described_class.refuse_self!(actor, owner, "change the roles on")
          described_class.replace_assignments!(owner, [])
        end
      end.to raise_error(StaffAccessAdmin::Forbidden) { |e| expect(e.code).to eq("cannot_change_own_access") }
    end
  end

  describe ".parse_assignments refusals (422)" do
    let!(:branch) { Branch.create!(slug: "svc-guam", name: "Svc Guam", territory_code: "GU", timezone: "Pacific/Guam") }
    let!(:store) { PickupStore.create!(slug: "svc-store", name: "Svc Store", village: "Tamuning") }

    it "refuses Owner with a scope, a branch and a store at once, unknown roles and duplicates" do
      {
        [ { role_slug: "owner", branch_id: branch.id } ] => "owner_scope_invalid",
        [ { role_slug: "owner", pickup_store_id: store.id } ] => "owner_scope_invalid",
        [ { role_slug: "hr", branch_id: branch.id, pickup_store_id: store.id } ] => "assignment_scope_invalid",
        [ { role_slug: "no-such-role" } ] => "unknown_role",
        [ { role_slug: "hr" }, { role_slug: "hr" } ] => "duplicate_assignment",
        [ { role_slug: "hr", branch_id: 0 } ] => "assignment_scope_invalid"
      }.each do |raw, code|
        expect { described_class.parse_assignments(raw) }
          .to raise_error(StaffAccessAdmin::Invalid) { |e| expect(e.code).to eq(code) }
      end
    end

    it "needs at least one role for an active person but lets a deactivated person have none" do
      active = staff_with_roles!("hr")
      expect { described_class.replace_assignments!(active, []) }
        .to raise_error(StaffAccessAdmin::Invalid) { |e| expect(e.code).to eq("role_assignments_required") }

      deactivated = staff_with_roles!("hr", deactivated: true)
      described_class.replace_assignments!(deactivated, [])
      expect(deactivated.reload.staff_role_assignments).to be_empty
    end
  end
end
