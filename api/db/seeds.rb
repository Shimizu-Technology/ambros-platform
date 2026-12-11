# Synthetic, non-PII structural fixtures for local development and CI (QA-04, QA-05).
# Real business content is loaded via private S3 seed bundles or the admin portal — never committed to git.

PlatformRuntimeMarker.ensure!(PlatformMode.current)
SiteSetting.ensure_defaults!
# Two-step sign-in for staff starts off; an Owner turns it on from the Staff screen.
StaffSecuritySetting.ensure_defaults!

SYNTHETIC_BRANCHES = [
  {
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    sort_order: 1,
    description: "Synthetic Guam headquarters fixture for local development and CI.",
    # The homepage and footer show the headquarters address and phone from this record (slice W2).
    address: "Sample address, Harmon Industrial Park\nTamuning, Guam 96913",
    phone: "(671) 000-0100"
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
    record.address = attrs[:address]
    record.phone = attrs[:phone]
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

# The 7 Guam Rewards pickup stores (p2.06). Synthetic names and sample addresses; the real stores
# load from the private seed bundle or the admin. Weekdays: 0 = Sunday, in Pacific/Guam.
SYNTHETIC_PICKUP_STORES = [
  { slug: "guam-tamuning-central", name: "Tamuning Pickup Point", village: "Tamuning",
    address: "Sample address, Marine Corps Drive, Tamuning", weekdays: [ 1, 3, 5, 6 ] },
  { slug: "guam-dededo-north", name: "Dededo Pickup Point", village: "Dededo",
    address: "Sample address, Route 3, Dededo", weekdays: [ 2, 4, 6 ] },
  { slug: "guam-hagatna-bay", name: "Hagatna Pickup Point", village: "Hagatna",
    address: "Sample address, Route 1, Hagatna", weekdays: [ 1, 2, 3, 4, 5 ] },
  { slug: "guam-mangilao-east", name: "Mangilao Pickup Point", village: "Mangilao",
    address: "Sample address, Route 10, Mangilao", weekdays: [ 3, 6 ] },
  { slug: "guam-barrigada-heights", name: "Barrigada Pickup Point", village: "Barrigada",
    address: "Sample address, Route 8, Barrigada", weekdays: [ 0, 4, 5, 6 ] },
  { slug: "guam-yigo-north", name: "Yigo Pickup Point", village: "Yigo",
    address: "Sample address, Route 1, Yigo", weekdays: [ 1, 3, 5 ] },
  { slug: "guam-agat-south", name: "Agat Pickup Point", village: "Agat",
    address: "Sample address, Route 2, Agat", weekdays: [ 0, 2, 5 ] }
].freeze

SYNTHETIC_PICKUP_STORES.each_with_index do |attrs, index|
  sample_fields = { address: attrs[:address], hours_text: "Pickups 10 AM – 6 PM", pickup_weekdays: attrs[:weekdays],
                    sort_order: (index + 1) * 10 }
  store = PickupStore.find_or_create_by!(slug: attrs[:slug]) do |record|
    record.assign_attributes(name: attrs[:name], village: attrs[:village], active: true, is_sample: true, **sample_fields)
  end
  next if store.is_sample?

  # One-time backfill for fixture rows created before p2.06 (identified by slug, never flagged as
  # samples yet): flag them as samples and fill only their blank pickup fields.
  #
  # Preflight: a legacy row whose name is over 120 characters can't be updated at all (the
  # NOT VALID name check still applies to any new version of the row), so it is skipped with the
  # fix spelled out instead of stopping the seed run. Nothing is truncated.
  if store.name.to_s.length > 120
    puts "[seeds] Pickup store #{store.slug} skipped: its name is over 120 characters. " \
         "Shorten it (Rewards Shop > Pickup stores, or the console), then rerun db:seed to flag it as a sample store."
    next
  end

  store.update!(is_sample: true, address: store.address || sample_fields[:address],
                hours_text: store.hours_text || sample_fields[:hours_text])
end

SYNTHETIC_HISTORY_MILESTONES = [
  {
    year_label: "1950",
    era_slug: "synthetic-stop-01",
    stop_location: "Island Hub A",
    title: "Synthetic Founding Stop (Structural Fixture)",
    map_stop: "asan",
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
    map_stop: attrs[:map_stop],
    active: true
  )
  milestone.save!
end

# The eight built-in staff roles (spec §3a), idempotent by slug: an Owner's edits to a built-in
# are never overwritten here.
StaffRoleDefaults.ensure_seeded!

if Rails.env.development? && PlatformMode.current == "development"
  dev_admin = StaffUser.find_or_create_by!(email: "dev-admin@example.test") do |user|
    user.full_name = "Synthetic Dev Admin"
    user.clerk_user_id = "user_dev_synthetic_admin"
    user.mfa_verified_at = Time.current
  end

  dev_admin.staff_role_assignments.find_or_create_by!(staff_role: StaffRoleDefaults.owner_role, branch_id: nil, pickup_store_id: nil)
end

guam_hq = Branch.find_by(slug: "guam-hq")

unless PlatformMode.current == "production"
  synthetic_community_initiatives = [
    {
      slug: "synthetic-initiative-01",
      title: "Synthetic Community Initiative 01",
      metric_highlight: "100+ Sample Units",
      body: "Synthetic structural placeholder copy for local development and CI community initiative listings.",
      sort_order: 10
    },
    {
      slug: "synthetic-initiative-02",
      title: "Synthetic Community Initiative 02",
      metric_highlight: "250+ Sample Participants",
      body: "Synthetic structural placeholder copy for secondary local development and CI community stewardship listings.",
      sort_order: 20
    }
  ]

  synthetic_community_initiatives.each do |attrs|
    CommunityInitiative.find_or_create_by!(slug: attrs[:slug]) do |initiative|
      initiative.title = attrs[:title]
      initiative.metric_highlight = attrs[:metric_highlight]
      initiative.body = attrs[:body]
      initiative.sort_order = attrs[:sort_order]
      initiative.active = true
    end
  end

  upcoming_base = Time.current.change(min: 0, sec: 0)
  guam_today = Time.current.in_time_zone("Pacific/Guam").to_date
  next_saturday = guam_today + ((6 - guam_today.wday) % 7).days
  hafagolf_starts_at = ActiveSupport::TimeZone["Pacific/Guam"].local(next_saturday.year, next_saturday.month, next_saturday.day, 7)
  hafagolf_starts_at += 7.days if hafagolf_starts_at <= Time.current

  synthetic_curated_events = [
    {
      slug: "synthetic-event-open-01",
      title: "Synthetic Open Community Event 01",
      site_scope: "ambros",
      timezone: "Pacific/Guam",
      starts_at: upcoming_base + 30.days,
      ends_at: upcoming_base + 30.days + 4.hours,
      venue: "Synthetic Civic Plaza",
      summary: "Synthetic open-access event placeholder for local development and CI verification.",
      rules_pdf_url: "https://media.shimizu-technology.com/docs/synthetic-open-event-01-rules.pdf",
      partner_link_url: nil,
      source_kind: "curated",
      age_gate_21: false,
      branch: guam_hq,
      is_sample: true
    },
    {
      slug: "synthetic-event-gated-01",
      title: "Synthetic 21+ Curated Event 01",
      site_scope: "both",
      timezone: "Pacific/Guam",
      starts_at: upcoming_base + 45.days,
      ends_at: upcoming_base + 45.days + 4.hours,
      venue: "Synthetic Hospitality Pavilion",
      summary: "Synthetic 21+ event placeholder for local development and CI verification.",
      rules_pdf_url: nil,
      partner_link_url: "https://media.shimizu-technology.com/events/synthetic-event-gated-01",
      source_kind: "curated",
      age_gate_21: true,
      branch: guam_hq,
      is_sample: true
    },
    # p2.02: the curated HafaGolf card on Current Guam's This Week tab (spec §5, curated seam only).
    # Sample data, so production refuses it. Starts on the coming Saturday, 7 AM Guam time.
    {
      slug: "sample-hafagolf-invitational",
      title: "Michelob Ultra Guam Golf Invitational",
      site_scope: "current",
      timezone: "Pacific/Guam",
      starts_at: hafagolf_starts_at,
      ends_at: hafagolf_starts_at + 6.hours,
      venue: "Synthetic Country Club, Yona",
      summary: "Promo winners and their crews tee off for the invitational round. Register your foursome and pick your tee time on HafaGolf.",
      rules_pdf_url: nil,
      partner_link_url: HafapassConfig::HAFAGOLF_URL,
      source_kind: "hafagolf",
      age_gate_21: true,
      branch: guam_hq,
      is_sample: true
    }
  ]

  synthetic_curated_events.each do |attrs|
    CuratedEvent.find_or_create_by!(slug: attrs[:slug]) do |event|
      event.title = attrs[:title]
      event.site_scope = attrs[:site_scope]
      event.timezone = attrs[:timezone]
      event.starts_at = attrs[:starts_at]
      event.ends_at = attrs[:ends_at]
      event.venue = attrs[:venue]
      event.summary = attrs[:summary]
      event.rules_pdf_url = attrs[:rules_pdf_url]
      event.partner_link_url = attrs[:partner_link_url]
      event.source_kind = attrs[:source_kind]
      event.age_gate_21 = attrs[:age_gate_21]
      event.branch = attrs[:branch]
      event.is_sample = attrs[:is_sample]
      event.active = true
    end
  end
end

SYNTHETIC_BRAND_CATEGORIES = [
  {
    slug: "beer",
    name: "Beer & Malt Beverages",
    description: "Domestic, imported, and craft malt beverage portfolio.",
    regulated_category: true,
    sort_order: 10
  },
  {
    slug: "wine",
    name: "Wine & Champagne",
    description: "Table, sparkling, and estate wine portfolio.",
    regulated_category: true,
    sort_order: 20
  },
  {
    slug: "liquor",
    name: "Spirits & Liquor",
    description: "Distilled spirits and liqueurs portfolio.",
    regulated_category: true,
    sort_order: 30
  },
  {
    slug: "non-alcoholic",
    name: "Non-Alcoholic Beverages",
    description: "Refreshment beverages and non-alcoholic malt line extensions.",
    regulated_category: false,
    sort_order: 40
  },
  {
    slug: "sweets-snacks",
    name: "Sweets & Snacks",
    description: "Confectionery, packaged snacks, and pantry staples for island retailers.",
    regulated_category: false,
    sort_order: 50
  },
  {
    slug: "tobacco",
    name: "Tobacco (Corporate)",
    description: "Text-only corporate manufacturer directory.",
    regulated_category: true,
    sort_order: 60
  },
  {
    slug: "specialty-other",
    name: "Specialty, Household & Industrial",
    description: "Household essentials, commercial supplies, and specialty wholesale goods.",
    regulated_category: false,
    sort_order: 70
  }
].freeze

# Earlier seed wording ("Oceania" as a visible label), replaced by the copy decision on #42,
# and the 21+ gate wording retired with the Ambros age gate (spec v8 §4.0, p1.17).
RETIRED_CATEGORY_DESCRIPTIONS = {
  "sweets-snacks" => "Confectionery, packaged snacks, and pantry staples for Oceania retailers.",
  "beer" => "Regulated 21+ domestic, imported, and craft malt beverage portfolio.",
  "wine" => "Regulated 21+ table, sparkling, and estate wine portfolio.",
  "liquor" => "Regulated 21+ distilled spirits and liqueurs portfolio.",
  "non-alcoholic" => "Refreshment beverages and 21+-gated non-alcoholic malt line extensions.",
  "tobacco" => "Text-only corporate manufacturer directory for adults 21+ only."
}.freeze
RETIRED_CATEGORY_NAMES = {
  "tobacco" => "Tobacco (Corporate 21+)"
}.freeze
RETIRED_TEMPLATE_DESCRIPTION =
  "Default screening questions for open positions across Oceania branches.".freeze

brand_categories_by_slug = {}
SYNTHETIC_BRAND_CATEGORIES.each do |attrs|
  category = BrandCategory.find_or_create_by!(slug: attrs[:slug]) do |record|
    record.name = attrs[:name]
    record.description = attrs[:description]
    record.regulated_category = attrs[:regulated_category]
    record.sort_order = attrs[:sort_order]
    record.active = true
  end
  # Refresh copy that still reads like an older seed default; an edited description stays.
  retired_description = RETIRED_CATEGORY_DESCRIPTIONS[category.slug]
  if retired_description && category.description == retired_description
    category.update!(description: attrs[:description])
  end
  retired_name = RETIRED_CATEGORY_NAMES[category.slug]
  category.update!(name: attrs[:name]) if retired_name && category.name == retired_name
  brand_categories_by_slug[category.slug] = category
end

unless PlatformMode.current == "production"
  guam_today = Brand.guam_today
  yap_market = ServiceMarket.find_by(slug: "fsm-yap")

  synthetic_brands = [
    {
      slug: "synthetic-beer-01",
      brand_category: brand_categories_by_slug.fetch("beer"),
      name: "Synthetic Island Lager 01",
      supplier_name: "Synthetic Brewing Partner",
      brand_family_id: "synthetic-lager-family",
      summary: "Synthetic malt beverage fixture for local development and CI.",
      tasting_notes: "Crisp synthetic malt profile for testing brand detail display.",
      age_gate_21: true,
      is_tobacco_corporate_only: false,
      new_until: guam_today + 30.days,
      territory_slugs: %w[guam-hq saipan-marpac],
      service_market_ids: yap_market ? [ yap_market.id ] : [],
      featured: true,
      sort_order: 10,
      is_sample: true
    },
    {
      slug: "synthetic-na-open-01",
      brand_category: brand_categories_by_slug.fetch("non-alcoholic"),
      name: "Synthetic Island Tea 01",
      supplier_name: "Synthetic Refreshment Co.",
      brand_family_id: nil,
      summary: "Synthetic open non-alcoholic refreshment beverage fixture for local development and CI.",
      tasting_notes: "Light citrus and island botanicals.",
      age_gate_21: false,
      is_tobacco_corporate_only: false,
      new_until: guam_today + 30.days,
      territory_slugs: %w[guam-hq saipan-marpac palau-shimbros],
      service_market_ids: yap_market ? [ yap_market.id ] : [],
      featured: true,
      sort_order: 20,
      is_sample: true
    },
    {
      slug: "synthetic-na-beer-01",
      brand_category: brand_categories_by_slug.fetch("non-alcoholic"),
      name: "Synthetic Lager Zero 01",
      supplier_name: "Synthetic Brewing Partner",
      brand_family_id: "synthetic-lager-family",
      summary: "Synthetic 0.0% malt line extension fixture.",
      tasting_notes: "Zero-alcohol malt extension fixture.",
      age_gate_21: true,
      is_tobacco_corporate_only: false,
      new_until: nil,
      territory_slugs: %w[guam-hq saipan-marpac],
      service_market_ids: [],
      featured: false,
      sort_order: 30,
      is_sample: true
    },
    {
      slug: "synthetic-snacks-01",
      brand_category: brand_categories_by_slug.fetch("sweets-snacks"),
      name: "Synthetic Island Crunch 01",
      supplier_name: "Synthetic Foods Group",
      brand_family_id: nil,
      summary: "Synthetic open snacks fixture for local development and CI.",
      tasting_notes: "Savory roasted snack fixture.",
      age_gate_21: false,
      is_tobacco_corporate_only: false,
      new_until: nil,
      territory_slugs: %w[guam-hq american-samoa-sopac],
      service_market_ids: [],
      featured: false,
      sort_order: 40,
      is_sample: true
    },
    {
      slug: "synthetic-tobacco-mfr-01",
      brand_category: brand_categories_by_slug.fetch("tobacco"),
      name: "Synthetic Tobacco Manufacturer Group 01",
      supplier_name: "Synthetic Tobacco Manufacturer Group 01",
      brand_family_id: nil,
      summary: nil,
      tasting_notes: nil,
      age_gate_21: true,
      is_tobacco_corporate_only: true,
      new_until: nil,
      territory_slugs: %w[guam-hq],
      service_market_ids: [],
      featured: false,
      sort_order: 50,
      is_sample: true
    }
  ]

  synthetic_brands.each do |attrs|
    Brand.find_or_create_by!(slug: attrs[:slug]) do |brand|
      brand.brand_category = attrs[:brand_category]
      brand.name = attrs[:name]
      brand.supplier_name = attrs[:supplier_name]
      brand.brand_family_id = attrs[:brand_family_id]
      brand.summary = attrs[:summary]
      brand.tasting_notes = attrs[:tasting_notes]
      brand.age_gate_21 = attrs[:age_gate_21]
      brand.is_tobacco_corporate_only = attrs[:is_tobacco_corporate_only]
      brand.new_until = attrs[:new_until]
      brand.territory_slugs = attrs[:territory_slugs]
      brand.service_market_ids = attrs[:service_market_ids]
      brand.featured = attrs[:featured]
      brand.sort_order = attrs[:sort_order]
      brand.is_sample = attrs[:is_sample]
      brand.active = true
    end
  end
end

default_application_template = ApplicationFormTemplate.find_or_create_by!(slug: "default-standard-application") do |template|
  template.branch = nil
  template.name = "Standard Employment Application"
  template.description = "Default screening questions for open positions at all four island companies."
  template.active = true
  template.fields_json = [
    {
      "key" => "work_authorized",
      "label" => "Are you legally authorized to work in this territory?",
      "field_type" => "yes_no",
      "required" => true,
      "section" => "Eligibility"
    },
    {
      "key" => "preferred_shift",
      "label" => "Preferred Shift Availability",
      "field_type" => "select",
      "required" => true,
      "options" => [ "Day Shift", "Swing Shift", "Flexible / Any Shift" ],
      "section" => "Availability"
    },
    {
      "key" => "earliest_start_month",
      "label" => "Earliest Available Start Month",
      "field_type" => "date_month_year",
      "required" => false,
      "section" => "Availability"
    },
    {
      "key" => "experience_summary",
      "label" => "Relevant Experience Summary",
      "field_type" => "textarea",
      "required" => false,
      "help_text" => "Share warehouse, delivery, sales, or hospitality experience relevant to this role.",
      "section" => "Background"
    }
  ]
end
if default_application_template.description == RETIRED_TEMPLATE_DESCRIPTION
  default_application_template.update!(
    description: "Default screening questions for open positions at all four island companies."
  )
end

unless PlatformMode.current == "production"
  saipan_branch = Branch.find_by(slug: "saipan-marpac")

  synthetic_job_postings = [
    {
      slug: "synthetic-warehouse-associate-guam",
      branch: guam_hq,
      title: "Synthetic Warehouse Associate (Guam)",
      department: "Warehouse & Logistics",
      employment_type: "full_time",
      location_label: "Harmon Industrial Park, Guam",
      summary: "Synthetic structural job fixture for local development and CI careers testing in Guam.",
      responsibilities: "Receive inbound pallet shipments, stage island delivery orders, and maintain organized warehouse bays.",
      qualifications: "Ability to lift up to 50 lbs safely and work reliably with a team.",
      compensation_note: "Competitive hourly pay with island benefits package",
      custom_fields_json: [
        {
          "key" => "forklift_experience",
          "label" => "Do you have prior forklift operation experience?",
          "field_type" => "yes_no",
          "required" => true,
          "section" => "Role Screening"
        }
      ],
      sort_order: 10
    },
    {
      slug: "synthetic-delivery-helper-saipan",
      branch: saipan_branch,
      title: "Synthetic Delivery Helper (Saipan)",
      department: "Island Delivery",
      employment_type: "full_time",
      location_label: "Lower Base, Saipan",
      summary: "Synthetic structural job fixture for local development and CI careers testing in Saipan.",
      responsibilities: "Assist route drivers with wholesale deliveries, unload cases accurately, and verify store receipts.",
      qualifications: "Customer-focused attitude and dependability for morning dispatch schedules.",
      compensation_note: "Competitive hourly pay",
      custom_fields_json: [
        {
          "key" => "chauffeur_license_holder",
          "label" => "Do you hold a valid commercial or chauffeur license for this territory?",
          "field_type" => "yes_no",
          "required" => false,
          "section" => "Role Screening"
        }
      ],
      sort_order: 20
    }
  ]

  synthetic_job_postings.each do |attrs|
    next if attrs[:branch].nil?

    JobPosting.find_or_create_by!(slug: attrs[:slug]) do |posting|
      posting.branch = attrs[:branch]
      posting.application_form_template = default_application_template
      posting.title = attrs[:title]
      posting.department = attrs[:department]
      posting.employment_type = attrs[:employment_type]
      posting.location_label = attrs[:location_label]
      posting.summary = attrs[:summary]
      posting.responsibilities = attrs[:responsibilities]
      posting.qualifications = attrs[:qualifications]
      posting.compensation_note = attrs[:compensation_note]
      posting.custom_fields_json = attrs[:custom_fields_json]
      posting.printable_pdf_url = nil
      posting.status = "open"
      posting.published_at = Time.current
      posting.sort_order = attrs[:sort_order]
      posting.is_sample = true
    end
  end
end

# p1.14 synthetic contact desks (role-based, example.test addresses only). Real desks and any
# demo numbers load from the private seed bundle, never from this public repo.
unless PlatformMode.current == "production"
  desk_branch = Branch.find_by(slug: "guam-hq")
  synthetic_desks = [
    { slug: "synthetic-desk-open", name: "Synthetic Open Division Desk", brand_category_slugs: %w[non-alcoholic],
      email: "synthetic-desk-open@example.test", position: 10 },
    { slug: "synthetic-desk-accounts", name: "Synthetic New Accounts Desk", brand_category_slugs: [],
      email: "synthetic-desk-accounts@example.test", position: 20 }
  ]

  synthetic_desks.each do |attrs|
    next if desk_branch.nil?

    ContactDesk.find_or_create_by!(slug: attrs[:slug]) do |desk|
      desk.branch = desk_branch
      desk.name = attrs[:name]
      desk.brand_category_slugs = attrs[:brand_category_slugs]
      desk.email = attrs[:email]
      desk.position = attrs[:position]
      desk.description = "Synthetic structural fixture for local development and CI."
      desk.active = true
    end
  end
end

# Slice C1-Shop: the five starting shop categories (20261211170000 inserts them on a migrated
# database; a database loaded from structure.sql needs them here). Missing ones only, in every mode.
RewardCategory.ensure_defaults!

# p2.06 Rewards shop: the 18-item merch and raffle catalog, as sample preview data (is_sample, so
# production never shows it). Item names follow the Current Guam demo; photos live in the media
# bucket under the Current Guam prefix, never in this repo. Raffle draw dates are demo dates.
# Created once by slug; an admin's later edits (stock, price) are never overwritten.
unless PlatformMode.current == "production"
  sample_reward_items = [
    { slug: "raffle-canopy", title: "Budweiser 10′ × 10′ Canopy", short_name: "canopy", kind: "raffle", category: "raffle",
      points_cost: 20, stock_qty: 1, draw_in_days: 10, on_ladder: true, image_path: "merch/raffle-canopy.webp", image_alt: "Red Budweiser pop-up canopy" },
    { slug: "raffle-cooler", title: "Budweiser CSR Rolling Cooler Cart", short_name: "cooler cart", kind: "raffle", category: "raffle",
      points_cost: 20, stock_qty: 1, draw_in_days: 22, image_path: "merch/raffle-cooler.webp", image_alt: "Red rolling cooler cart" },
    { slug: "raffle-speaker", title: "Bud Light Super Bowl LXI Speaker", short_name: "speaker", kind: "raffle", category: "raffle",
      points_cost: 20, stock_qty: 1, draw_in_days: 52, image_path: "merch/raffle-speaker.webp", image_alt: "Blue Bud Light speaker" },
    { slug: "fokai-towel", title: "Budweiser × Fōkai Mini Towel", short_name: "Fōkai towel", category: "outdoor",
      points_cost: 40, stock_qty: 40, on_ladder: true, image_path: "merch/fokai-towel.jpg", image_alt: "Red camo Fōkai towel on the sand", image_framed: true },
    { slug: "bl-trucker", title: "Bud Light Trucker Hat", short_name: "trucker hat", category: "hats",
      points_cost: 80, stock_qty: 30, on_ladder: true, image_path: "merch/bl-trucker.webp", image_alt: "Blue and white Bud Light trucker hat" },
    { slug: "fokai-umbrella", title: "Budweiser × Fōkai Umbrella", short_name: "Fōkai umbrella", category: "outdoor",
      points_cost: 100, stock_qty: 42, per_member_limit: 1, image_path: "merch/fokai-umbrella.jpg", image_alt: "Red camo Fōkai beach umbrella", image_framed: true },
    { slug: "bud-stein", title: "Budweiser 150th Holiday Stein", short_name: "holiday stein", category: "holiday",
      points_cost: 120, stock_qty: 20, is_new: true, on_ladder: true, image_path: "merch/bud-stein.webp", image_alt: "Budweiser holiday stein" },
    { slug: "bud-winter-hat", title: "Budweiser Winter 2026 Hat", short_name: "winter hat", category: "hats",
      points_cost: 130, stock_qty: 20, is_new: true, image_path: "merch/bud-winter-hat.webp", image_alt: "Budweiser knit winter hat" },
    { slug: "bl-summer-tee", title: "Bud Light Easy To Drink T-Shirt", short_name: "Bud Light tee", category: "shirts",
      points_cost: 130, stock_qty: 25, sizes: %w[S M L XL 2XL], image_path: "merch/bl-summer-tee.webp", image_alt: "Bud Light T-shirt" },
    { slug: "bl-nfl-hat", title: "Bud Light × NFL Snapback Hat", short_name: "NFL snapback", category: "hats",
      points_cost: 130, stock_qty: 15, image_path: "merch/bl-nfl-hat.webp", image_alt: "Bud Light NFL snapback hat" },
    { slug: "bud-holiday-tee", title: "Budweiser Holiday Can T-Shirt", short_name: "holiday tee", category: "shirts", also_in: %w[holiday],
      points_cost: 140, stock_qty: 25, is_new: true, sizes: %w[S M L XL 2XL], image_path: "merch/bud-holiday-tee.webp", image_alt: "Budweiser holiday can T-shirt" },
    { slug: "bl-nfl-tee", title: "Bud Light × NFL T-Shirt", short_name: "NFL tee", category: "shirts",
      points_cost: 140, stock_qty: 25, sizes: %w[S M L XL 2XL], image_path: "merch/bl-nfl-tee.webp", image_alt: "Bud Light NFL T-shirt" },
    { slug: "bud-corduroy-hat", title: "Budweiser 150th Corduroy Hat", short_name: "corduroy hat", category: "hats",
      points_cost: 160, stock_qty: 15, on_ladder: true, image_path: "merch/bud-corduroy-hat.webp", image_alt: "Cream Budweiser corduroy hat" },
    { slug: "mich-golf-tee", title: "Michelob Ultra Golf Club T-Shirt", short_name: "golf tee", category: "shirts",
      points_cost: 165, stock_qty: 20, sizes: %w[S M L XL 2XL], image_path: "merch/mich-golf-tee.webp", image_alt: "Michelob Ultra golf T-shirt" },
    { slug: "bad-day-hat", title: "Bad Day To Be A Budweiser Hat", short_name: "Bad Day hat", category: "hats",
      points_cost: 175, stock_qty: 10, image_path: "merch/bad-day-hat.webp", image_alt: "Budweiser cap" },
    { slug: "mich-umbrella", title: "Michelob Ultra 62″ MVP Umbrella", short_name: "MVP umbrella", category: "outdoor",
      points_cost: 185, stock_qty: 12, is_new: true, image_path: "merch/mich-umbrella.webp", image_alt: "Michelob Ultra golf umbrella" },
    # Out of stock on purpose, so the preview shows the sold-out state.
    { slug: "bud-henley", title: "Budweiser Baseball Henley", short_name: "henley", category: "shirts",
      points_cost: 220, stock_qty: 0, sizes: %w[S M L XL 2XL], image_path: "merch/bud-henley.webp", image_alt: "Budweiser baseball henley" },
    { slug: "king-grill-tee", title: "Budweiser King Of The Grill T-Shirt", short_name: "grill tee", category: "shirts",
      points_cost: 240, stock_qty: 20, sizes: %w[S M L XL 2XL], image_path: "merch/king-grill-tee.webp", image_alt: "Budweiser King of the Grill T-shirt" }
  ]

  sample_reward_items.each_with_index do |attrs, index|
    RewardItem.find_or_create_by!(slug: attrs[:slug]) do |item|
      item.title = attrs[:title]
      item.short_name = attrs[:short_name]
      item.kind = attrs.fetch(:kind, "merch")
      item.category = attrs[:category]
      item.also_in_categories = attrs.fetch(:also_in, [])
      item.points_cost = attrs[:points_cost]
      item.stock_qty = attrs[:stock_qty]
      item.per_member_limit = attrs[:per_member_limit]
      item.sizes_json = attrs.fetch(:sizes, [])
      item.draw_at = attrs[:draw_in_days] && (Time.current + attrs[:draw_in_days].days).in_time_zone("Pacific/Guam").change(hour: 19)
      item.is_new = attrs.fetch(:is_new, false)
      item.on_ladder = attrs.fetch(:on_ladder, false)
      item.image_path = attrs[:image_path]
      item.image_alt = attrs[:image_alt]
      item.image_framed = attrs.fetch(:image_framed, false)
      item.position = (index + 1) * 10
      item.active = true
      item.is_sample = true
    end
  end
end
