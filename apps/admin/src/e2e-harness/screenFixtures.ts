import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminAnnouncement,
  AdminBranch,
  AdminBrand,
  AdminBrandCategory,
  AdminContactDesk,
  AdminCuratedEvent,
  AdminEventCandidate,
  AdminPromotion,
  AdminRewardItem,
  AdminRewardQrBatch,
  AdminHistoryMilestone,
  AdminJobApplication,
  AdminJobPosting,
  AdminMediaAsset,
  AdminSiteSettings,
} from "../types/admin";

// Synthetic, deliberately long content for every screen the harness opens, so the 390px checks
// (e2e/admin-shell.spec.ts) catch anything that pushes the page wider than a phone. Public repo:
// no real people, numbers or addresses.

const T = "2026-12-08T00:00:00Z";

/** A tiny inline picture for the list thumbnails (slice W1): nothing leaves the browser. */
function swatch(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="${fill}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const THUMB = {
  id: 3,
  url: swatch("#a9875a"),
  thumb_url: swatch("#a9875a"),
  alt_text: "Synthetic",
};

const BRANCH_REFS = [
  { id: 1, slug: "guam", name: "Guam Branch", territory_code: "GU", timezone: "Pacific/Guam" },
  {
    id: 2,
    slug: "saipan",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
  },
];

const LONG_ALT =
  "Modern Ambros Inc. Harmon Industrial Park headquarters building at golden hour with the loading docks";

// The real-world repro: a photo description far longer than a phone is wide.
const VERY_LONG_ALT =
  "Group of about fourteen synthetic managers and family members in matching red logo shirts standing in front of the synthetic headquarters building on a sunny afternoon";

const MEDIA: AdminMediaAsset[] = [1, 2, 3, 4].map((id) => ({
  id,
  object_key: `synthetic/very-long-object-key-for-layout-checks-${id}-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg`,
  public_url: `https://media.example.test/synthetic/very-long-object-key-for-layout-checks-${id}.jpg`,
  url: `https://media.example.test/synthetic/very-long-object-key-for-layout-checks-${id}.jpg`,
  alt_text: id === 4 ? VERY_LONG_ALT : `${LONG_ALT} (${id})`,
  license_status: "ambros_official",
  depicts_alcohol_or_tobacco: false,
  needs_supplier_clearance: false,
  usage_scope: "open_corporate",
  serveable_in_current_mode: true,
  created_at: T,
  updated_at: T,
}));

const HOMEPAGE: AdminSiteSettings = {
  id: 1,
  age_gate_copy_version: 1,
  hero_eyebrow: "Synthetic eyebrow · Family-owned since 1949",
  hero_headline: "Generations serving Micronesia.",
  hero_subheadline: "Synthetic subheadline for the layout checks, long enough to wrap twice.",
  hero_then_label: "Synthetic Road · 1960s",
  hero_now_label: "Synthetic Park · Today",
  hero_then_media_id: null,
  hero_now_media_id: null,
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  current_guam_bridge_copy: "Synthetic bridge copy.",
  terms_markdown: "# Terms",
  privacy_markdown: "# Privacy",
  applicant_privacy_notice: "Synthetic notice.",
  footer_greeting: "Håfa adai.",
  hero_mosaic_target_media_id: 1,
  hero_mosaic_tiles: MEDIA.map((media, index) => ({
    id: index + 1,
    media_asset_id: media.id,
    focal_point: index === 0 ? "50% 40%" : null,
    sort_order: index,
    media_asset: { ...media, mosaic_safe: true, open_page_safe: true },
  })),
  brands_door_media_id: 2,
  team_media_id: 3,
  hero_mosaic_caption: "Synthetic headquarters caption · Synthetic Park, Guam",
  team_media_caption: "Synthetic family and managers caption",
  then_now_heading: "Same family. New address.",
  then_now_lede: "Synthetic line under the Then and now heading, long enough to wrap on a phone.",
  then_caption_title: "Then · Synthetic Road, Tamuning",
  then_caption_text: "Synthetic caption for the older photo.",
  now_caption_title: "Now · Synthetic Industrial Park",
  now_caption_text: "Synthetic caption for the newer photo.",
  company_cards: [
    {
      branch_slug: "guam-hq",
      name: "Ambros Inc.",
      detail: "Headquarters, Synthetic Park",
      label: "Guam · since 1949",
    },
    {
      branch_slug: "saipan-marpac",
      name: "MarPac",
      detail: "Synthetic Pacific Distributors",
      label: "Saipan, Tinian & Rota · since 1974",
    },
    {
      branch_slug: "palau-shimbros",
      name: "Shimbros",
      detail: "Synthetic International",
      label: "Koror, Palau · since 1990",
    },
    {
      branch_slug: "american-samoa-sopac",
      name: "SoPac",
      detail: "Synthetic South Pacific Distributors",
      label: "Pago Pago, American Samoa · since 2014",
    },
  ],
  founder_media_id: null,
  founder_family_media_id: null,
  updated_by_staff_user_id: 1,
  created_at: T,
  updated_at: T,
};

