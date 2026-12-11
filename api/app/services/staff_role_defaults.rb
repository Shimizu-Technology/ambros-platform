# The eight built-in staff roles (spec §3a) and their default permissions. Owners can edit the
# built-ins (except Owner) and "Reset to default" restores these values. Seeding is idempotent by
# slug: an existing built-in row (possibly edited) is never overwritten by a re-seed.
class StaffRoleDefaults
  OWNER_SLUG = "owner".freeze

  # The CreateConfigurableStaffRoles migration's frozen copy plus ADDED_SINCE_SEED (a spec keeps
  # them equal).
  ROLES = [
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
        "current.qr_batches" => "manage", "current.redemptions" => "manage", "media.assets" => "manage",
        "media.rights" => "manage"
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
        "current.rewards_catalog" => "view", "current.redemptions" => "view",
        "careers.jobs" => "view", "careers.templates" => "view"
      }
    }
  ].map(&:freeze).freeze

  # Permissions granted to a built-in after CreateConfigurableStaffRoles seeded it, with the
  # migration that adds them to databases where that role is still unedited.
  #   media.rights: GrantMediaRightsToMarketing. The marketing role is the marketing lead's
  #   role; the Owner holds everything already. No other built-in role may clear photos.
  ADDED_SINCE_SEED = {
    "current-guam-marketing" => { "media.rights" => "manage" }
  }.freeze

  # Permissions taken off a built-in since it was seeded, with the migration that removes them.
  #   current.qr_batches: RemoveQrBatchesFromReadOnlyRole (slice Q6). It became sensitive, and
  #   Read-only holds only non-sensitive permissions.
  REMOVED_SINCE_SEED = {
    "read-only" => %w[current.qr_batches]
  }.freeze

  BY_SLUG = ROLES.index_by { |role| role[:slug] }.freeze

  class << self
    def slugs
      BY_SLUG.keys
    end

    def definition(slug)
      BY_SLUG[slug.to_s]
    end

    # Inserts any missing built-in role (and, for a newly inserted role, its default permissions).
    def ensure_seeded!
      ROLES.each do |definition|
        next if StaffRole.exists?(slug: definition[:slug])

        StaffRole.transaction(requires_new: true) do
          role = StaffRole.create!(
            slug: definition[:slug], name: definition[:name], description: definition[:description],
            built_in: true, is_owner: definition[:is_owner] == true
          )
          definition[:permissions].each do |key, level|
            role.staff_role_permissions.create!(permission_key: key, level: level)
          end
        end
      rescue ActiveRecord::RecordNotUnique
        next
      end
    end

    def role!(slug)
      StaffRole.find_by(slug: slug.to_s) || (ensure_seeded! && StaffRole.find_by!(slug: slug.to_s))
    end

    def owner_role
      role!(OWNER_SLUG)
    end
  end
end
