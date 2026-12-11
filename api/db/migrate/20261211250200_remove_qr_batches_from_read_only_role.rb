# Slice Q6: current.qr_batches becomes sensitive (one batch can now give out up to 5 million
# points), and the built-in "Read-only" role holds only non-sensitive permissions. This takes the
# QR batches view off that role. An Owner who wants someone to see QR batches gives them a role
# with it on the Roles screen (two-step sign-in then applies, like every sensitive permission).
class RemoveQrBatchesFromReadOnlyRole < ActiveRecord::Migration[8.1]
  READ_ONLY_SLUG = "read-only".freeze

  def up
    execute <<~SQL.squish
      DELETE FROM public.staff_role_permissions
      WHERE permission_key = 'current.qr_batches'
        AND staff_role_id IN (SELECT id FROM public.staff_roles WHERE slug = #{connection.quote(READ_ONLY_SLUG)} AND built_in)
    SQL
  end

  def down
    execute <<~SQL.squish
      INSERT INTO public.staff_role_permissions (staff_role_id, permission_key, level, created_at, updated_at)
      SELECT id, 'current.qr_batches', 'view', NOW(), NOW() FROM public.staff_roles
      WHERE slug = #{connection.quote(READ_ONLY_SLUG)} AND built_in
      ON CONFLICT (staff_role_id, permission_key) DO NOTHING
    SQL
  end
end