// Saved homepage and history stops and every save body (slices W2/W3), kept in sessionStorage
// so a reload reads back what was saved and the e2e can read the exact payloads.
export const HOMEPAGE_STORE_KEY = "harness.homepage";
export const HOMEPAGE_PATCHES_KEY = "harness.homepagePatches";
export const MILESTONES_STORE_KEY = "harness.milestones";
export const MILESTONE_PATCHES_KEY = "harness.milestonePatches";

function readStored<V>(key: string, fallback: V): V {
  const raw = window.sessionStorage.getItem(key);
  return raw ? (JSON.parse(raw) as V) : fallback;
}

function recordPatch(key: string, payload: unknown) {
  const patches = readStored<unknown[]>(key, []);
  window.sessionStorage.setItem(key, JSON.stringify([...patches, payload]));
}

function branch(id: number, name: string): AdminBranch {
  return {
    id,
    slug: id === 1 ? "guam" : "saipan",
    name,
    territory_code: id === 1 ? "GU" : "MP",
    timezone: "Pacific/Guam",
    address: "100 Synthetic Industrial Park Road, Building 7, Suite 300, Synthetic Village 96900",
    map_url: "https://maps.example.test/?q=synthetic-industrial-park-road-building-7-suite-300",
    phone: "+1 (671) 000-0200",
    contact_email: "island-desk-with-a-long-address@example.test",
    hours_json: {
      warehouse: [{ days: "Monday – Friday", hours: "7:30 AM – 4:30 PM ChST" }],
      office: [{ days: "Monday – Saturday", hours: "8:00 AM – 5:00 PM ChST" }],
    },
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media_id: null,
    hero_media_id: null,
    description: "Synthetic island branch description for layout checks.",
    sort_order: id,
    active: true,
    service_markets: [],
    created_at: T,
    updated_at: T,
  };
}

