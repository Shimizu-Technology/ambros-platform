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

if Rails.env.development? && PlatformMode.current == "development"
  dev_admin = StaffUser.find_or_create_by!(email: "dev-admin@example.test") do |user|
    user.full_name = "Synthetic Dev Admin"
    user.clerk_user_id = "user_dev_synthetic_admin"
    user.mfa_verified_at = Time.current
  end

  dev_admin.staff_role_assignments.find_or_create_by!(role: "super_admin", branch_id: nil, pickup_store_id: nil)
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
      summary: "Synthetic 21+ gated event placeholder for local development and CI verification.",
      rules_pdf_url: nil,
      partner_link_url: "https://media.shimizu-technology.com/events/synthetic-event-gated-01",
      source_kind: "curated",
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
