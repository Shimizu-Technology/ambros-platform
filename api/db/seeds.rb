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