const ANNOUNCEMENTS: AdminAnnouncement[] = [
  // One that has ended, for the Ended tab (W1).
  {
    id: 53,
    title: "Synthetic Thanksgiving delivery schedule",
    body: "Synthetic body: deliveries moved to Friday.",
    cta_label: null,
    cta_url: null,
    branch_id: 2,
    branch_slug: "saipan",
    branch_name: "Saipan Branch",
    timezone: "Pacific/Saipan",
    starts_at: "2026-11-20T00:00:00Z",
    ends_at: "2026-11-28T00:00:00Z",
    active: true,
    status: "expired",
    publicly_visible: false,
    created_at: T,
    updated_at: T,
  },
  {
    id: 50,
    title: "Holiday warehouse hours for every island branch this season",
    body: "Synthetic body: the warehouse closes at noon on Friday and reopens Monday morning.",
    cta_label: "See island hours",
    cta_url: "https://ambros.example.test/oceania/a-very-long-path-segment-for-layout-checks",
    branch_id: null,
    branch_slug: null,
    branch_name: null,
    timezone: "Pacific/Guam",
    starts_at: T,
    ends_at: "2026-12-20T00:00:00Z",
    active: true,
    status: "live",
    publicly_visible: true,
    created_at: T,
    updated_at: T,
  },
  // A long notice, so the row's text has to give way to the buttons at tablet and desktop widths.
  {
    id: 52,
    title:
      "Typhoon season readiness: delivery schedules, warehouse hours and order cutoffs for every island",
    body: "Synthetic body: ".concat(
      "during typhoon condition readiness the warehouse may close early, deliveries move to the next open day, and orders placed after the cutoff ship once the all-clear is given. ".repeat(
        4,
      ),
    ),
    cta_label: null,
    cta_url: null,
    branch_id: null,
    branch_slug: null,
    branch_name: null,
    timezone: "Pacific/Guam",
    starts_at: T,
    ends_at: null,
    active: true,
    status: "live",
    publicly_visible: true,
    created_at: T,
    updated_at: T,
  },
  // One island's notice, so its row links to that island's page.
  {
    id: 51,
    title: "Guam warehouse inventory count closes the loading dock early on Thursday",
    body: "Synthetic body: deliveries resume Friday morning.",
    cta_label: null,
    cta_url: null,
    branch_id: 1,
    branch_slug: "guam",
    branch_name: "Guam Branch",
    timezone: "Pacific/Guam",
    starts_at: T,
    ends_at: "2099-12-20T00:00:00Z",
    active: true,
    status: "live",
    publicly_visible: true,
    created_at: T,
    updated_at: T,
  },
];

const BRAND: AdminBrand = {
  publicly_visible: true,
  id: 1,
  brand_category_id: 4,
  category_slug: "non-alcoholic",
  category_name: "Non-Alcoholic Beverages",
  regulated_category: false,
  slug: "synthetic-island-sparkling-water-extra-long-seasonal-name",
  name: "Synthetic Island Sparkling Water Extra Long Seasonal Name",
  supplier_name: "Synthetic Supplier Holdings International",
  brand_family_id: null,
  summary: "Synthetic summary.",
  tasting_notes: null,
  is_tobacco_corporate_only: false,
  logo_media_asset_id: null,
  logo_media: null,
  hero_media_asset_id: null,
  hero_media: null,
  new_until: null,
  is_new_arrival: false,
  territory_slugs: ["guam", "saipan"],
  service_market_ids: [],
  external_url: "https://brand.example.test/a-very-long-path-for-layout-checks",
  featured: true,
  sort_order: 10,
  active: true,
  is_sample: false,
  created_at: T,
  updated_at: T,
};

// A brand with a logo, so the Brands list shows a thumbnail beside the one without (slice W1).
const BRAND_WITH_LOGO: AdminBrand = {
  ...BRAND,
  publicly_visible: false,
  id: 2,
  slug: "synthetic-coconut-soda",
  name: "Synthetic Coconut Soda",
  featured: false,
  territory_slugs: ["guam"],
  logo_media_asset_id: 3,
  logo_media: {
    id: 3,
    object_key: "media/2026/synthetic-logo-large.webp",
    url: THUMB.url,
    thumb_url: THUMB.thumb_url,
    alt_text: "Synthetic coconut soda logo",
    license_status: "ambros_official",
    usage_scope: "open_corporate",
    depicts_alcohol_or_tobacco: false,
  },
  sort_order: 20,
};

const MILESTONES: AdminHistoryMilestone[] = [1, 2].map((id) => ({
  id,
  year_label: id === 1 ? "1949" : "1980",
  era_slug: `synthetic-stop-${id}`,
  map_stop: id === 1 ? "east_hagatna" : null,
  stop_location: "Synthetic Island Hub",
  title: `Synthetic milestone ${id} with a fairly long title for wrapping`,
  body: "Synthetic body.",
  media_id: null,
  media: null,
  sort_order: id * 10,
  active: true,
  created_at: T,
  updated_at: T,
}));

