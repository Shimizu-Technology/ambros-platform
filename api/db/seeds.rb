# Synthetic, non-PII structural fixtures for local development and CI (QA-04, QA-05).
# Real business content is loaded via private S3 seed bundles or the admin portal — never committed to git.

PlatformRuntimeMarker.ensure!(PlatformMode.current)
SiteSetting.ensure_defaults!

SYNTHETIC_BRANCHES = [
  {
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    sort_order: 1,
    description: "Synthetic Guam headquarters fixture for local development and CI."
  },
  {
    slug: "saipan-marpac",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
    sort_order: 2,
    description: "Synthetic Saipan branch fixture for local development and CI.",
    external_consumer_url: "https://currentcnmi.com",
    external_consumer_label: "Visit Current CNMI"
  },
  {
    slug: "palau-shimbros",
    name: "Palau Branch",
    territory_code: "PW",
    timezone: "Pacific/Palau",
    sort_order: 3,
    description: "Synthetic Palau branch fixture for local development and CI."
  },
  {
    slug: "american-samoa-sopac",
    name: "American Samoa Branch",
    territory_code: "AS",
    timezone: "Pacific/Pago_Pago",
    sort_order: 4,
    description: "Synthetic American Samoa branch fixture for local development and CI."
  }
].freeze

branches_by_slug = {}
SYNTHETIC_BRANCHES.each do |attrs|
  branch = Branch.find_or_create_by!(slug: attrs[:slug]) do |record|
    record.name = attrs[:name]
    record.territory_code = attrs[:territory_code]
    record.timezone = attrs[:timezone]
    record.sort_order = attrs[:sort_order]
    record.description = attrs[:description]
    record.external_consumer_url = attrs[:external_consumer_url]
    record.external_consumer_label = attrs[:external_consumer_label]
    record.active = true
  end
  branches_by_slug[branch.slug] = branch
end

guam_hq = branches_by_slug.fetch("guam-hq")

SYNTHETIC_SERVICE_MARKETS = [
  {
    slug: "fsm-yap",
    name: "Yap",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Synthetic FSM service market fixture for Yap.",
    sort_order: 1
  },
  {
    slug: "fsm-chuuk",
    name: "Chuuk",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Synthetic FSM service market fixture for Chuuk.",
    sort_order: 2
  },
  {
    slug: "fsm-pohnpei",
    name: "Pohnpei",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Synthetic FSM service market fixture for Pohnpei.",
    sort_order: 3
  },
  {
    slug: "fsm-kosrae",
    name: "Kosrae",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Synthetic FSM service market fixture for Kosrae.",
    sort_order: 4
  },
  {
    slug: "rmi-majuro-kwajalein",
    name: "Majuro / Kwajalein",
    region_group: "marshall_islands",
    serving_branch: guam_hq,
    description: "Synthetic Marshall Islands service market fixture for Majuro and Kwajalein.",
    sort_order: 5
  }
].freeze

SYNTHETIC_SERVICE_MARKETS.each do |attrs|
  ServiceMarket.find_or_create_by!(slug: attrs[:slug]) do |market|
    market.name = attrs[:name]
    market.region_group = attrs[:region_group]
    market.serving_branch = attrs[:serving_branch]
    market.description = attrs[:description]
    market.sort_order = attrs[:sort_order]
    market.active = true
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

if Rails.env.development? && PlatformMode.current == "development"
  dev_admin = StaffUser.find_or_create_by!(email: "dev-admin@example.test") do |user|
    user.full_name = "Synthetic Dev Admin"
    user.clerk_user_id = "user_dev_synthetic_admin"
    user.mfa_verified_at = Time.current
  end

  dev_admin.staff_role_assignments.find_or_create_by!(role: "super_admin", branch_id: nil, pickup_store_id: nil)
end
