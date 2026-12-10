# media.rights (slice M1c): who may mark a photo cleared for the live site ("Ambros owns it", "We
# have permission", "Supplier approved"). The Owner holds it already. It joins the built-in
# "Current Guam marketing" role (the marketing lead's role), but only on databases where that role
# still has exactly the permissions it was seeded with. A role the Owner has edited is left alone;
# the Owner adds the permission on the Roles screen (or uses "Reset to default").
class GrantMediaRightsToMarketing < ActiveRecord::Migration[8.1]
  MARKETING_SLUG = "current-guam-marketing".freeze
  MARKETING_SEEDED_PERMISSIONS = {
    "current.events" => "manage", "current.promotions" => "manage", "current.rewards_catalog" => "manage",
    "current.qr_batches" => "manage", "current.redemptions" => "manage", "media.assets" => "manage"
  }.freeze

  def up
    role_id = select_value("SELECT id FROM public.staff_roles WHERE slug = #{quote(MARKETING_SLUG)} AND built_in")
    return if role_id.nil?

    current = select_rows(<<~SQL.squish).to_h
      SELECT permission_key, level FROM public.staff_role_permissions WHERE staff_role_id = #{role_id.to_i}
    SQL
    # Already granted (a re-run, or the role was seeded with it): nothing to do, nothing to report.
    return if current.key?("media.rights")

    if current != MARKETING_SEEDED_PERMISSIONS
      say "#{MARKETING_SLUG} was edited by an Owner; media.rights not added (grant it on the Roles screen)."
      return
    end

    execute <<~SQL
      INSERT INTO public.staff_role_permissions (staff_role_id, permission_key, level, created_at, updated_at)
      VALUES (#{role_id.to_i}, 'media.rights', 'manage', NOW(), NOW())
      ON CONFLICT (staff_role_id, permission_key) DO NOTHING
    SQL
  end

  # Removes media.rights from every role, including grants an Owner made by hand.
  def down
    execute "DELETE FROM public.staff_role_permissions WHERE permission_key = 'media.rights'"
  end

  private

  def quote(value)
    connection.quote(value)
  end
end
