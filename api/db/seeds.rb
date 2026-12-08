# Synthetic, non-PII structural fixtures for local development and CI (QA-04, QA-05).
# Real business content is loaded via private S3 seed bundles or the admin portal — never committed to git.

PlatformRuntimeMarker.ensure!(PlatformMode.current)
SiteSetting.ensure_defaults!

SYNTHETIC_BRANCHES = [
  { slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU", timezone: "Pacific/Guam" },
  { slug: "saipan-marpac", name: "Saipan Branch", territory_code: "MP", timezone: "Pacific/Guam" },
  { slug: "palau-shimbros", name: "Palau Branch", territory_code: "PW", timezone: "Pacific/Palau" },
  { slug: "american-samoa-sopac", name: "American Samoa Branch", territory_code: "AS", timezone: "Pacific/Pago_Pago" }
].freeze

SYNTHETIC_BRANCHES.each do |attrs|
  Branch.find_or_create_by!(slug: attrs[:slug]) do |branch|
    branch.name = attrs[:name]
    branch.territory_code = attrs[:territory_code]
    branch.timezone = attrs[:timezone]
    branch.active = true
  end
end

SYNTHETIC_PICKUP_STORES = [
  { slug: "guam-tamuning-central", name: "Tamuning Pickup Point", village: "Tamuning" },
  { slug: "guam-dededo-north", name: "Dededo Pickup Point", village: "Dededo" },
  { slug: "guam-hagatna-bay", name: "Hagatna Pickup Point", village: "Hagatna" },
  { slug: "guam-mangilao-east", name: "Mangilao Pickup Point", village: "Mangilao" },
  { slug: "guam-barrigada-heights", name: "Barrigada Pickup Point", village: "Barrigada" },
  { slug: "guam-yigo-north", name: "Yigo Pickup Point", village: "Yigo" },
  { slug: "guam-agat-south", name: "Agat Pickup Point", village: "Agat" }
].freeze

SYNTHETIC_PICKUP_STORES.each do |attrs|
  PickupStore.find_or_create_by!(slug: attrs[:slug]) do |store|
    store.name = attrs[:name]
    store.village = attrs[:village]
    store.active = true
  end
end

SYNTHETIC_HISTORY_MILESTONES = [
  {
    year_label: "1950",
    era_slug: "synthetic-stop-01",
    stop_location: "Island Hub A",
    title: "Synthetic Founding Stop (Structural Fixture)",
    body: "Synthetic structural placeholder milestone for local development and CI testing. Production heritage stories load strictly from the private seed bundle or admin portal.",
    sort_order: 10
  },
  {
    year_label: "1980",
    era_slug: "synthetic-stop-02",
    stop_location: "Island Hub B",
    title: "Synthetic Regional Stop (Structural Fixture)",
    body: "Synthetic structural placeholder milestone verifying multi-island route navigation and timeline layout in local development and CI.",
    sort_order: 20
  },
  {
    year_label: "2020",
    era_slug: "synthetic-stop-03",
    stop_location: "Island Hub C",
    title: "Synthetic Modern Stop (Structural Fixture)",
    body: "Synthetic structural placeholder milestone verifying modern route playback and optional open-corporate media attachment in local development and CI.",
    sort_order: 30
  }
].freeze

SYNTHETIC_HISTORY_MILESTONES.each do |attrs|
  milestone = HistoryMilestone.find_or_initialize_by(era_slug: attrs[:era_slug])
  next unless milestone.new_record?

  milestone.assign_attributes(
    year_label: attrs[:year_label],
    stop_location: attrs[:stop_location],
    title: attrs[:title],
    body: attrs[:body],
    sort_order: attrs[:sort_order],
    active: true
  )
  milestone.save!
end

if Rails.env.development? && PlatformMode.current == "development"
  dev_admin = StaffUser.find_or_create_by!(email: "dev-admin@example.test") do |user|
    user.full_name = "Synthetic Dev Admin"
    user.clerk_user_id = "user_dev_synthetic_admin"
    user.mfa_verified_at = Time.current
  end

  dev_admin.staff_role_assignments.find_or_create_by!(role: "super_admin", branch_id: nil, pickup_store_id: nil)
end
