# The staff permission catalog (spec §3a). Permissions live here, in code, never in the database:
# staff_role_permissions rows only pick keys and levels from this list.
#
# Each permission has an area, a plain-language label, a scope type and the levels it allows:
# - scope `global`: only an all-scope assignment grants it;
# - scope `branch`: an all-scope assignment, or branch(B) for records whose branch_id = B;
# - scope `store`: an all-scope assignment, or store(S) for records whose pickup_store_id = S.
# `manage` implies `view` within the same assignment. `sensitive` permissions (and Owner) require
# two-step sign-in for the whole session.
class StaffPermissionCatalog
  Permission = Data.define(:key, :area, :label, :scope, :levels, :sensitive, :noun) do
    def allows_level?(level)
      levels.include?(level.to_s)
    end

    def global? = scope == "global"
    def branch? = scope == "branch"
    def store? = scope == "store"
  end

  AREAS = {
    "ambros" => "Ambros site",
    "media" => "Shared",
    "current" => "Current Guam",
    "careers" => "Careers and HR",
    "inquiries" => "Inquiries",
    "pickup" => "Rewards pickup",
    "admin" => "Admin"
  }.freeze

  LEVELS = %w[view manage].freeze
  BOTH = %w[view manage].freeze

  # key, area, label, scope, levels, sensitive, noun (used in plain-language summaries)
  DEFINITIONS = [
    [ "ambros.brands", "ambros", "Brands and brand categories", "global", BOTH, false, "Ambros brands" ],
    [ "ambros.history", "ambros", "History timeline", "global", BOTH, false, "the Ambros history timeline" ],
    [ "ambros.leadership", "ambros", "Leadership profiles", "global", BOTH, false, "Ambros leadership profiles" ],
    [ "ambros.community", "ambros", "Community initiatives", "global", BOTH, false, "Ambros community initiatives" ],
    [ "ambros.events", "ambros", "Ambros events", "global", BOTH, false, "Ambros events" ],
    [ "ambros.homepage", "ambros", "Homepage hero, mosaic, photos and copy", "global", BOTH, false, "the Ambros homepage" ],
    [ "ambros.announcements", "ambros", "Announcements", "branch", BOTH, false, "Ambros announcements" ],
    [ "ambros.contact_desks", "ambros", "Contact desks", "branch", BOTH, false, "Ambros contact desks" ],
    [ "ambros.branches", "ambros", "Branch profiles and hours", "branch", BOTH, false, "branch profiles and hours" ],
    [ "media.assets", "media", "Media library", "global", BOTH, false, "the media library" ],
    # Who may mark a photo cleared for the live site: "Ambros owns it", "We have permission" or
    # "Supplier approved". Anyone who can upload still can; their photos stay not cleared.
    [ "media.rights", "media", "Clear photos for the live site (rights and supplier approval)", "global", %w[manage], false,
      "photo clearance for the live site" ],
    [ "current.events", "current", "Current Guam events and HåfaPass picks", "global", BOTH, false, "Current Guam events" ],
    [ "current.promotions", "current", "Promotions and drops", "global", BOTH, false, "Current Guam promotions" ],
    [ "current.rewards_catalog", "current", "Rewards shop items and pickup stores", "global", BOTH, false, "the Rewards shop" ],
    # Sensitive since slice Q6: one batch can give out up to 5,000 cards (5 million points).
    [ "current.qr_batches", "current", "Rewards QR batches", "global", BOTH, true, "Rewards QR batches" ],
    [ "current.redemptions", "current", "Redemption oversight (cancel, no-show)", "global", BOTH, false, "Rewards redemptions" ],
    # Members (slice M1): look up one member by phone, member code or pickup code, and see their
    # points and pickups. Lookup only, never a list. Sensitive: it reads one person's history.
    [ "current.members", "current", "Look up a Rewards member's points and pickups", "global", %w[view], true,
      "Rewards members' points and pickups" ],
    # Slice M2: changes to one member, each its own permission and used together with
    # current.members (staff reach the member through a lookup). Sensitive, given one at a time.
    [ "current.member_points", "current", "Add or take away a Rewards member's points", "global", %w[manage], true,
      "Rewards members' points" ],
    [ "current.member_accounts", "current", "Pause, unpause or close a Rewards member's account", "global", %w[manage], true,
      "Rewards member accounts" ],
    # Download every member as a spreadsheet (member code, masked phone, consent, points). No
    # built-in role holds it, so only an Owner can until an Owner gives it to a role.
    [ "current.member_export", "current", "Download the list of all Rewards members", "global", %w[view], true,
      "the Rewards member list" ],
    # Slice N4: email campaigns to Rewards members. Both sensitive: they reach every member who
    # said yes, and the screen shows masked member codes. `view` sees campaigns and their reports,
    # `manage` writes, schedules, sends and stops them and imports lists. Approving is its own
    # permission so the person who writes a campaign isn't the one who approves it.
    [ "current.campaigns", "current", "Email campaigns to Rewards members", "global", BOTH, true,
      "email campaigns to Rewards members" ],
    [ "current.campaign_approvals", "current", "Approve email campaigns before they go out", "global", %w[manage], true,
      "email campaign approvals" ],
    [ "careers.jobs", "careers", "Job postings", "branch", BOTH, false, "job postings" ],
    [ "careers.templates", "careers", "Application form templates", "branch", BOTH, false, "application templates" ],
    [ "careers.applications", "careers", "Applicants and résumé downloads", "branch", BOTH, true, "applicants and résumés" ],
    [ "inquiries", "inquiries", "Customer inquiries", "branch", BOTH, false, "customer inquiries" ],
    [ "pickup.fulfill", "pickup", "Look up and fulfill pickups", "store", %w[manage], false, "Rewards pickups" ],
    [ "admin.site_settings", "admin", "Legal copy and compliance settings", "global", BOTH, true, "legal and compliance settings" ],
    [ "admin.audit_logs", "admin", "Activity log", "global", %w[view], true, "the activity log" ]
  ].freeze

  PERMISSIONS = DEFINITIONS.to_h do |key, area, label, scope, levels, sensitive, noun|
    [ key, Permission.new(key: key, area: area, label: label, scope: scope, levels: levels.freeze,
                          sensitive: sensitive, noun: noun) ]
  end.freeze

  class UnknownPermission < ArgumentError; end

  class << self
    def all
      PERMISSIONS.values
    end

    def keys
      PERMISSIONS.keys
    end

    def key?(key)
      PERMISSIONS.key?(key.to_s)
    end

    def fetch(key)
      PERMISSIONS.fetch(key.to_s) { raise UnknownPermission, "Unknown staff permission #{key.inspect}" }
    end

    def sensitive_keys
      all.select(&:sensitive).map(&:key)
    end

    def as_json_catalog
      {
        areas: AREAS.map { |slug, label| { slug: slug, label: label } },
        permissions: all.map do |permission|
          {
            key: permission.key,
            area: permission.area,
            label: permission.label,
            scope: permission.scope,
            levels: permission.levels,
            sensitive: permission.sensitive
          }
        end
      }
    end
  end
end