const DESK: AdminContactDesk = {
  id: 1,
  slug: "synthetic-wholesale-desk",
  name: "Wholesale and new business accounts desk",
  branch_id: 1,
  branch: { slug: "guam", name: "Guam Branch", territory_code: "GU" },
  brand_category_slugs: ["non-alcoholic"],
  description: "Synthetic desk description.",
  hours_text: "Monday – Friday, 8:00 AM – 5:00 PM ChST",
  phone: "+1 (671) 000-0202",
  whatsapp_e164: null,
  email: "wholesale-and-new-business-accounts@example.test",
  uses_main_line: false,
  main_line_phone: null,
  display_contact_name: null,
  is_demo_placeholder: false,
  position: 10,
  active: true,
  created_at: T,
  updated_at: T,
};

const POSTING: AdminJobPosting = {
  publicly_visible: true,
  id: 1,
  branch_id: 1,
  branch_slug: "guam",
  branch_name: "Guam Branch",
  application_form_template_id: 1,
  application_form_template_name: "Standard Employment Application",
  slug: "synthetic-warehouse-associate",
  title: "Synthetic Warehouse Associate and Forklift Operator (Night Shift)",
  department: "Warehouse & Logistics",
  employment_type: "full_time",
  location_label: "Synthetic Industrial Park, Guam",
  summary: "Synthetic summary.",
  responsibilities: null,
  qualifications: null,
  compensation_note: null,
  custom_fields_json: [],
  printable_pdf_url: null,
  application_pdf_url: "/api/v1/public/jobs/synthetic-warehouse-associate/application.pdf",
  status: "open",
  published_at: T,
  closes_at: null,
  sort_order: 10,
  is_sample: false,
  created_at: T,
  updated_at: T,
};

const APPLICATION: AdminJobApplication = {
  id: 100,
  public_reference: "APP-20261209-SYNTH1",
  job_posting_id: 1,
  job_slug: POSTING.slug,
  job_title: POSTING.title,
  branch_id: 1,
  branch_slug: "guam",
  branch_name: "Guam Branch",
  applicant_full_name: "Synthetic Applicant",
  applicant_email: "synthetic.applicant.with.a.long.address@example.test",
  applicant_phone: "+1 (671) 000-0203",
  applicant_address: null,
  answers_json: [],
  consent_attested: true,
  consent_attested_at: T,
  privacy_notice_version: "2026-12-09-v1",
  status: "new",
  internal_notes: null,
  retain_until: "2027-12-09T00:00:00Z",
  legal_hold: false,
  legal_hold_at: null,
  legal_hold_reason: null,
  reviewed_by_staff_user_id: null,
  reviewed_by_name: null,
  created_at: T,
  updated_at: T,
};

const PROMO_BRAND = {
  id: 1,
  name: "Synthetic Island Sparkling Water Extra Long Seasonal Name",
  slug: "synthetic-island-sparkling-water",
  category_slug: "non-alcoholic",
  brand_family_id: null,
};

const PROMOTION: AdminPromotion = {
  publicly_visible: true,
  id: 1,
  slug: "synthetic-holiday-twelve-pack-drop",
  title: "Synthetic holiday twelve-pack drop for every island store this season",
  summary: "Synthetic summary that is long enough to wrap on a phone screen twice.",
  kicker: "Holiday drop",
  timezone: "Pacific/Guam",
  starts_at: "2026-12-01T00:00:00Z",
  ends_at: "2027-01-05T00:00:00Z",
  status: "live",
  hero_media_id: null,
  hero_media: null,
  official_rules_markdown: "Rules",
  sase_amoe_instructions: "SASE",
  og_image_approved: false,
  og: {
    title: "Synthetic holiday drop",
    description: "Synthetic description",
    image_url: null,
    image_alt: "",
    default_card: true,
  },
  is_raffle_demo: false,
  active: true,
  is_sample: false,
  brand_ids: [1],
  brands: [PROMO_BRAND],
  created_at: T,
  updated_at: T,
};

