import fs from "node:fs";
import https from "node:https";
import { catalogBody } from "../fixtures/current-catalog.ts";
import { relativeFeed } from "../fixtures/current-events.ts";
import { dropPhoto, promotionRow } from "../fixtures/current-promotions.ts";

// The synthetic public API both preview builds talk to during the Lighthouse run (p3.02).
// Lighthouse can't use Playwright's page.route stubs, so this serves the same shapes the e2e
// specs stub, over HTTPS on 127.0.0.1 (both apps drop media that isn't https, so plain HTTP would
// measure Ambros without its hero photo). Current's promotion has no photo unless `dropPhoto` is on
// (run.ts's report-only runs); it is then real WebP files at the API's sizes. Other media are labelled SVGs: photos carry about 120 KB of
// shapes, merch about 20 KB, like the compressed variants production serves, so the largest image
// costs what a real one would. Every path it
// doesn't know is logged and answered 404, so a route that starts calling a new endpoint shows
// up in the run log instead of quietly scoring an error state.

const GUAM_HQ = {
  id: 1,
  slug: "guam-hq",
  name: "Guam Headquarters",
  territory_code: "GU",
  timezone: "Pacific/Guam",
};

function media(origin: string, id: number, key: string, alt: string, scope: string) {
  return {
    id,
    object_key: key,
    url: `${origin}/media/${key}`,
    alt_text: alt,
    license_status: "licensed",
    usage_scope: scope,
  };
}

export function siteSettings(origin: string) {
  return {
    hero_eyebrow: "Ambros Inc. · Family-owned since 1949",
    hero_headline: "Generations serving Micronesia.",
    hero_subheadline: "Synthetic support line for the Lighthouse run.",
    hero_then_label: "Synthetic Road · 1960s",
    hero_now_label: "Synthetic Park · Today",
    hero_then_media: null,
    hero_now_media: null,
    hero_mosaic: {
      target: media(
        origin,
        1,
        "lighthouse/harmon.jpg",
        "Synthetic Harmon headquarters photo",
        "open_corporate",
      ),
      tiles: [],
    },
    then_now_heading: "Same family. New address.",
    then_now_lede: "Synthetic line under the heading.",
    company_cards: [
      { branch_slug: "guam-hq", name: "Ambros Inc.", detail: "Synthetic HQ", label: "Guam" },
      { branch_slug: "saipan-marpac", name: "MarPac", detail: "Synthetic", label: "Saipan" },
      { branch_slug: "palau-shimbros", name: "Shimbros", detail: "Synthetic", label: "Palau" },
      { branch_slug: "american-samoa-sopac", name: "SoPac", detail: "Synthetic", label: "Samoa" },
    ],
    headquarters: {
      name: "Synthetic Guam HQ",
      address: "Sample address, Harmon\nTamuning, Guam 96913",
      phone: "(671) 000-0100",
      map_url: null,
    },
    brand_count: 42,
    responsible_drinking_notice: "21+ · Enjoy responsibly",
    terms_markdown: "# Terms",
    privacy_markdown: "# Privacy",
    applicant_privacy_notice: "Synthetic applicant notice.",
    footer_greeting: "Håfa adai.",
  };
}

const CATEGORIES = (
  [
    ["beer", "Beer & Malt Beverages", true],
    ["wine", "Wine & Champagne", true],
    ["liquor", "Spirits & Liquor", true],
    ["non-alcoholic", "Non-Alcoholic Beverages", false],
    ["sweets-snacks", "Sweets & Snacks", false],
    ["tobacco", "Tobacco (Corporate)", true],
    ["specialty-other", "Specialty, Household & Industrial", false],
  ] as [string, string, boolean][]
).map(([slug, name, regulated], i) => ({
  id: i + 1,
  slug,
  name,
  description: `Synthetic ${name.toLowerCase()} division.`,
  regulated_category: regulated,
  sort_order: (i + 1) * 10,
  brand_count: 6,
}));

function brands(origin: string) {
  return CATEGORIES.filter((c) => c.slug !== "tobacco").flatMap((cat, ci) =>
    Array.from({ length: 6 }, (_, i) => {
      const id = 100 + ci * 10 + i;
      return {
        id,
        slug: `synthetic-${cat.slug}-${i + 1}`,
        name: `Synthetic ${cat.name.split(" ")[0]} ${i + 1}`,
        supplier_name: "Synthetic Supplier",
        category_slug: cat.slug,
        category_name: cat.name,
        summary: "Synthetic brand.",
        is_tobacco_corporate_only: false,
        logo_media: media(
          origin,
          id,
          `brands/logo-${id}.svg`,
          `Synthetic brand ${id} logo`,
          "open_corporate",
        ),
        is_new_arrival: i === 0,
        territory_slugs: ["guam-hq"],
        service_market_ids: [],
        featured: i < 2,
        sort_order: id,
      };
    }),
  );
}

