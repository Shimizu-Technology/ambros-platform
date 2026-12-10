# Owner-only staff security switches. One row, guarded the same way as site_settings
# (singleton_guard: unique and always true). Kept out of site_settings on purpose: a SiteSetting
# save triggers a public-site rebuild, and staff sign-in rules have nothing to do with the
# public site.
#
# require_staff_mfa starts off: two-step sign-in for Owners and sensitive access is a switch an
# Owner turns on from the Staff screen.
class CreateStaffSecuritySettings < ActiveRecord::Migration[8.1]
  def up
    create_table :staff_security_settings do |t|
      t.boolean :singleton_guard, null: false, default: true
      t.boolean :require_staff_mfa, null: false, default: false
      t.references :updated_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }

      t.timestamps
    end

    add_index :staff_security_settings, :singleton_guard, unique: true
    add_check_constraint :staff_security_settings,
                         "singleton_guard = true",
                         name: "staff_security_settings_singleton_guard_true"

    execute <<~SQL.squish
      INSERT INTO staff_security_settings (singleton_guard, require_staff_mfa, created_at, updated_at)
      VALUES (TRUE, FALSE, NOW(), NOW())
    SQL
  end

  def down
    drop_table :staff_security_settings
  end
end