// A running promotion with its photo, and an ended one: the thumbnails and the Ended tab (W1).
const PROMOTION_WITH_PHOTO: AdminPromotion = {
  ...PROMOTION,
  publicly_visible: false,
  id: 2,
  slug: "synthetic-island-cooler-giveaway",
  title: "Synthetic island cooler giveaway",
  hero_media_id: 3,
  hero_media: {
    id: 3,
    alt_text: "Synthetic cooler on the beach",
    usage_scope: "current_guam",
    license_status: "licensed",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    url: THUMB.url,
    thumb_url: THUMB.thumb_url,
  },
};

const ENDED_PROMOTION: AdminPromotion = {
  ...PROMOTION,
  publicly_visible: false,
  id: 3,
  slug: "synthetic-summer-drop",
  title: "Synthetic summer drop",
  starts_at: "2026-06-01T00:00:00Z",
  ends_at: "2026-07-01T00:00:00Z",
  status: "ended",
};

const CANDIDATE: AdminEventCandidate = {
  id: 1,
  source: "hafapass",
  external_id: "hp-synthetic-1",
  status: "candidate",
  title: "Synthetic sunset concert on the beach with three island bands and food trucks",
  slug: "synthetic-sunset-concert",
  starts_at: "2026-12-12T08:00:00Z",
  ends_at: "2026-12-12T12:00:00Z",
  venue: "Synthetic Beach Park Amphitheater, Synthetic Village",
  summary: "Synthetic summary.",
  category_label: "Music",
  organizer_name: "Synthetic Events Collective",
  price_from_cents: 2500,
  age_restriction: "21+",
  adults_only: true,
  hafapass_url: "https://tickets.example.test/events/synthetic-sunset-concert-with-a-long-path",
  synced_at: T,
  decided_at: null,
  curated_event: null,
};

const REWARD_ITEM: AdminRewardItem = {
  id: 1,
  slug: "synthetic-cap",
  title: "Synthetic embroidered island cap with an adjustable strap and long name",
  short_name: "Island cap",
  description: "Synthetic description.",
  kind: "merch",
  category: "hats",
  also_in: [],
  brand_id: 1,
  brand: { id: 1, name: PROMO_BRAND.name, slug: PROMO_BRAND.slug },
  points_cost: 120,
  sizes: [],
  stock_qty: 12,
  out_of_stock: false,
  per_member_limit: 1,
  draw_at: null,
  official_rules_url: null,
  sase_amoe_instructions: null,
  entries_open: null,
  is_new: true,
  on_ladder: false,
  image_path: null,
  image_alt: null,
  media_id: null,
  image_framed: false,
  image: { path: null, url: null, alt: "Synthetic embroidered island cap", framed: false },
  position: 10,
  active: true,
  is_sample: false,
  raffle_notice: null,
  prize_content_attested: true,
  updated_at: T,
};

/** Read endpoints for every screen beyond Staff, Roles, Legal pages, Leadership and Activity log. */
// An upcoming event on both sites, so its row links to its Ambros event page.
const EVENT: AdminCuratedEvent = {
  public_on: { ambros: true, current: true },
  id: 1,
  slug: "synthetic-harvest-festival",
  title: "Synthetic harvest festival at the village park",
  site_scope: "both",
  timezone: "Pacific/Guam",
  starts_at: "2099-06-01T08:00:00Z",
  ends_at: null,
  venue: "Synthetic Village Park",
  summary: "Synthetic summary.",
  rules_pdf_url: null,
  partner_link_url: null,
  source_kind: "curated",
  age_gate_21: false,
  branch_id: null,
  media_id: 3,
  media: THUMB,
  is_sample: true,
  active: true,
  created_at: T,
  updated_at: T,
};

