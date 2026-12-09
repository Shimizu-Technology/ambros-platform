# p2.09: the legacy role strings were mapped onto staff_role_id by CreateConfigurableStaffRoles
# and both parity specs pass against the mapped roles, so the old column goes. Rolling back
# re-adds it (nullable) and refills it from the mapped role, which the previous migration's down
# then turns back into the five-role constraints.
class DropLegacyStaffAssignmentRole < ActiveRecord::Migration[8.1]
  def up
    remove_column :staff_role_assignments, :role
  end

  def down
    add_column :staff_role_assignments, :role, :string
    execute <<~SQL
      UPDATE public.staff_role_assignments a
      SET role = CASE r.slug
        WHEN 'owner' THEN 'super_admin'
        WHEN 'hr' THEN 'hr_manager'
        WHEN 'island-manager' THEN 'branch_manager'
        WHEN 'pickup-staff' THEN 'rewards_ops'
        WHEN 'ambros-site-editor' THEN 'marketing'
        WHEN 'current-guam-marketing' THEN 'marketing'
        WHEN 'inquiries-desk' THEN 'marketing'
        ELSE NULL
      END
      FROM public.staff_roles r
      WHERE r.id = a.staff_role_id
    SQL
  end
end