/** /brands/:slug: the brand, its division and the rest of its division as related brands. */
function brandDetail(origin: string, slug: string) {
  const all = brands(origin);
  const brand = all.find((b) => b.slug === slug);
  if (!brand) return null;
  const division = CATEGORIES.find((c) => c.slug === brand.category_slug)!;
  const title = `${brand.name} · Ambros Inc.`;
  return {
    brand,
    og: {
      title,
      description: brand.summary,
      image_url: null,
      og_title: title,
      og_description: brand.summary,
      og_image: null,
      age_restricted: false,
    },
    territories: [{ id: GUAM_HQ.id, slug: GUAM_HQ.slug, name: GUAM_HQ.name, territory_code: "GU" }],
    service_markets: [],
    division: {
      slug: division.slug,
      name: division.name,
      description: division.description,
      brand_count: division.brand_count,
    },
    related_brands: all
      .filter((b) => b.category_slug === brand.category_slug && b.slug !== slug)
      .map(({ id, slug: s, name, supplier_name, category_slug, category_name, logo_media }) => ({
        id,
        slug: s,
        name,
        supplier_name,
        category_slug,
        category_name,
        logo_media,
        is_new_arrival: false,
      })),
  };
}

const EVENT = {
  id: 90,
  slug: "synthetic-community-cleanup",
  title: "Synthetic Community Cleanup",
  site_scope: "ambros",
  timezone: "Pacific/Guam",
  starts_at: "2027-09-12T00:00:00Z",
  ends_at: "2027-09-12T04:00:00Z",
  venue: "Synthetic Beach Park",
  summary: "Synthetic beach cleanup with the Ambros family.",
  rules_pdf_url: null,
  partner_link_url: null,
  source_kind: "curated",
  age_gate_21: false,
  is_sample: true,
  branch: { id: 1, slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU" },
  media: null,
};

const JOB = {
  id: 7,
  slug: "synthetic-warehouse-associate",
  title: "Synthetic Warehouse Associate",
  department: "Warehouse",
  employment_type: "full_time",
  location_label: "Synthetic Industrial Park, Guam",
  summary: "Synthetic job fixture.",
  compensation_note: null,
  application_pdf_url: "/api/v1/public/jobs/synthetic-warehouse-associate/application.pdf",
  has_external_pdf: false,
  published_at: "2026-12-01T00:00:00Z",
  closes_at: null,
  branch: GUAM_HQ,
};

const MILESTONES = [
  ["1949", "East Hagåtña, Guam", "east_hagatna"],
  ["1974", "Saipan, CNMI", "saipan"],
  ["1988", "Koror, Palau", "palau"],
  ["2008", "Harmon, Guam", null],
].map(([year, place, mapStop], i) => ({
  id: i + 1,
  era_slug: `synthetic-${i + 1}`,
  year_label: year,
  stop_location: place,
  title: `Synthetic stop ${year}`,
  body: "Synthetic body.",
  sort_order: (i + 1) * 10,
  media: null,
  map_stop: mapStop,
  big_number: null,
  big_number_caption: null,
}));

export const SYNTHETIC_DROP_SLUG = "synthetic-promo-1";

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-1",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
  refresh_token_expires_at: "2099-01-01T00:00:00Z",
};

const CONSUMER = {
  public_reference: "CGR-SYNTHETIC5",
  status: "active",
  phone_masked: "•••-•••-0000",
  age_verified: true,
  sms_marketing_opt_in: false,
  email: null,
  email_verified: false,
  email_marketing_opt_in: false,
};

/**
 * A labelled SVG so a screenshot shows where each image sits, padded with `bytes` of
 * deterministic shapes so it weighs what a real photo variant would.
 */