// Last year's event on one island, without a photo, and a hidden one: the Past and Hidden tabs.
const PAST_EVENT: AdminCuratedEvent = {
  ...EVENT,
  public_on: { ambros: false, current: false },
  id: 2,
  slug: "synthetic-fishing-derby-last-year",
  title: "Synthetic fishing derby from last year with a long name for wrapping",
  site_scope: "ambros",
  starts_at: "2025-06-01T08:00:00Z",
  ends_at: "2025-06-01T12:00:00Z",
  branch_id: 2,
  branch_name: "Saipan Branch",
  media_id: null,
  media: null,
};

const HIDDEN_EVENT: AdminCuratedEvent = {
  ...EVENT,
  public_on: { ambros: false, current: false },
  id: 3,
  slug: "synthetic-wine-evening-draft",
  title: "Synthetic wine evening (draft)",
  site_scope: "current",
  age_gate_21: true,
  active: false,
};

export function screenReaders(): Partial<AdminApiClient> {
  const qrBatches: AdminRewardQrBatch[] = [
    {
      id: 1,
      public_reference: "QRB-20261209-SYNTH1",
      label: "Synthetic holiday twelve-pack cards for every island store",
      note: "Synthetic warehouse, pallet 3, going out to every island store before the holidays",
      brand: { id: 1, name: BRAND.name, slug: BRAND.slug },
      points_value: 25,
      codes_count: 5000,
      claimed_count: 1250,
      points_issued: 31250,
      claims_last_7_days: 340,
      last_claimed_at: T,
      status: "active",
      print_format: "pdf",
      print_status: "ready",
      print_file_expires_at: "2026-12-10T00:00:00Z",
      print_downloaded_at: null,
      print_downloaded_by: null,
      expires_at: "2027-03-01T00:00:00Z",
      expires_on: "2027-03-01",
      latest_expires_on: "2028-12-09",
      pdf_generated_at: T,
      voided_at: null,
      created_at: T,
    },
    {
      id: 2,
      public_reference: "QRB-20261208-SYNTH2",
      label: "Synthetic print company run",
      note: null,
      brand: { id: 1, name: BRAND.name, slug: BRAND.slug },
      points_value: 10,
      codes_count: 3000,
      claimed_count: 0,
      points_issued: 0,
      claims_last_7_days: 0,
      last_claimed_at: null,
      status: "active",
      print_format: "csv",
      print_status: "downloaded",
      print_file_expires_at: "2026-12-09T00:00:00Z",
      print_downloaded_at: T,
      print_downloaded_by: "Synthetic Marketing Lead With A Long Name",
      expires_at: "2027-03-01T00:00:00Z",
      expires_on: "2027-03-01",
      latest_expires_on: "2028-12-08",
      pdf_generated_at: T,
      voided_at: null,
      created_at: T,
    },
  ];
  const qrBatch = (id: number) => qrBatches.find((b) => b.id === id)!;
  const brandCategories: AdminBrandCategory[] = [
    {
      id: 1,
      slug: "beer",
      name: "Beer",
      description: null,
      regulated_category: true,
      sort_order: 10,
      active: true,
    },
    {
      id: 4,
      slug: "non-alcoholic",
      name: "Non-Alcoholic Beverages",
      description: null,
      regulated_category: false,
      sort_order: 40,
      active: true,
    },
  ];
  return {
    // The Overview's numbers (GET /admin/overview), as the Owner sees them.
    getOverview: async () => ({
      counts: {
        new_inquiries: 1,
        new_applications: 1,
        pickups_today: 2,
        photos_to_clear: 3,
        announcements_ending_soon: 1,
        low_stock_items: 4,
      },
      ending_soon_days: 7,
      low_stock_at: 5,
    }),
    getHomepage: async () => ({ homepage: readStored(HOMEPAGE_STORE_KEY, HOMEPAGE) }),
    updateHomepage: async (payload) => {
      recordPatch(HOMEPAGE_PATCHES_KEY, payload);
      // The mosaic list keeps its saved shape here (the harness checks the other fields).
      const saved = readStored(HOMEPAGE_STORE_KEY, HOMEPAGE);
      const next = {
        ...saved,
        ...payload,
        hero_mosaic_tiles: saved.hero_mosaic_tiles,
        updated_at: T,
      };
      window.sessionStorage.setItem(HOMEPAGE_STORE_KEY, JSON.stringify(next));
      return { homepage: next };
    },
    listBranches: async () => ({
      branches: [branch(1, "Ambros Inc. · Guam Headquarters"), branch(2, "MarPac Inc. · Saipan")],
      can_manage_all_branches: true,
    }),
    listAnnouncements: async () => ({
      announcements: ANNOUNCEMENTS,
      branches: BRANCH_REFS,
      can_manage_global: true,
    }),
    listBrands: async () => ({
      brands: [BRAND, BRAND_WITH_LOGO],
      brand_categories: brandCategories,
      branches: BRANCH_REFS,
      service_markets: [],
      guam_date: "2026-12-09",
    }),
    listBrandCategories: async () => ({ brand_categories: brandCategories }),
    listHistoryMilestones: async () => ({
      history_milestones: readStored(MILESTONES_STORE_KEY, MILESTONES),
    }),
    updateHistoryMilestone: async (id, payload) => {
      recordPatch(MILESTONE_PATCHES_KEY, { id, ...payload });
      const all = readStored(MILESTONES_STORE_KEY, MILESTONES).map((m) =>
        m.id === id ? { ...m, ...payload, updated_at: T } : m,
      );
      window.sessionStorage.setItem(MILESTONES_STORE_KEY, JSON.stringify(all));
      return { history_milestone: all.find((m) => m.id === id)! };
    },
    listContactDesks: async () => ({
      contact_desks: [DESK],
      branches: BRANCH_REFS.map((b) => ({ id: b.id, slug: b.slug, name: b.name, phone: null })),
      brand_categories: [
        { slug: "non-alcoholic", name: "Non-Alcoholic Beverages", regulated_category: false },
      ],
      can_manage_all_branches: true,
    }),
    listCommunityInitiatives: async () => ({
      community_initiatives: [
        {
          id: 1,
          slug: "synthetic-recycling",
          title: "Synthetic school recycling program across every island",
          metric_highlight: "11M+ cans recycled",
          body: "Synthetic body.",
          media_id: 3,
          media: THUMB,
          sort_order: 10,
          active: true,
          created_at: T,
          updated_at: T,
        },
        // A hidden program: no website link, so its row has only the staff buttons.
        {
          id: 2,
          slug: "synthetic-reef-cleanup",
          title: "Synthetic reef cleanup with volunteers from every island branch",
          metric_highlight: null,
          body: "Synthetic body.",
          media_id: null,
          sort_order: 20,
          active: false,
          created_at: T,
          updated_at: T,
        },
      ],
    }),
    listCuratedEvents: async () => ({
      curated_events: [PAST_EVENT, EVENT, HIDDEN_EVENT],
      branches: BRANCH_REFS,
    }),
    listEventCandidates: async () => ({
      event_candidates: [CANDIDATE],
      counts: { candidate: 1 },
      feed: { configured: false, web_base_url: null, last_synced_at: null },
      can_manage: true,
    }),
    listOutboundClicks: async () => ({ outbound_clicks: [] }),
    listApplicationFormTemplates: async () => ({
      application_form_templates: [
        {
          id: 1,
          branch_id: null,
          branch_slug: null,
          branch_name: null,
          slug: "standard-application",
          name: "Standard Employment Application",
          description: "Synthetic template",
          fields_json: [],
          active: true,
          created_at: T,
          updated_at: T,
        },
      ],
      branches: BRANCH_REFS,
      can_manage_global: true,
    }),
    listJobPostings: async () => ({
      job_postings: [POSTING],
      branches: BRANCH_REFS,
      templates: [
        {
          id: 1,
          slug: "standard-application",
          name: "Standard Employment Application",
          branch_id: null,
        },
      ],
      can_manage_all_branches: true,
    }),
    listJobApplications: async () => ({
      job_applications: [APPLICATION],
      meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1 },
    }),
    listPromotions: async () => ({
      promotions: [PROMOTION, PROMOTION_WITH_PHOTO, ENDED_PROMOTION],
      eligible_brands: [PROMO_BRAND],
      hero_media_options: [
        {
          id: 4,
          alt_text: VERY_LONG_ALT,
          usage_scope: "open_corporate",
          license_status: "ambros_official",
          depicts_alcohol_or_tobacco: false,
          needs_supplier_clearance: true,
          url: null,
        },
      ],
      compliance_template: {
        version: "test",
        placeholders: [],
        mailing_address_placeholder: "[address]",
        official_rules_markdown: "Rules",
        sase_amoe_instructions: "SASE",
      },
      can_manage: true,
    }),
    // Slice Q6: a small stateful QR batch list, so the e2e check can download a card file once.
    listRewardQrBatches: async () => ({
      reward_qr_batches: qrBatches.map((b) => ({ ...b })),
      eligible_brands: [{ id: 1, name: BRAND.name, slug: BRAND.slug }],
      can_manage: true,
      limits: {
        codes_count: { min: 1, max: 5000 },
        points_value: { min: 1, max: 1000 },
        note: { max: 500 },
        file_hours: 24,
      },
    }),
    downloadRewardQrBatchFile: async (id) => {
      const batch = qrBatch(id);
      if (batch.print_status !== "ready") {
        throw new AdminApiError({
          status: 409,
          error: "conflict",
          code: "reward_qr_file_already_downloaded",
          message: "The card file was already downloaded once.",
        });
      }
      Object.assign(batch, { print_status: "downloaded", print_downloaded_at: T });
      return {
        download_url: `data:application/pdf;base64,${btoa("%PDF-1.4 synthetic")}`,
        filename: `current-guam-qr-cards-${batch.public_reference.toLowerCase()}.pdf`,
        content_type: "application/pdf",
        expires_in: 120,
        reward_qr_batch: { ...batch },
      };
    },
    updateRewardQrBatchNote: async (id, note) => {
      const batch = Object.assign(qrBatch(id), { note: note || null });
      return { reward_qr_batch: { ...batch } };
    },
    extendRewardQrBatch: async (id, expiresOn) => {
      const batch = Object.assign(qrBatch(id), { expires_on: expiresOn });
      return { reward_qr_batch: { ...batch } };
    },
    voidRewardQrBatch: async (id) => {
      const batch = Object.assign(qrBatch(id), { status: "void" as const, voided_at: T });
      return { reward_qr_batch: { ...batch } };
    },
    listRewardItems: async () => ({
      reward_items: [REWARD_ITEM],
      eligible_brands: [{ id: 1, name: PROMO_BRAND.name, slug: PROMO_BRAND.slug }],
      categories: [{ id: 1, slug: "hats", name: "Hats", active: true, system: false }],
      raffle_notice: "Synthetic raffle notice",
      bookable_store_count: 7,
      platform_mode: "preview",
      can_manage: true,
    }),
    listPickupStores: async () => ({
      pickup_stores: [
        {
          id: 1,
          slug: "synthetic-store",
          name: "Synthetic Village Convenience Store And Gas Station",
          village: "Synthetic Village",
          address: "100 Synthetic Marine Corps Drive, Synthetic Village 96900",
          hours_text: "Monday – Saturday, 9:00 AM – 6:00 PM",
          pickup_weekdays: [1, 3, 5],
          sort_order: 10,
          active: true,
        },
      ],
      can_manage: true,
    }),
    listRewardRedemptions: async () => ({ reward_redemptions: [], can_manage: true }),
  };
}
