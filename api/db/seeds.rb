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
    year_label: "1949",
    era_slug: "1949-east-hagatna",
    stop_location: "East Hagåtña, Guam",
    title: "500 Cases in East Hagåtña",
    body: "Ambros Inc. begins wholesale operations in East Hagåtña with a single 500-case shipment and a commitment to reliable island-wide delivery across post-war Guam.",
    sort_order: 10
  },
  {
    year_label: "1962–1965",
    era_slug: "1965-tamuning-rebuild",
    stop_location: "Tamuning, Guam",
    title: "Typhoon Karen Rebuild & Tamuning Facility",
    body: "Following Typhoon Karen in 1962, Ambros rebuilds stronger in Tamuning, establishing a dedicated central warehouse and expanding fleet distribution across Guam.",
    sort_order: 20
  },
  {
    year_label: "1974",
    era_slug: "1974-saipan-marpac",
    stop_location: "Saipan, CNMI",
    title: "MarPac Expands to the Northern Marianas",
    body: "Sister company MarPac Inc. opens in Saipan, extending wholesale beverage and consumer goods distribution throughout Saipan, Tinian, and Rota.",
    sort_order: 30
  },
  {
    year_label: "1990",
    era_slug: "1990-palau-shimbros",
    stop_location: "Koror, Palau",
    title: "Shimbros International Launches in Palau",
    body: "Operations expand southwest to Koror with Shimbros International, strengthening supply-chain reliability across the Republic of Palau and neighboring Micronesia.",
    sort_order: 40
  },
  {
    year_label: "2014",
    era_slug: "2014-harmon-hq-samoa",
    stop_location: "Harmon, Guam & Tafuna, Am. Samoa",
    title: "60,000 Sq Ft Harmon HQ & South Pacific Distributors",
    body: "Ambros commissions its modern 60,000-square-foot Harmon headquarters and distribution center while launching South Pacific Distributors in American Samoa.",
    sort_order: 50
  },
  {
    year_label: "2024–Today",
    era_slug: "2024-oceania-today",
    stop_location: "All of Oceania",
    title: "75+ Years Serving Four Pacific Island Markets",
    body: "Celebrating milestone anniversaries across Guam, Saipan, Palau, and American Samoa while supporting regional community resilience and seven wholesale divisions.",
    sort_order: 60
  }
].freeze

SYNTHETIC_HISTORY_MILESTONES.each do |attrs|
  HistoryMilestone.find_or_create_by!(era_slug: attrs[:era_slug]) do |milestone|
    milestone.year_label = attrs[:year_label]
    milestone.stop_location = attrs[:stop_location]
    milestone.title = attrs[:title]
    milestone.body = attrs[:body]
    milestone.sort_order = attrs[:sort_order]
    milestone.active = true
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
