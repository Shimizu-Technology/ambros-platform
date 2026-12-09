# p2.09 (spec §3a): staff access becomes permissions -> roles -> scoped assignments.
#
# - staff_roles / staff_role_permissions hold editable roles; the permission catalog itself lives
#   in code (StaffPermissionCatalog), never in the database.
# - staff_role_assignments gains staff_role_id (ON DELETE RESTRICT) and one scope CHECK that
#   replaces the five legacy role CHECKs. The legacy `role` strings are mapped onto the seeded
#   built-in roles here; the column itself is dropped by the next migration.
#
# Safe on a database with real staff rows: the built-ins are inserted idempotently by slug, every
# legacy row maps to exactly one or (marketing) three built-in assignments with the same scope, and
# the NOT NULL is only set once every row has a role.
class CreateConfigurableStaffRoles < ActiveRecord::Migration[8.1]
  # Frozen copy of the built-in defaults as of this migration (StaffRoleDefaults holds the live
  # copy used by "Reset to default"; a spec keeps the two equal).
  BUILT_IN_ROLES = [
    {
      slug: "owner", name: "Owner", is_owner: true,
      description: "Everything, plus staff, roles and assignments. Fixed.",
      permissions: {}
    },
    {
      slug: "ambros-site-editor", name: "Ambros site editor",
      description: "Edits the Ambros site: brands, history, leadership, community, events, homepage, announcements and contact desks, plus the media library.",
      permissions: {
        "ambros.brands" => "manage", "ambros.history" => "manage", "ambros.leadership" => "manage",
        "ambros.community" => "manage", "ambros.events" => "manage", "ambros.homepage" => "manage",
        "ambros.announcements" => "manage", "ambros.contact_desks" => "manage", "media.assets" => "manage"
      }
    },
    {
      slug: "current-guam-marketing", name: "Current Guam marketing",
      description: "Runs Current Guam: events, promotions, the rewards catalog, QR batches and redemption oversight, plus the media library.",
      permissions: {
        "current.events" => "manage", "current.promotions" => "manage", "current.rewards_catalog" => "manage",
        "current.qr_batches" => "manage", "current.redemptions" => "manage", "media.assets" => "manage"
      }
    },
    {
      slug: "hr", name: "HR",
      description: "Job postings, application templates and applicants. Can be limited to one branch.",
      permissions: { "careers.jobs" => "manage", "careers.templates" => "manage", "careers.applications" => "manage" }
    },
    {
      slug: "island-manager", name: "Island manager",
      description: "One island's branch profile and hours, announcements, contact desks, job postings and inquiries. Assign it per branch.",
      permissions: {
        "ambros.branches" => "manage", "ambros.announcements" => "manage", "ambros.contact_desks" => "manage",
        "careers.jobs" => "manage", "inquiries" => "manage"
      }
    },
    {
      slug: "inquiries-desk", name: "Inquiries desk",
      description: "Answers customer inquiries. Can be limited to one branch.",
      permissions: { "inquiries" => "manage" }
    },
    {
      slug: "pickup-staff", name: "Pickup staff",
      description: "Looks up and fulfills Rewards pickups. Assign it per store.",
      permissions: { "pickup.fulfill" => "manage" }
    },
    {
      slug: "read-only", name: "Read-only",
      description: "Can look at the Ambros site, Current Guam, media and job postings without changing anything. No applicants, inquiries, legal settings, audit logs or pickup.",
      permissions: {
        "ambros.brands" => "view", "ambros.history" => "view", "ambros.leadership" => "view",
        "ambros.community" => "view", "ambros.events" => "view", "ambros.homepage" => "view",
        "ambros.announcements" => "view", "ambros.contact_desks" => "view", "ambros.branches" => "view",
        "media.assets" => "view", "current.events" => "view", "current.promotions" => "view",
        "current.rewards_catalog" => "view", "current.qr_batches" => "view", "current.redemptions" => "view",
        "careers.jobs" => "view", "careers.templates" => "view"
      }
    }
  ].freeze

  # Legacy role -> built-in role slugs. Scope (branch_id / pickup_store_id) carries over unchanged.
  LEGACY_ROLE_MAP = {
    "super_admin" => %w[owner],
    "hr_manager" => %w[hr],
    "marketing" => %w[ambros-site-editor current-guam-marketing inquiries-desk],
    "branch_manager" => %w[island-manager],
    "rewards_ops" => %w[pickup-staff]
  }.freeze

  LEGACY_CHECKS = %w[
    staff_role_assignments_valid_role
    staff_role_assignments_branch_manager_scope
    staff_role_assignments_global_only_roles_scope
    staff_role_assignments_hr_manager_scope
    staff_role_assignments_rewards_ops_scope
  ].freeze

  def up
    create_table :staff_roles do |t|
      t.string :slug, null: false
      t.string :name, null: false
      t.text :description
      t.boolean :built_in, null: false, default: false
      t.boolean :is_owner, null: false, default: false
      t.timestamps
    end
    add_index :staff_roles, :slug, unique: true
    add_index :staff_roles, "LOWER(name)", unique: true, name: "index_staff_roles_on_lower_name"
    add_index :staff_roles, :is_owner, unique: true, where: "is_owner", name: "index_staff_roles_single_owner"
    add_check_constraint :staff_roles, "NOT is_owner OR built_in", name: "staff_roles_owner_is_built_in"
    add_check_constraint :staff_roles, "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'", name: "staff_roles_slug_format"
    add_check_constraint :staff_roles, "char_length(btrim(name)) BETWEEN 1 AND 80", name: "staff_roles_name_length"

    create_table :staff_role_permissions do |t|
      t.references :staff_role, null: false, foreign_key: { on_delete: :cascade }, index: false
      t.string :permission_key, null: false
      t.string :level, null: false
      t.timestamps
    end
    add_index :staff_role_permissions, %i[staff_role_id permission_key], unique: true,
                                                                         name: "index_staff_role_permissions_unique_key"
    add_check_constraint :staff_role_permissions, "level IN ('view', 'manage')", name: "staff_role_permissions_valid_level"

    install_role_triggers

    add_reference :staff_role_assignments, :staff_role, foreign_key: { on_delete: :restrict }, null: true

    # The legacy unique index is keyed on the role string, so it goes before marketing's extra
    # rows are added (one legacy row becomes three assignments with the same scope).
    LEGACY_CHECKS.each do |name|
      execute "ALTER TABLE public.staff_role_assignments DROP CONSTRAINT IF EXISTS #{name}"
    end
    remove_index :staff_role_assignments, name: "index_staff_role_assignments_unique_scope"

    seed_built_in_roles
    migrate_legacy_assignments

    change_column_null :staff_role_assignments, :role, true
    change_column_null :staff_role_assignments, :staff_role_id, false
    add_index :staff_role_assignments,
              "staff_user_id, staff_role_id, COALESCE(branch_id, 0), COALESCE(pickup_store_id, 0)",
              unique: true,
              name: "index_staff_role_assignments_unique_scope"
    add_check_constraint :staff_role_assignments,
                         "branch_id IS NULL OR pickup_store_id IS NULL",
                         name: "staff_role_assignments_single_scope"

    install_assignment_trigger
  end

  # Rolling back is only allowed when every assignment still means exactly one legacy role:
  # anything a five-role system can't express (custom roles, Read-only, an island-scoped site
  # editor, half of the marketing bundle) stops the rollback instead of being widened or dropped.
  def down
    unrepresentable = select_value(<<~SQL.squish).to_i
      SELECT COUNT(*) FROM public.staff_role_assignments a
      JOIN public.staff_roles r ON r.id = a.staff_role_id
      WHERE NOT (
        (r.slug = 'owner' AND a.branch_id IS NULL AND a.pickup_store_id IS NULL)
        OR (r.slug = 'hr' AND a.pickup_store_id IS NULL)
        OR (r.slug = 'island-manager' AND a.branch_id IS NOT NULL)
        OR (r.slug = 'pickup-staff' AND a.branch_id IS NULL)
        OR (r.slug IN ('ambros-site-editor', 'current-guam-marketing', 'inquiries-desk')
            AND a.branch_id IS NULL AND a.pickup_store_id IS NULL
            AND (SELECT COUNT(DISTINCT r2.slug) FROM public.staff_role_assignments a2
                 JOIN public.staff_roles r2 ON r2.id = a2.staff_role_id
                 WHERE a2.staff_user_id = a.staff_user_id AND a2.branch_id IS NULL AND a2.pickup_store_id IS NULL
                   AND r2.slug IN ('ambros-site-editor', 'current-guam-marketing', 'inquiries-desk')) = 3)
      )
    SQL
    if unrepresentable.positive?
      raise ActiveRecord::IrreversibleMigration,
            "#{unrepresentable} assignment(s) can't be expressed with the five legacy roles; remove them first."
    end

    # A built-in whose permissions were edited no longer means its legacy role: rolling back
    # would silently restore the legacy role's access (for example HR without applicants getting
    # applicants back), so an assigned, edited built-in stops the rollback too.
    edited = assigned_built_ins_with_edited_permissions
    if edited.any?
      raise ActiveRecord::IrreversibleMigration,
            "Assigned built-in role(s) #{edited.join(', ')} have edited permissions; reset them to default first."
    end

    execute "DROP TRIGGER IF EXISTS staff_role_assignments_owner_scope ON public.staff_role_assignments"
    execute "DROP FUNCTION IF EXISTS public.enforce_staff_owner_assignment_scope()"
    remove_check_constraint :staff_role_assignments, name: "staff_role_assignments_single_scope"
    remove_index :staff_role_assignments, name: "index_staff_role_assignments_unique_scope"

    # Collapse back to one legacy row per (person, legacy role, scope).
    execute <<~SQL
      UPDATE public.staff_role_assignments a
      SET role = CASE r.slug
        WHEN 'owner' THEN 'super_admin'
        WHEN 'hr' THEN 'hr_manager'
        WHEN 'island-manager' THEN 'branch_manager'
        WHEN 'pickup-staff' THEN 'rewards_ops'
        ELSE 'marketing'
      END
      FROM public.staff_roles r
      WHERE r.id = a.staff_role_id
    SQL
    execute <<~SQL
      DELETE FROM public.staff_role_assignments a
      USING public.staff_role_assignments b
      WHERE a.staff_user_id = b.staff_user_id
        AND a.role = b.role
        AND COALESCE(a.branch_id, 0) = COALESCE(b.branch_id, 0)
        AND COALESCE(a.pickup_store_id, 0) = COALESCE(b.pickup_store_id, 0)
        AND a.id > b.id
    SQL
    change_column_null :staff_role_assignments, :role, false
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

    remove_reference :staff_role_assignments, :staff_role, foreign_key: true
    execute "DROP TRIGGER IF EXISTS staff_role_permissions_not_on_owner ON public.staff_role_permissions"
    execute "DROP TRIGGER IF EXISTS staff_roles_identity_immutable ON public.staff_roles"
    execute "DROP FUNCTION IF EXISTS public.prevent_staff_owner_role_permissions()"
    execute "DROP FUNCTION IF EXISTS public.prevent_staff_role_identity_change()"
    drop_table :staff_role_permissions
    drop_table :staff_roles
  end

  private

  def assigned_built_ins_with_edited_permissions
    rows = select_rows(<<~SQL.squish)
      SELECT r.slug, p.permission_key, p.level FROM public.staff_roles r
      LEFT JOIN public.staff_role_permissions p ON p.staff_role_id = r.id
      WHERE r.built_in AND NOT r.is_owner
        AND EXISTS (SELECT 1 FROM public.staff_role_assignments a WHERE a.staff_role_id = r.id)
    SQL
    current = rows.group_by(&:first).transform_values { |list| list.filter_map { |_, key, level| [ key, level ] if key }.to_h }
    current.filter_map do |slug, levels|
      frozen = BUILT_IN_ROLES.find { |role| role[:slug] == slug }
      slug if frozen.nil? || frozen[:permissions] != levels
    end.sort
  end

  def seed_built_in_roles
    BUILT_IN_ROLES.each do |role|
      execute <<~SQL
        INSERT INTO public.staff_roles (slug, name, description, built_in, is_owner, created_at, updated_at)
        VALUES (#{quote(role[:slug])}, #{quote(role[:name])}, #{quote(role[:description])}, TRUE,
                #{role[:is_owner] ? 'TRUE' : 'FALSE'}, NOW(), NOW())
        ON CONFLICT (slug) DO NOTHING
      SQL
      role[:permissions].each do |key, level|
        execute <<~SQL
          INSERT INTO public.staff_role_permissions (staff_role_id, permission_key, level, created_at, updated_at)
          SELECT id, #{quote(key)}, #{quote(level)}, NOW(), NOW() FROM public.staff_roles WHERE slug = #{quote(role[:slug])}
          ON CONFLICT (staff_role_id, permission_key) DO NOTHING
        SQL
      end
    end
  end

  def migrate_legacy_assignments
    LEGACY_ROLE_MAP.each do |legacy_role, slugs|
      primary, *extra = slugs
      extra.each do |slug|
        execute <<~SQL
          INSERT INTO public.staff_role_assignments
            (staff_user_id, role, branch_id, pickup_store_id, staff_role_id, created_at, updated_at)
          SELECT a.staff_user_id, a.role, a.branch_id, a.pickup_store_id, r.id, a.created_at, NOW()
          FROM public.staff_role_assignments a
          CROSS JOIN public.staff_roles r
          WHERE a.role = #{quote(legacy_role)} AND a.staff_role_id IS NULL AND r.slug = #{quote(slug)}
        SQL
      end
      execute <<~SQL
        UPDATE public.staff_role_assignments a
        SET staff_role_id = r.id, updated_at = NOW()
        FROM public.staff_roles r
        WHERE a.role = #{quote(legacy_role)} AND a.staff_role_id IS NULL AND r.slug = #{quote(primary)}
      SQL
    end

    unmapped = select_value("SELECT COUNT(*) FROM public.staff_role_assignments WHERE staff_role_id IS NULL").to_i
    raise "#{unmapped} staff_role_assignments row(s) have no mapped role" if unmapped.positive?
  end

  def install_role_triggers
    execute <<~SQL
      CREATE FUNCTION public.prevent_staff_role_identity_change() RETURNS trigger
          LANGUAGE plpgsql
          SET search_path = pg_catalog, public, pg_temp
          AS $$
      BEGIN
        IF NEW.slug IS DISTINCT FROM OLD.slug THEN
          RAISE EXCEPTION 'staff_roles.slug is immutable' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.built_in IS DISTINCT FROM OLD.built_in OR NEW.is_owner IS DISTINCT FROM OLD.is_owner THEN
          RAISE EXCEPTION 'staff_roles.built_in and is_owner are immutable' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    SQL
    execute <<~SQL
      CREATE TRIGGER staff_roles_identity_immutable
      BEFORE UPDATE ON public.staff_roles
      FOR EACH ROW EXECUTE FUNCTION public.prevent_staff_role_identity_change();
    SQL

    execute <<~SQL
      CREATE FUNCTION public.prevent_staff_owner_role_permissions() RETURNS trigger
          LANGUAGE plpgsql
          SET search_path = pg_catalog, public, pg_temp
          AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.id = NEW.staff_role_id AND r.is_owner) THEN
          RAISE EXCEPTION 'The Owner role holds no permission rows' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    SQL
    execute <<~SQL
      CREATE TRIGGER staff_role_permissions_not_on_owner
      BEFORE INSERT OR UPDATE ON public.staff_role_permissions
      FOR EACH ROW EXECUTE FUNCTION public.prevent_staff_owner_role_permissions();
    SQL
  end

  def install_assignment_trigger
    execute <<~SQL
      CREATE FUNCTION public.enforce_staff_owner_assignment_scope() RETURNS trigger
          LANGUAGE plpgsql
          SET search_path = pg_catalog, public, pg_temp
          AS $$
      BEGIN
        IF (NEW.branch_id IS NOT NULL OR NEW.pickup_store_id IS NOT NULL)
           AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.id = NEW.staff_role_id AND r.is_owner) THEN
          RAISE EXCEPTION 'The Owner role can only be assigned with all-scope' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    SQL
    execute <<~SQL
      CREATE TRIGGER staff_role_assignments_owner_scope
      BEFORE INSERT OR UPDATE ON public.staff_role_assignments
      FOR EACH ROW EXECUTE FUNCTION public.enforce_staff_owner_assignment_scope();
    SQL
  end
end
