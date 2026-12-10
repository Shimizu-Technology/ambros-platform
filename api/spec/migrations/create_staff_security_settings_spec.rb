require "rails_helper"
require Rails.root.join("db/migrate/20261211020000_create_staff_security_settings")

# The switch ships off: the migration seeds the one row with require_staff_mfa = false, and the
# table only ever holds that one row (the site_settings singleton guard). DDL is transactional in
# PostgreSQL, so the example's transaction restores the schema afterwards.
RSpec.describe CreateStaffSecuritySettings do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  def connection
    ActiveRecord::Base.connection
  end

  after { StaffSecuritySetting.reset_column_information }

  it "seeds one row with two-step sign-in turned off, and rolls back cleanly" do
    migrate(:down)
    expect(connection.table_exists?(:staff_security_settings)).to be(false)

    migrate(:up)
    StaffSecuritySetting.reset_column_information
    expect(connection.select_rows("SELECT singleton_guard, require_staff_mfa FROM staff_security_settings"))
      .to eq([ [ true, false ] ])
    expect(StaffSecuritySetting.require_staff_mfa?).to be(false)
  end

  it "enforces the singleton and a NOT NULL switch in the database" do
    StaffSecuritySetting.ensure_defaults!
    expect { connection.transaction(requires_new: true) { connection.execute("INSERT INTO staff_security_settings (singleton_guard, created_at, updated_at) VALUES (TRUE, NOW(), NOW())") } }
      .to raise_error(ActiveRecord::RecordNotUnique)
    expect { connection.transaction(requires_new: true) { connection.execute("INSERT INTO staff_security_settings (singleton_guard, created_at, updated_at) VALUES (FALSE, NOW(), NOW())") } }
      .to raise_error(ActiveRecord::StatementInvalid, /singleton_guard_true/)
    expect { connection.transaction(requires_new: true) { connection.execute("UPDATE staff_security_settings SET require_staff_mfa = NULL") } }
      .to raise_error(ActiveRecord::NotNullViolation)
  end
end
