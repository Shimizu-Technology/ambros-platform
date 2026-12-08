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

  def insert_raw_role_assignment!(role:, branch_id: nil, pickup_store_id: nil)
    ActiveRecord::Base.transaction(requires_new: true) do
      ActiveRecord::Base.connection.execute(
        ActiveRecord::Base.sanitize_sql_array([
          "INSERT INTO staff_role_assignments (staff_user_id, role, branch_id, pickup_store_id, created_at, updated_at) " \
          "VALUES (?, ?, ?, ?, NOW(), NOW())",
          staff_user.id, role, branch_id, pickup_store_id
        ])
      )
    end
  end

  describe "staff_role_assignments CHECK constraints" do
    it "rejects unknown roles at the database layer" do
      expect { insert_raw_role_assignment!(role: "owner") }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_valid_role/)
    end

    it "rejects branch_manager without branch_id" do
      expect { insert_raw_role_assignment!(role: "branch_manager", branch_id: nil) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_branch_manager_scope/)
    end

    it "rejects branch_manager with pickup_store_id" do
      expect { insert_raw_role_assignment!(role: "branch_manager", branch_id: branch.id, pickup_store_id: pickup_store.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_branch_manager_scope/)
    end

    it "rejects super_admin with branch_id or pickup_store_id" do
      expect { insert_raw_role_assignment!(role: "super_admin", branch_id: branch.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_global_only_roles_scope/)

      expect { insert_raw_role_assignment!(role: "super_admin", pickup_store_id: pickup_store.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_global_only_roles_scope/)
    end

    it "rejects marketing with branch_id or pickup_store_id" do
      expect { insert_raw_role_assignment!(role: "marketing", branch_id: branch.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_global_only_roles_scope/)

      expect { insert_raw_role_assignment!(role: "marketing", pickup_store_id: pickup_store.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_global_only_roles_scope/)
    end

    it "rejects hr_manager with pickup_store_id but allows global and branch-scoped hr_manager" do
      expect { insert_raw_role_assignment!(role: "hr_manager", pickup_store_id: pickup_store.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_hr_manager_scope/)

      expect { insert_raw_role_assignment!(role: "hr_manager", branch_id: nil) }.not_to raise_error
      expect { insert_raw_role_assignment!(role: "hr_manager", branch_id: branch.id) }.not_to raise_error
    end

    it "rejects rewards_ops with branch_id but allows all-stores and store-scoped rewards_ops" do
      expect { insert_raw_role_assignment!(role: "rewards_ops", branch_id: branch.id) }
        .to raise_error(ActiveRecord::StatementInvalid, /staff_role_assignments_rewards_ops_scope/)

      expect { insert_raw_role_assignment!(role: "rewards_ops", pickup_store_id: nil) }.not_to raise_error
      expect { insert_raw_role_assignment!(role: "rewards_ops", pickup_store_id: pickup_store.id) }.not_to raise_error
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
