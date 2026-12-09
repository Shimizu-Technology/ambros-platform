require "rails_helper"
require Rails.root.join("db/migrate/20261210110000_create_configurable_staff_roles")
require Rails.root.join("db/migrate/20261210110001_drop_legacy_staff_assignment_role")

# p2.09 migration on a database that already has staff (the preview Neon DB has real rows): the
# five legacy roles map onto the seeded built-ins with the same scope, re-running the seed is a
# no-op, and the whole thing rolls back. DDL is transactional in PostgreSQL, so the example's
# transaction restores the schema afterwards.
RSpec.describe CreateConfigurableStaffRoles do
  def migrate(klass, direction)
    ActiveRecord::Migration.suppress_messages { klass.new.migrate(direction) }
  end

  def sql(statement, *binds)
    ActiveRecord::Base.connection.execute(ActiveRecord::Base.sanitize_sql_array([ statement, *binds ]))
  end

  def value(statement, *binds)
    ActiveRecord::Base.connection.select_value(ActiveRecord::Base.sanitize_sql_array([ statement, *binds ]))
  end

  def rows(statement)
    ActiveRecord::Base.connection.select_rows(statement)
  end

  let!(:branch) { Branch.create!(slug: "mig-guam", name: "Mig Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:store) { PickupStore.create!(slug: "mig-store", name: "Mig Store", village: "Tamuning") }

  def staff!(tag)
    value("INSERT INTO staff_users (email, full_name, clerk_user_id, created_at, updated_at) VALUES (?, ?, ?, NOW(), NOW()) RETURNING id",
          "mig-#{tag}@example.test", "Synthetic #{tag}", "user_mig_#{tag}")
  end

  def legacy!(user_id, role, branch_id: nil, pickup_store_id: nil)
    sql("INSERT INTO staff_role_assignments (staff_user_id, role, branch_id, pickup_store_id, created_at, updated_at) VALUES (?, ?, ?, ?, NOW(), NOW())",
        user_id, role, branch_id, pickup_store_id)
  end

  after { ActiveRecord::Base.descendants.each(&:reset_column_information) }

  it "maps every legacy role onto the built-ins with the same scope, then rolls back cleanly" do
    migrate(DropLegacyStaffAssignmentRole, :down)
    migrate(described_class, :down)
    ActiveRecord::Base.descendants.each(&:reset_column_information)

    owner = staff!("owner")
    hr_all = staff!("hr-all")
    hr_branch = staff!("hr-branch")
    marketing = staff!("marketing")
    manager = staff!("manager")
    pickup_all = staff!("pickup-all")
    pickup_store = staff!("pickup-store")
    legacy!(owner, "super_admin")
    legacy!(hr_all, "hr_manager")
    legacy!(hr_branch, "hr_manager", branch_id: branch.id)
    legacy!(marketing, "marketing")
    legacy!(manager, "branch_manager", branch_id: branch.id)
    legacy!(pickup_all, "rewards_ops")
    legacy!(pickup_store, "rewards_ops", pickup_store_id: store.id)
    legacy_rows = rows("SELECT staff_user_id, role, branch_id, pickup_store_id FROM staff_role_assignments")
                  .map { |user_id, role, branch_id, store_id| [ user_id.to_i, role, branch_id&.to_i, store_id&.to_i ] }

    migrate(described_class, :up)
    migrate(DropLegacyStaffAssignmentRole, :up)

    mapped = rows(<<~SQL).map { |user_id, slug, branch_id, store_id| [ user_id.to_i, slug, branch_id&.to_i, store_id&.to_i ] }
      SELECT a.staff_user_id, r.slug, a.branch_id, a.pickup_store_id
      FROM staff_role_assignments a JOIN staff_roles r ON r.id = a.staff_role_id
      ORDER BY a.staff_user_id, r.slug
    SQL
    expect(mapped).to contain_exactly(
      [ owner, "owner", nil, nil ],
      [ hr_all, "hr", nil, nil ],
      [ hr_branch, "hr", branch.id, nil ],
      [ marketing, "ambros-site-editor", nil, nil ],
      [ marketing, "current-guam-marketing", nil, nil ],
      [ marketing, "inquiries-desk", nil, nil ],
      [ manager, "island-manager", branch.id, nil ],
      [ pickup_all, "pickup-staff", nil, nil ],
      [ pickup_store, "pickup-staff", nil, store.id ]
    )
    expect(value("SELECT COUNT(*) FROM staff_roles WHERE built_in").to_i).to eq(8)
    expect(value("SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'staff_role_assignments' AND column_name = 'role'").to_i).to eq(0)

    migrate(DropLegacyStaffAssignmentRole, :down)
    migrate(described_class, :down)
    restored = rows("SELECT staff_user_id, role, branch_id, pickup_store_id FROM staff_role_assignments ORDER BY staff_user_id, role")
               .map { |user_id, role, branch_id, store_id| [ user_id.to_i, role, branch_id&.to_i, store_id&.to_i ] }
    expect(restored).to match_array(legacy_rows)

    migrate(described_class, :up)
    migrate(DropLegacyStaffAssignmentRole, :up)
  end

  it "seeds the built-ins idempotently by slug and never overwrites an edited built-in" do
    role = StaffRole.find_by!(slug: "read-only")
    role.update!(description: "Edited by an Owner")
    migration = described_class.new
    ActiveRecord::Migration.suppress_messages { migration.send(:seed_built_in_roles) }
    StaffRoleDefaults.ensure_seeded!

    expect(StaffRole.where(built_in: true).count).to eq(8)
    expect(role.reload.description).to eq("Edited by an Owner")
  end

  it "refuses to roll back when an assignment can't be expressed with the legacy roles" do
    user = StaffUser.create!(email: "mig-custom@example.test", full_name: "Synthetic Custom")
    user.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("read-only"))

    migrate(DropLegacyStaffAssignmentRole, :down)
    expect { migrate(described_class, :down) }.to raise_error(ActiveRecord::IrreversibleMigration, /can't be expressed/)
  end

  it "refuses to roll back when an assigned built-in's permissions were edited" do
    hr = StaffRoleDefaults.role!("hr")
    user = StaffUser.create!(email: "mig-hr@example.test", full_name: "Synthetic HR")
    user.staff_role_assignments.create!(staff_role: hr)
    hr.staff_role_permissions.find_by!(permission_key: "careers.applications").destroy!

    migrate(DropLegacyStaffAssignmentRole, :down)
    expect { migrate(described_class, :down) }.to raise_error(ActiveRecord::IrreversibleMigration, /hr have edited permissions/)
  end
end
