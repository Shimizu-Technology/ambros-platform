class CreateStaffUsersAndRoleAssignments < ActiveRecord::Migration[8.1]
  def change
    create_table :staff_users do |t|
      t.string :clerk_user_id
      t.string :email, null: false
      t.string :full_name, null: false
      t.string :invite_token_digest
      t.datetime :invited_at
      t.references :invited_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.datetime :mfa_verified_at
      t.datetime :deactivated_at

      t.timestamps
    end

    add_index :staff_users, :clerk_user_id, unique: true
    add_index :staff_users, "LOWER(email)", unique: true, name: "index_staff_users_on_lower_email"
    add_check_constraint :staff_users, "email = LOWER(email)", name: "staff_users_email_lowercase"

    create_table :staff_role_assignments do |t|
      t.references :staff_user, null: false, foreign_key: { on_delete: :cascade }
      t.string :role, null: false
      t.references :branch, null: true, foreign_key: { on_delete: :restrict }
      t.references :pickup_store, null: true, foreign_key: { on_delete: :restrict }

      t.timestamps
    end

    add_index :staff_role_assignments,
              "staff_user_id, role, COALESCE(branch_id, 0), COALESCE(pickup_store_id, 0)",
              unique: true,
              name: "index_staff_role_assignments_unique_scope"

    add_check_constraint :staff_role_assignments,
                         "role IN ('super_admin', 'hr_manager', 'marketing', 'branch_manager', 'rewards_ops')",
                         name: "staff_role_assignments_valid_role"

    add_check_constraint :staff_role_assignments,
                         "role <> 'branch_manager' OR (branch_id IS NOT NULL AND pickup_store_id IS NULL)",
                         name: "staff_role_assignments_branch_manager_scope"

    add_check_constraint :staff_role_assignments,
                         "role NOT IN ('super_admin', 'marketing') OR (branch_id IS NULL AND pickup_store_id IS NULL)",
                         name: "staff_role_assignments_global_only_roles_scope"

    add_check_constraint :staff_role_assignments,
                         "role <> 'hr_manager' OR pickup_store_id IS NULL",
                         name: "staff_role_assignments_hr_manager_scope"

    add_check_constraint :staff_role_assignments,
                         "role <> 'rewards_ops' OR branch_id IS NULL",
                         name: "staff_role_assignments_rewards_ops_scope"
  end
end
