# Staff authorization (spec §3a). Every admin check goes through #can?, which is true only when a
# single assignment both holds the permission at that level (manage implies view) and satisfies
# the target's scope. Permissions are never merged across assignments, and every cell the
# fail-closed matrix doesn't list is denied:
#
#                      | global key | branch key, record branch B | branch key, record branch NULL | store key, store S
#   all                |    yes     |            yes              |              yes               |        yes
#   branch(B)          |    no      |  only if B matches          |              no                |        no
#   store(S)           |    no      |            no               |              no                |  only if S matches
#
# Owner (an all-scope assignment of the is_owner role) holds everything.
#
# The named methods below are thin wrappers kept from the five-role code so callers (and the
# parity specs) stay readable. None of them checks a role name.
class StaffAbility
  LEVEL_RANK = { "view" => 1, "manage" => 2 }.freeze

  Grant = Data.define(:owner, :levels, :scope_kind, :branch_id, :pickup_store_id) do
    def allows_level?(key, rank)
      return true if owner

      (LEVEL_RANK[levels[key]] || 0) >= rank
    end

    # Does this grant's scope cover a permission of this type at all (ignoring the target)?
    def covers_type?(permission)
      return true if scope_kind == :all
      return scope_kind == :branch if permission.branch?
      return scope_kind == :store if permission.store?

      false
    end

    def covers_target?(permission, branch_id:, pickup_store_id:)
      return true if scope_kind == :all
      return scope_kind == :branch && self.branch_id == StaffAbility.strict_id(branch_id) if permission.branch?
      return scope_kind == :store && self.pickup_store_id == StaffAbility.strict_id(pickup_store_id) if permission.store?

      false
    end
  end

  # { all: true/false, branch_ids: [...], pickup_store_ids: [...] }
  ScopeSet = Data.define(:all, :branch_ids, :pickup_store_ids) do
    def any?
      all || branch_ids.any? || pickup_store_ids.any?
    end

    def as_json(*)
      { all: all, branch_ids: branch_ids, pickup_store_ids: pickup_store_ids }
    end
  end

  attr_reader :staff_user

  # Preview-as-role: an ability built from a role definition and a sample scope, held only in
  # memory. Nothing is saved and no request's current_ability changes.
  def self.for_role_preview(role, branch_id: nil, pickup_store_id: nil, mfa_enforced: nil)
    assignment = StaffRoleAssignment.new(staff_role: role, branch_id: branch_id, pickup_store_id: pickup_store_id)
    new(nil, assignments: [ assignment ], active: true, mfa_enforced: mfa_enforced)
  end

  # mfa_enforced: the Owner's "Require two-step sign-in" switch, when the caller already read it
  # this request (the staff list builds one ability per person); nil reads it on first use.
  def initialize(staff_user, assignments: nil, active: nil, mfa_enforced: nil)
    @staff_user = staff_user
    @active_override = active
    @mfa_enforced = mfa_enforced
    source = assignments || (staff_user ? staff_user.staff_role_assignments.to_a : [])
    @grants = source.filter_map { |assignment| build_grant(assignment) }.freeze
  end

  def active?
    return @active_override unless @active_override.nil?

    staff_user.present? && staff_user.active?
  end

  # ---- core -------------------------------------------------------------------------------------

  # A positive Integer id, or a string of digits only; anything else (nil, "3abc", "0") is nil,
  # so a malformed target never matches a scoped grant.
  def self.strict_id(value)
    return value if value.is_a?(Integer) && value.positive?
    return value.to_i if value.is_a?(String) && value.match?(/\A[1-9]\d*\z/)

    nil
  end

  def can?(key, level, branch_id: nil, pickup_store_id: nil)
    return false unless active?

    permission = StaffPermissionCatalog.fetch(key)
    rank = level_rank(level)
    @grants.any? do |grant|
      grant.allows_level?(permission.key, rank) &&
        grant.covers_target?(permission, branch_id: branch_id, pickup_store_id: pickup_store_id)
    end
  end

  # True when any single assignment grants the key at the level for at least one target.
  def can_any?(key, level)
    scope(key, level).any?
  end

  def scope(key, level)
    return ScopeSet.new(all: false, branch_ids: [], pickup_store_ids: []) unless active?

    raw_scope(StaffPermissionCatalog.fetch(key), level_rank(level))
  end

  # nil = every branch (all-scope); otherwise the branch ids a branch-scoped assignment covers.
  def branch_ids_for(key, level)
    set = scope(key, level)
    set.all ? nil : set.branch_ids
  end

  def owner?
    active? && owner_grant?
  end

  # The one place the two-step rule lives: required only while an Owner has the switch on
  # (staff_security_settings.require_staff_mfa, off by default), and then for the access below.
  # /admin/me, the staff list, Preview as role, StaffAccessSummary and the request gate all ask
  # this method.
  def mfa_required?
    mfa_enforced? && sensitive_access?
  end

  # The Owner switch, read at most once per ability. No settings row means off.
  def mfa_enforced?
    @mfa_enforced = StaffSecuritySetting.require_staff_mfa? if @mfa_enforced.nil?
    @mfa_enforced
  end

  # Effective access after scope filtering includes Owner or any sensitive permission (view or
  # manage). Computed from the rows loaded for this request; deactivation is checked separately.
  # This is who two-step sign-in applies to once the switch is on.
  def sensitive_access?
    return true if owner_grant?

    StaffPermissionCatalog.all.select(&:sensitive).any? do |permission|
      @grants.any? { |grant| grant.allows_level?(permission.key, LEVEL_RANK["view"]) && grant.covers_type?(permission) }
    end
  end

  # { key => { view: ScopeSet, manage: ScopeSet } } for every key with some access.
  def permissions_summary(include_inactive: false)
    return {} unless include_inactive || active?

    StaffPermissionCatalog.all.each_with_object({}) do |permission, out|
      view = raw_scope(permission, LEVEL_RANK["view"])
      next unless view.any?

      out[permission.key] = { view: view, manage: raw_scope(permission, LEVEL_RANK["manage"]) }
    end
  end

  # ---- sections shown in the admin navigation ----------------------------------------------------

  # Anyone with one of these can open the Rewards report (counts and totals, never a member).
  # Owners hold them all. The member list download on that screen is Owner-only and fixed in code
  # (MemberExportsController), so it is not a permission and no role can be given it.
  REWARDS_REPORT_KEYS = %w[current.rewards_catalog current.redemptions current.qr_batches current.members].freeze

  SECTION_RULES = [
    [ "dashboard", ->(a) { a.active? } ],
    [ "staff", ->(a) { a.owner? } ],
    [ "roles", ->(a) { a.owner? } ],
    # "Who gets emails" (slice N1a): alert recipients, Owner-only like Staff and Roles.
    [ "notifications", ->(a) { a.owner? } ],
    [ "homepage", ->(a) { a.can_any?("ambros.homepage", :view) } ],
    [ "site_settings", ->(a) { a.can_any?("admin.site_settings", :view) } ],
    [ "audit_logs", ->(a) { a.can_any?("admin.audit_logs", :view) } ],
    [ "branches", ->(a) { a.can_any?("ambros.branches", :view) } ],
    [ "announcements", ->(a) { a.can_any?("ambros.announcements", :view) } ],
    [ "inquiries", ->(a) { a.can_any?("inquiries", :view) } ],
    [ "brands", ->(a) { a.can_any?("ambros.brands", :view) } ],
    [ "history", ->(a) { a.can_any?("ambros.history", :view) } ],
    [ "leadership", ->(a) { a.can_any?("ambros.leadership", :view) } ],
    [ "contact_desks", ->(a) { a.can_any?("ambros.contact_desks", :view) } ],
    [ "events", ->(a) { %w[ambros.events current.events ambros.community].any? { |k| a.can_any?(k, :view) } } ],
    # Current Guam "This Week on Guam": the HåfaPass curation queue and partner click counts (p2.02).
    [ "this_week", ->(a) { a.can_any?("current.events", :view) } ],
    [ "careers", ->(a) { %w[careers.jobs careers.templates careers.applications].any? { |k| a.can_any?(k, :view) } } ],
    [ "applications", ->(a) { a.can_any?("careers.applications", :view) } ],
    [ "promotions", ->(a) { a.can_any?("current.promotions", :view) } ],
    [ "rewards_qr", ->(a) { a.can_any?("current.qr_batches", :view) } ],
    # Current Guam Rewards shop (p2.06): catalog and pickup stores, plus redemption oversight.
    [ "rewards_shop", ->(a) { %w[current.rewards_catalog current.redemptions].any? { |k| a.can_any?(k, :view) } } ],
    [ "rewards_pickup", ->(a) { a.can_any?("pickup.fulfill", :manage) } ],
    # Members (slice M1): look up one Rewards member at a time.
    [ "members", ->(a) { a.can_any?("current.members", :view) } ],
    # The Rewards report: numbers only, for anyone who can see some part of Rewards.
    [ "rewards_report", ->(a) { REWARDS_REPORT_KEYS.any? { |k| a.can_any?(k, :view) } } ],
    # Member emails (slice N4): campaigns, their approval queue and imported lists.
    [ "messages", ->(a) { %w[current.campaigns current.campaign_approvals].any? { |k| a.can_any?(k, :view) } } ],
    # The Photos screen (slice M2): the media library, or the uploader's own photos for anyone who
    # can upload into at least one section's photo spot (MediaSlots option (a)).
    [ "media", ->(a) { a.can_any?("media.assets", :view) || MediaSlots.uploader?(a) } ]
  ].freeze

  def permitted_sections
    return [] unless active?

    SECTION_RULES.filter_map { |section, rule| section if rule.call(self) }
  end

  # ---- named wrappers (legacy call sites, unchanged answers for migrated users) -----------------

  def manage_staff? = owner?
  def view_audit_logs? = can?("admin.audit_logs", :view)
  def manage_site_settings? = can?("admin.site_settings", :manage)
  def manage_media_assets? = can?("media.assets", :manage)
  def manage_history_milestones? = can?("ambros.history", :manage)
  def manage_leadership_profiles? = can?("ambros.leadership", :manage)
  def manage_brands? = can?("ambros.brands", :manage)
  def manage_promotions? = can?("current.promotions", :manage)
  def manage_reward_qr_batches? = can?("current.qr_batches", :manage)
  def manage_events? = can?("ambros.events", :manage) || can?("current.events", :manage)

  def manage_contact_desks? = can_any?("ambros.contact_desks", :manage)
  def manage_all_contact_desks? = scope("ambros.contact_desks", :manage).all
  def manage_contact_desk_branch?(branch_id) = can?("ambros.contact_desks", :manage, branch_id: branch_id)
  def contact_desk_branch_ids = branch_ids_for("ambros.contact_desks", :manage)

  def manage_branches? = can_any?("ambros.branches", :manage)
  def manage_all_branches? = scope("ambros.branches", :manage).all
  def manage_branch?(branch_id) = can?("ambros.branches", :manage, branch_id: branch_id)

  def manage_global_announcements? = can?("ambros.announcements", :manage, branch_id: nil)

  def manage_announcements?(branch_id: :any)
    return can_any?("ambros.announcements", :manage) if branch_id == :any

    can?("ambros.announcements", :manage, branch_id: branch_id)
  end

  def manage_all_inquiries? = scope("inquiries", :manage).all

  def manage_inquiries?(branch_id: :any)
    return can_any?("inquiries", :manage) if branch_id == :any

    can?("inquiries", :manage, branch_id: branch_id)
  end

  def manage_inquiry?(inquiry)
    return false if inquiry.nil?

    manage_inquiries?(branch_id: inquiry.branch_id)
  end

  def access_jobs_admin? = can_any?("careers.jobs", :view)
  def manage_jobs?(branch_id: nil) = can?("careers.jobs", :manage, branch_id: branch_id)
  def accessible_job_branch_ids = branch_ids_for("careers.jobs", :view)

  def access_templates_admin? = can_any?("careers.templates", :view)
  def manage_global_application_templates? = can?("careers.templates", :manage, branch_id: nil)
  def manage_application_templates?(branch_id: nil) = can?("careers.templates", :manage, branch_id: branch_id)

  def access_applications_admin? = can_any?("careers.applications", :view)
  def view_applications?(branch_id: nil) = can?("careers.applications", :view, branch_id: branch_id)
  def accessible_hr_branch_ids = branch_ids_for("careers.applications", :view)

  def fulfill_redemptions?(pickup_store_id: nil) = can?("pickup.fulfill", :manage, pickup_store_id: pickup_store_id)

  # Branch ids held through branch-scoped assignments only (all-scope access is not listed).
  def hr_branch_ids = branch_scoped_ids("careers.templates", :manage)
  def managed_branch_ids = branch_scoped_ids("ambros.branches", :manage)

  def pickup_store_ids
    scope("pickup.fulfill", :manage).pickup_store_ids
  end

  private

  def owner_grant?
    @grants.any? { |grant| grant.owner && grant.scope_kind == :all }
  end

  def branch_scoped_ids(key, level)
    scope(key, level).branch_ids
  end

  def level_rank(level)
    LEVEL_RANK.fetch(level.to_s) { raise ArgumentError, "Unknown permission level #{level.inspect}" }
  end

  def raw_scope(permission, rank)
    matching = @grants.select { |grant| grant.allows_level?(permission.key, rank) && grant.covers_type?(permission) }
    ScopeSet.new(
      all: matching.any? { |grant| grant.scope_kind == :all },
      branch_ids: matching.select { |g| g.scope_kind == :branch }.map(&:branch_id).uniq.sort,
      pickup_store_ids: matching.select { |g| g.scope_kind == :store }.map(&:pickup_store_id).uniq.sort
    )
  end

  def build_grant(assignment)
    role = assignment.staff_role
    return nil if role.nil?

    owner = role.owner?
    # Owner counts only with all-scope (DB-enforced too); anything else fails closed.
    return nil if owner && !(assignment.branch_id.nil? && assignment.pickup_store_id.nil?)

    scope_kind =
      if assignment.branch_id.present? && assignment.pickup_store_id.present?
        return nil
      elsif assignment.branch_id.present?
        :branch
      elsif assignment.pickup_store_id.present?
        :store
      else
        :all
      end

    levels = owner ? {} : role.permission_levels
    # Legacy island-manager assignments can be unscoped. There is no island to match
    # in that case, so never turn this grant into access to every applicant.
    levels.delete("careers.applications") if role.slug == "island-manager" && scope_kind != :branch

    Grant.new(
      owner: owner,
      levels: levels.freeze,
      scope_kind: scope_kind,
      branch_id: assignment.branch_id,
      pickup_store_id: assignment.pickup_store_id
    )
  end
end
