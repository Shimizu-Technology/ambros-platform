require "rails_helper"

RSpec.describe "PostgreSQL RBAC and immutability constraints", type: :model do
  let!(:branch) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:pickup_store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end
  let!(:staff_user) do
    StaffUser.create!(email: "constraint-test@example.test", full_name: "Constraint Tester")
  end

  def role_id(slug)
    StaffRoleDefaults.role!(slug).id
  end

  def insert_raw_role_assignment!(slug:, branch_id: nil, pickup_store_id: nil, staff_role_id: nil)
    ActiveRecord::Base.transaction(requires_new: true) do
      ActiveRecord::Base.connection.execute(
        ActiveRecord::Base.sanitize_sql_array([
          "INSERT INTO staff_role_assignments (staff_user_id, staff_role_id, branch_id, pickup_store_id, created_at, updated_at) " \
          "VALUES (?, ?, ?, ?, NOW(), NOW())",
          staff_user.id, staff_role_id || role_id(slug), branch_id, pickup_store_id
        ])
      )
    end
  end

  def raw_sql!(sql, *binds)
    ActiveRecord::Base.transaction(requires_new: true) do
      ActiveRecord::Base.connection.execute(ActiveRecord::Base.sanitize_sql_array([ sql, *binds ]))
    end
  end

  # Spec §3a: assignments carry one explicit scope (all, branch(B) or store(S)); the role FK is
  # ON DELETE RESTRICT; Owner is all-scope only; roles keep an immutable slug.
  describe "staff_role_assignments constraints" do
    it "requires a role and refuses an unknown role id" do
      expect { insert_raw_role_assignment!(slug: nil, staff_role_id: 0) }
        .to raise_error(ActiveRecord::InvalidForeignKey)
    end

    it "allows all, branch and store scopes but never a branch and a store at once" do
      expect { insert_raw_role_assignment!(slug: "hr") }.not_to raise_error
      expect { insert_raw_role_assignment!(slug: "hr", branch_id: branch.id) }.not_to raise_error
      expect { insert_raw_role_assignment!(slug: "pickup-staff", pickup_store_id: pickup_store.id) }.not_to raise_error
      expect { insert_raw_role_assignment!(slug: "island-manager", branch_id: branch.id, pickup_store_id: pickup_store.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_single_scope/)
    end

    it "keeps Owner all-scope only at the database layer" do
      expect { insert_raw_role_assignment!(slug: "owner", branch_id: branch.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /Owner role can only be assigned with all-scope/)
      expect { insert_raw_role_assignment!(slug: "owner", pickup_store_id: pickup_store.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /Owner role can only be assigned with all-scope/)
      expect { insert_raw_role_assignment!(slug: "owner") }.not_to raise_error
    end

    it "refuses the same role and scope twice for one person" do
      insert_raw_role_assignment!(slug: "hr", branch_id: branch.id)
      expect { insert_raw_role_assignment!(slug: "hr", branch_id: branch.id) }
        .to raise_error(ActiveRecord::RecordNotUnique)
    end

    it "restricts deleting a role that is still assigned" do
      custom = StaffRole.create!(name: "Constraint custom role")
      insert_raw_role_assignment!(slug: nil, staff_role_id: custom.id)
      expect { raw_sql!("DELETE FROM staff_roles WHERE id = ?", custom.id) }
        .to raise_error(ActiveRecord::InvalidForeignKey)
    end
  end

  describe "staff_roles and staff_role_permissions constraints" do
    it "allows at most one Owner role, and only a built-in one" do
      expect { raw_sql!("INSERT INTO staff_roles (slug, name, built_in, is_owner, created_at, updated_at) VALUES ('owner-two', 'Owner two', TRUE, TRUE, NOW(), NOW())") }
        .to raise_error(ActiveRecord::RecordNotUnique, /index_staff_roles_single_owner/)
      expect { raw_sql!("INSERT INTO staff_roles (slug, name, built_in, is_owner, created_at, updated_at) VALUES ('fake-owner', 'Fake owner', FALSE, TRUE, NOW(), NOW())") }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_roles_owner_is_built_in/)
    end

    it "keeps slug, built_in and is_owner immutable" do
      custom = StaffRole.create!(name: "Immutable slug role")
      expect(custom.slug).to eq("custom-#{custom.id}")
      expect { raw_sql!("UPDATE staff_roles SET slug = 'renamed' WHERE id = ?", custom.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /slug is immutable/)
      expect { raw_sql!("UPDATE staff_roles SET built_in = TRUE WHERE id = ?", custom.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /immutable/)
      expect { raw_sql!("UPDATE staff_roles SET is_owner = FALSE WHERE id = ?", role_id("owner")) }
        .to raise_error(ActiveRecord::StatementInvalid, /immutable/)
    end

    it "refuses permission rows on Owner and unknown levels" do
      expect { raw_sql!("INSERT INTO staff_role_permissions (staff_role_id, permission_key, level, created_at, updated_at) VALUES (?, 'inquiries', 'view', NOW(), NOW())", role_id("owner")) }
        .to raise_error(ActiveRecord::StatementInvalid, /Owner role holds no permission rows/)
      expect { raw_sql!("INSERT INTO staff_role_permissions (staff_role_id, permission_key, level, created_at, updated_at) VALUES (?, 'inquiries', 'admin', NOW(), NOW())", role_id("read-only")) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_permissions_valid_level/)
    end

    it "validates permission keys and levels against the code catalog" do
      role = StaffRole.create!(name: "Catalog check role")
      expect(role.staff_role_permissions.build(permission_key: "nope.unknown", level: "view")).not_to be_valid
      expect(role.staff_role_permissions.build(permission_key: "admin.audit_logs", level: "manage")).not_to be_valid
      expect(role.staff_role_permissions.build(permission_key: "pickup.fulfill", level: "view")).not_to be_valid
      expect(role.staff_role_permissions.build(permission_key: "pickup.fulfill", level: "manage")).to be_valid
    end
  end

  describe "audit_logs append-only PostgreSQL trigger & PII sanitization" do
    let!(:log) do
      AuditLog.record!(
        actor: staff_user,
        actor_role: "super_admin",
        action: "staff.invited",
        target_type: "StaffUser",
        target_id: staff_user.id,
        metadata: {
          roles: [ "marketing" ],
          email: "should-strip@example.test",
          phone_e164: "+16710001234",
          full_name: "Should Strip",
          nested: { birth_date: "1990-01-01", safe_note: "ok", leaked: "hidden@example.test" }
        }
      )
    end

    it "strips prohibited PII keys and redacts email-like values from metadata_json" do
      expect(log.metadata_json).to eq(
        "roles" => [ "marketing" ],
        "nested" => { "safe_note" => "ok", "leaked" => "[redacted]" }
      )
    end

    it "forbids UPDATE at the PostgreSQL trigger level" do
      expect do
        ActiveRecord::Base.connection.execute(
          "UPDATE audit_logs SET action = 'tampered' WHERE id = #{log.id}"
        )
      end.to raise_error(ActiveRecord::StatementInvalid, /audit_logs is append-only; UPDATE operations are forbidden/)
    end

    it "forbids DELETE at the PostgreSQL trigger level" do
      expect do
        ActiveRecord::Base.connection.execute(
          "DELETE FROM audit_logs WHERE id = #{log.id}"
        )
      end.to raise_error(ActiveRecord::StatementInvalid, /audit_logs is append-only; DELETE operations are forbidden/)
    end

    it "forbids TRUNCATE at the PostgreSQL trigger level" do
      expect do
        ActiveRecord::Base.connection.execute("TRUNCATE audit_logs")
      end.to raise_error(ActiveRecord::StatementInvalid, /audit_logs is append-only; TRUNCATE operations are forbidden/)
    end
  end

  describe "staff_users PII encryption at rest" do
    it "stores ciphertext in PostgreSQL rather than plaintext email or full_name" do
      row = ActiveRecord::Base.connection.select_one(
        ActiveRecord::Base.sanitize_sql_array([
          "SELECT email, full_name FROM staff_users WHERE id = ?",
          staff_user.id
        ])
      )

      expect(row["email"]).to be_present
      expect(row["email"]).not_to include("constraint-test@example.test")
      expect(row["full_name"]).to be_present
      expect(row["full_name"]).not_to include("Constraint Tester")

      # Deterministic downcased lookup and uniqueness still work seamlessly
      expect(StaffUser.find_by(email: "CONSTRAINT-TEST@EXAMPLE.TEST")).to eq(staff_user)
      duplicate = StaffUser.new(email: "Constraint-Test@Example.Test", full_name: "Duplicate")
      expect(duplicate).not_to be_valid
      expect(duplicate.errors[:email]).to be_present
    end
  end

  describe "platform_runtime_markers immutable environment trigger" do
    it "raises when attempting to UPDATE platform_environment in-place" do
      marker = PlatformRuntimeMarker.ensure!("test")

      expect do
        ActiveRecord::Base.connection.execute(
          "UPDATE platform_runtime_markers SET platform_environment = 'production' WHERE id = #{marker.id}"
        )
      end.to raise_error(ActiveRecord::StatementInvalid, /platform_runtime_markers\.platform_environment is immutable/)
    end

    it "raises when attempting to DELETE or TRUNCATE a production marker row" do
      PlatformRuntimeMarker.delete_all
      marker = PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          ActiveRecord::Base.connection.execute(
            "DELETE FROM platform_runtime_markers WHERE id = #{marker.id}"
          )
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /platform_runtime_markers row for production cannot be deleted/)

      expect do
        ActiveRecord::Base.transaction(requires_new: true) do
          ActiveRecord::Base.connection.execute("TRUNCATE platform_runtime_markers")
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /platform_runtime_markers cannot be truncated/)
    end
  end
end
