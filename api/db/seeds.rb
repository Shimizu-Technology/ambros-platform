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

SYNTHETIC_COMMUNITY_INITIATIVES = [
  {
    slug: "irecycle-guam",
    title: "i*recycle Guam School Program",
    metric_highlight: "11M+ Aluminum Cans Recycled",
    body: "Long-standing island-wide school recycling partnership diverting millions of aluminum cans from Guam landfills while funding local school programs.",
    sort_order: 10
  },
  {
    slug: "typhoon-emergency-relief",
    title: "Typhoon Emergency Water Relief",
    metric_highlight: "100,000+ Water Cans Distributed",
    body: "Rapid-response potable water coordination with partner suppliers and village mayors following major Pacific typhoons across Guam and Oceania.",
    sort_order: 20
  },
  {
    slug: "veteran-community-support",
    title: "Veteran & Island Community Stewardship",
    metric_highlight: "Proud Veteran-Owned Since 1949",
    body: "Year-round support for island veteran organizations, civic leagues, and regional community fundraisers across Guam, Saipan, Palau, and American Samoa.",
    sort_order: 30
  }
].freeze

SYNTHETIC_COMMUNITY_INITIATIVES.each do |attrs|
  CommunityInitiative.find_or_create_by!(slug: attrs[:slug]) do |initiative|
    initiative.title = attrs[:title]
    initiative.metric_highlight = attrs[:metric_highlight]
    initiative.body = attrs[:body]
    initiative.sort_order = attrs[:sort_order]
    initiative.active = true
  end
end

SYNTHETIC_CURATED_EVENTS = [
  {
    slug: "annual-fishing-derby",
    title: "Ambros Annual Fishing Derby",
    site_scope: "ambros",
    timezone: "Pacific/Guam",
    starts_at: Time.utc(2027, 7, 18, 20, 0, 0),
    ends_at: Time.utc(2027, 7, 19, 8, 0, 0),
    venue: "Hagatna Boat Basin, Guam",
    summary: "Community pelagic fishing tournament welcoming local anglers, families, and island marine conservation partners.",
    rules_pdf_url: "https://media.shimizu-technology.com/docs/synthetic-fishing-derby-rules.pdf",
    partner_link_url: nil,
    source_kind: "curated",
    age_gate_21: false,
    branch: guam_hq,
    is_sample: false
  },
  {
    slug: "ambros-wine-soiree",
    title: "Ambros Annual Wine Soiree",
    site_scope: "ambros",
    timezone: "Pacific/Guam",
    starts_at: Time.utc(2027, 9, 12, 8, 0, 0),
    ends_at: Time.utc(2027, 9, 12, 12, 0, 0),
    venue: "Tumon Bay Ballroom, Guam",
    summary: "Curated fine wine and culinary tasting showcase for hospitality partners and adult guests 21 and older.",
    rules_pdf_url: nil,
    partner_link_url: "https://media.shimizu-technology.com/events/wine-soiree-info",
    source_kind: "curated",
    age_gate_21: true,
    branch: guam_hq,
    is_sample: false
  },
  {
    slug: "guam-golf-invitational",
    title: "Guam Island Golf Invitational",
    site_scope: "both",
    timezone: "Pacific/Guam",
    starts_at: Time.utc(2027, 10, 10, 21, 0, 0),
    ends_at: Time.utc(2027, 10, 11, 5, 0, 0),
    venue: "Mangilao Golf Course, Guam",
    summary: "Signature island charity golf tournament supporting local community leagues. Beverage hospitality is strictly 21+.",
    rules_pdf_url: nil,
    partner_link_url: "https://golf.shimizu-technology.com",
    source_kind: "hafagolf",
    age_gate_21: true,
    branch: guam_hq,
    is_sample: false
  }
].freeze

SYNTHETIC_CURATED_EVENTS.each do |attrs|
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
