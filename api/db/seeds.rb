# Synthetic, non-PII structural fixtures for local development and CI (QA-04, QA-05).
# Real business content is loaded via private S3 seed bundles or the admin portal — never committed to git.

PlatformRuntimeMarker.ensure!(PlatformMode.current)
SiteSetting.ensure_defaults!

SYNTHETIC_BRANCHES = [
  {
    slug: "guam-hq",
    name: "Ambros Inc. · Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    sort_order: 1,
    address: "Harmon Industrial Park, Tamuning, GU 96913",
    map_url: "https://maps.google.com/?q=Harmon+Industrial+Park+Guam",
    phone: "+1 (671) 000-1949",
    contact_email: "guam-desk@example.test",
    description: "60,000 sq ft regional headquarters and main Pacific distribution center serving Guam, the Federated States of Micronesia, and the Marshall Islands.",
    hours_json: {
      "warehouse" => [
        { "days" => "Mon – Fri", "hours" => "7:30 AM – 4:30 PM ChST" },
        { "days" => "Saturday", "hours" => "8:00 AM – 12:00 PM ChST (Will-Call)" },
        { "days" => "Sunday", "hours" => "Closed" }
      ],
      "office" => [
        { "days" => "Mon – Fri", "hours" => "8:00 AM – 5:00 PM ChST" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ]
    },
    external_consumer_url: nil,
    external_consumer_label: nil
  },
  {
    slug: "saipan-marpac",
    name: "MarPac Inc. · Saipan",
    territory_code: "MP",
    timezone: "Pacific/Guam",
    sort_order: 2,
    address: "Lower Base Industrial Area, Saipan, MP 96950",
    map_url: "https://maps.google.com/?q=Lower+Base+Saipan+MP",
    phone: "+1 (670) 000-1974",
    contact_email: "saipan-desk@example.test",
    description: "Established in 1974 to serve Saipan, Tinian, and Rota with dedicated warehouse logistics and local island delivery.",
    hours_json: {
      "warehouse" => [
        { "days" => "Mon – Fri", "hours" => "7:30 AM – 4:30 PM ChST" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ],
      "office" => [
        { "days" => "Mon – Fri", "hours" => "8:00 AM – 5:00 PM ChST" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ]
    },
    external_consumer_url: "https://currentcnmi.com",
    external_consumer_label: "Visit Current CNMI"
  },
  {
    slug: "palau-shimbros",
    name: "Shimbros International · Palau",
    territory_code: "PW",
    timezone: "Pacific/Palau",
    sort_order: 3,
    address: "Malakal Commercial Port Road, Koror, PW 96940",
    map_url: "https://maps.google.com/?q=Koror+Palau",
    phone: "+680 000-1990",
    contact_email: "palau-desk@example.test",
    description: "Serving Koror and the Republic of Palau since 1990 with chilled beverage, consumer goods, and hospitality distribution.",
    hours_json: {
      "warehouse" => [
        { "days" => "Mon – Fri", "hours" => "8:00 AM – 4:30 PM PWT" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ],
      "office" => [
        { "days" => "Mon – Fri", "hours" => "8:00 AM – 5:00 PM PWT" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ]
    },
    external_consumer_url: nil,
    external_consumer_label: nil
  },
  {
    slug: "american-samoa-sopac",
    name: "South Pacific Distributors · American Samoa",
    territory_code: "AS",
    timezone: "Pacific/Pago_Pago",
    sort_order: 4,
    address: "Tafuna Industrial Park, Pago Pago, AS 96799",
    map_url: "https://maps.google.com/?q=Tafuna+Pago+Pago+American+Samoa",
    phone: "+1 (684) 000-2014",
    contact_email: "samoa-desk@example.test",
    description: "Serving Tutuila and the Manu'a Islands from Tafuna Industrial Park in Samoa Standard Time (UTC-11).",
    hours_json: {
      "warehouse" => [
        { "days" => "Mon – Fri", "hours" => "7:30 AM – 4:00 PM SST" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ],
      "office" => [
        { "days" => "Mon – Fri", "hours" => "8:00 AM – 4:30 PM SST" },
        { "days" => "Sat – Sun", "hours" => "Closed" }
      ]
    },
    external_consumer_url: nil,
    external_consumer_label: nil
  }
].freeze

branches_by_slug = {}
SYNTHETIC_BRANCHES.each do |attrs|
  branch = Branch.find_or_initialize_by(slug: attrs[:slug])
  branch.assign_attributes(attrs.merge(active: true))
  branch.save!
  branches_by_slug[branch.slug] = branch
end

guam_hq = branches_by_slug.fetch("guam-hq")

SYNTHETIC_SERVICE_MARKETS = [
  {
    slug: "fsm-yap",
    name: "Yap",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Export consolidation and ocean-freight wholesale distribution from Guam HQ to Yap State.",
    sort_order: 1
  },
  {
    slug: "fsm-chuuk",
    name: "Chuuk",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Scheduled container and wholesale fulfillment serving Weno and Chuuk State retailers.",
    sort_order: 2
  },
  {
    slug: "fsm-pohnpei",
    name: "Pohnpei",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Beverage, grocery, and commercial supply distribution supporting Kolonia and Pohnpei State.",
    sort_order: 3
  },
  {
    slug: "fsm-kosrae",
    name: "Kosrae",
    region_group: "fsm",
    serving_branch: guam_hq,
    description: "Export wholesale fulfillment coordinated through Guam Headquarters for Kosrae State.",
    sort_order: 4
  },
  {
    slug: "rmi-majuro-kwajalein",
    name: "Majuro / Kwajalein",
    region_group: "marshall_islands",
    serving_branch: guam_hq,
    description: "Direct Pacific export logistics serving Majuro Atoll and Kwajalein in the Republic of the Marshall Islands.",
    sort_order: 5
  }
].freeze

SYNTHETIC_SERVICE_MARKETS.each do |attrs|
  market = ServiceMarket.find_or_initialize_by(slug: attrs[:slug])
  market.assign_attributes(attrs.merge(active: true))
  market.save!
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
