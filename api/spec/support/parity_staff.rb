# Builds staff for the RBAC parity specs. The golden files under spec/fixtures/rbac_parity were
# recorded before p2.09 with legacy role strings; this version gives each persona the built-in
# roles its legacy role migrated to (LegacyStaffRoles, the same map as the migration).
module ParityStaff
  # Sections for screens that did not exist before p2.09. Owner (ex super_admin) already had both
  # capabilities (staff management; the homepage fields on /site_settings). this_week (p2.02) is the
  # Current Guam curation queue; it reads current.events, which the legacy roles already covered
  # through curated events, so it changes no allow/deny answer. rewards_shop (p2.06) is the
  # Rewards catalog, pickup stores and redemption oversight (current.rewards_catalog,
  # current.redemptions); its endpoints are new, so no legacy row covered them. media (slice M2) is
  # the Photos screen: the media library, or a slot uploader's own uploads. notifications (slice
  # N1a) is the Owner-only "Who gets emails" screen. members (slice M1) is the Members lookup
  # (current.members), a new permission no legacy role held. rewards_report (slice TB-dash) is the
  # Rewards report: counts only, for anyone who can see some part of Rewards.
  NEW_SECTIONS = %w[roles homepage this_week rewards_shop media notifications members messages rewards_report].freeze

  # The one intended difference (spec §3a): migrated marketing, through Ambros site editor, gains
  # ambros.homepage on the new /admin/homepage. Legal copy stays Owner-only. Slice M2 adds one more:
  # an island manager, who may upload island photos (MediaSlots option (a)), lists their own uploads
  # on the Photos screen (none in the fixture, so an empty list).
  INTENDED_DIFFERENCES = {
    "marketing" => {
      "homepage.show" => { "status" => 200 },
      "homepage.update" => { "status" => 200 },
      # Slice Q6 tightening: current.qr_batches is sensitive (one batch can give out 5 million
      # points), so with the Owner's switch on marketing signs in with two steps.
      "me.show_without_mfa" => { "status" => 403 },
      "me.show" => {
        "status" => 200,
        "fingerprint" => {
          "sections" => %w[announcements brands contact_desks dashboard events history inquiries leadership promotions rewards_qr],
          "mfa_required" => true
        }
      }
    },
    "branch_manager_saipan" => {
      "me.show_without_mfa" => { "status" => 403 },
      "me.show" => { "status" => 200, "fingerprint" => {
        "sections" => %w[announcements applications branches careers contact_desks dashboard inquiries], "mfa_required" => true
      } },
      "job_applications.index" => { "status" => 200, "fingerprint" => 1 },
      "job_applications.show_saipan" => { "status" => 200 },
      "job_applications.update_saipan" => { "status" => 200 },
      "media_assets.index" => { "status" => 200, "fingerprint" => 0 }
    }
  }.freeze

  # Five-role predicates that only named a role. §3a forbids role-name checks, so they are gone;
  # super_admin? is now owner? (Owner is the fixed, code-defined successor of super_admin).
  RETIRED_ROLE_PREDICATES = %w[
    hr_manager? global_hr_manager? marketing? branch_manager? rewards_ops? all_stores_rewards_ops?
  ].freeze
  RENAMED = { "super_admin?" => "owner?" }.freeze

  module_function

  def assign!(user, legacy_role, branch: nil, pickup_store: nil)
    LegacyStaffRoles.assign!(user, legacy_role, branch: branch, pickup_store: pickup_store)
  end

  def homepage_path
    "/api/v1/admin/homepage"
  end

  def homepage_params(attrs)
    { homepage: attrs }
  end

  def assignment_params(legacy_role, branch_id: nil, pickup_store_id: nil)
    LegacyStaffRoles::MAP.fetch(legacy_role).map do |slug|
      { role_id: LegacyStaffRoles.role(slug).id, branch_id: branch_id, pickup_store_id: pickup_store_id }
    end
  end

  def assignment_includes
    StaffUser::ASSIGNMENT_INCLUDES
  end

  # Retired predicates answer :retired (and must no longer exist); renamed ones are asked by their
  # new name.
  def call(ability, method, *args, **kwargs)
    name = method.to_s
    if RETIRED_ROLE_PREDICATES.include?(name)
      return ability.respond_to?(method) ? :still_defined : :retired
    end

    ability.public_send(RENAMED.fetch(name, name), *args, **kwargs)
  end

  def expected_unit_answers(persona, golden)
    expected = golden.dup
    RETIRED_ROLE_PREDICATES.each { |name| expected[name] = "retired" }
    if expected["permitted_sections"].is_a?(Array)
      sections = expected["permitted_sections"]
      if persona == "branch_manager_saipan"
        sections += %w[applications]
        expected["access_applications_admin?"] = true
        expected["accessible_hr_branch_ids"] = [ "unit-saipan" ]
        expected["view_applications?(saipan)"] = true
      end
      sections += %w[roles homepage notifications members messages] if %w[super_admin].include?(persona)
      sections += %w[homepage messages] if persona == "marketing"
      sections += %w[this_week] if %w[super_admin marketing].include?(persona)
      sections += %w[rewards_shop] if %w[super_admin marketing].include?(persona)
      sections += %w[rewards_report] if %w[super_admin marketing].include?(persona)
      sections += %w[media] if %w[super_admin marketing].include?(persona) || persona.start_with?("branch_manager")
      expected["permitted_sections"] = sections.sort
    end
    expected
  end
end