function svg(label: string, width: number, height: number, bytes = 0) {
  const shapes: string[] = [];
  let seed = width * 7919 + height;
  const next = (max: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % max;
  };
  for (let size = 0; size < bytes;) {
    const shape = `<rect x="${next(width)}" y="${next(height)}" width="${next(60) + 4}" height="${next(60) + 4}" fill="#${next(0xffffff).toString(16).padStart(6, "0")}" opacity=".${next(9) + 1}"/>`;
    shapes.push(shape);
    size += shape.length;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#EBE3D6"/>${shapes.join("")}<text x="50%" y="50%" font-family="sans-serif" font-size="${Math.round(height / 6)}" fill="#1C1916" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;
}

const DROP_PHOTO_FILE = /^\/media\/drop-photo\/(thumb|medium|large)\.webp$/;

function route(
  origin: string,
  method: string,
  url: URL,
  withDropPhoto: boolean,
): [number, unknown] | null {
  const p = url.pathname.replace(/\/+$/, "");
  const now = Date.now();
  const hero = withDropPhoto ? dropPhoto(`${origin}/media`) : null;
  if (method === "GET") {
    const brandSlug = /^\/api\/v1\/public\/brands\/([^/]+)$/.exec(p)?.[1];
    if (brandSlug) {
      const found = brandDetail(origin, brandSlug);
      return found ? [200, found] : [404, { error: "not_found" }];
    }
    switch (p) {
      case "/api/v1/public/site_settings":
        return [200, { site_settings: siteSettings(origin) }];
      case "/api/v1/public/brand_categories":
        return [200, { brand_categories: CATEGORIES }];
      case "/api/v1/public/brands": {
        const cat = url.searchParams.get("category") ?? "";
        const rows = brands(origin).filter((b) => !cat || b.category_slug === cat);
        return [200, { brands: rows, guam_date: "2026-12-12" }];
      }
      case "/api/v1/public/events":
        return [200, { events: [EVENT] }];
      case `/api/v1/public/events/${EVENT.slug}`:
        return [
          200,
          {
            event: EVENT,
            og: {
              title: `${EVENT.title} · Ambros Inc.`,
              description: EVENT.summary,
              image_url: null,
              age_restricted: false,
            },
          },
        ];
      case "/api/v1/public/jobs":
        return [200, { jobs: [JOB], departments: ["Warehouse"], platform_mode: "preview" }];
      case "/api/v1/public/branches":
        return [200, { branches: [{ ...GUAM_HQ, service_markets: [], announcements: [] }] }];
      case "/api/v1/public/history_milestones":
        return [200, { history_milestones: MILESTONES }];
      case "/api/v1/public/leadership_profiles":
        return [200, { leadership_profiles: [] }];
      case "/api/v1/public/community_initiatives":
        return [200, { community_initiatives: [] }];
      case "/api/v1/public/contact_desks":
        return [200, { contact_desks: [] }];
      case "/api/v1/public/announcements":
        return [200, { announcements: [] }];
      case "/api/v1/public/promotions":
        return [200, { promotions: [promotionRow(1, { hero }, now), promotionRow(2, {}, now)] }];
      case `/api/v1/public/promotions/${SYNTHETIC_DROP_SLUG}`:
        return [200, { promotion: promotionRow(1, { hero }, now) }];
      case "/api/v1/public/current_events":
        return [200, { events: relativeFeed(now) }];
      case "/api/v1/public/rewards_catalog":
        return [200, catalogBody()];
      case "/api/v1/rewards/me":
        return [200, { consumer: CONSUMER, age_verified: true, points_balance: 200 }];
      case "/api/v1/rewards/redemptions":
        return [200, { redemptions: [], points_balance: 200 }];
      case "/api/v1/rewards/notify_interests":
        return [200, { interests: [] }];
      case "/api/v1/rewards/history":
        return [200, { history: [], history_next: null, points_balance: 200 }];
    }
  }
  if (method === "POST" && p === "/api/v1/rewards/token/refresh")
    return [200, { session: SESSION }];
  return null;
}

export interface MockApi {
  origin: string;
  /** Paths served since the last reset, e.g. to prove a signed-in run reached /rewards/me. */
  hits: string[];
  unknown: string[];
  /** Gives the running promotion its photo. Off, as in the gated runs, until someone sets it. */
  dropPhoto: boolean;
  close(): Promise<void>;
}

/** `tls` is the PEM key and certificate for 127.0.0.1 (run.ts makes a throwaway pair per run). */
export function startMockApi(port: number, tls: { key: string; cert: string }): Promise<MockApi> {
  const origin = `https://127.0.0.1:${port}`;
  const hits: string[] = [];
  const unknown: string[] = [];
  const api: MockApi = {
    origin,
    hits,
    unknown,
    dropPhoto: false,
    close: () => new Promise((done) => server.close(() => done())),
  };
  const server = https.createServer(tls, (req, res) => {
    const url = new URL(req.url ?? "/", origin);
    // The app sends credentials to the Rewards refresh routes (the httpOnly cookie), which a "*"
    // origin can't answer: echo the page's origin, as the real API does for the Current app.
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (url.pathname.startsWith("/media/")) {
      hits.push(url.pathname);
      const dropFile = DROP_PHOTO_FILE.exec(url.pathname)?.[1];
      if (dropFile) {
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Cache-Control": "public, max-age=31536000, immutable",
        });
        res.end(fs.readFileSync(`e2e/fixtures/drop-photo/${dropFile}.webp`));
        return;
      }
      const [w, h, label, bytes] = /current-logo/.test(url.pathname)
        ? [350, 149, "Logo", 0]
        : /hero|harmon|photo/.test(url.pathname)
          ? [1200, 800, "Synthetic photo", 120_000]
          : /merch\//.test(url.pathname)
            ? [600, 600, "Synthetic merch", 20_000]
            : [320, 160, "Logo", 0];
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
      res.end(svg(label, w, h, bytes));
      return;
    }
    const answer = route(origin, req.method ?? "GET", url, api.dropPhoto);
    if (!answer) {
      unknown.push(`${req.method} ${url.pathname}`);
      res.writeHead(404, { "Content-Type": "application/json" }).end('{"error":"not_found"}');
      return;
    }
    hits.push(url.pathname);
    res.writeHead(answer[0], { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(answer[1]));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(api));
  });
}
