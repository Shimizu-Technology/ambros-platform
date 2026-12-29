import type { Page, Route } from "@playwright/test";

// Synthetic Rewards shop catalog (`GET /api/v1/public/rewards_catalog`, p2.06), mirroring the
// sample seed: 18 merch and raffle items and 7 pickup stores. No real store names or addresses.

const DAY_MS = 24 * 3600 * 1000;
const NOTICE = "Demo — Official Rules / AMOE required before live launch";

export interface CatalogItemRow {
  id: string;
  title: string;
  short_name: string;
  description: string | null;
  kind: "merch" | "raffle";
  category: string;
  also_in: string[];
  points_cost: number;
  sizes: string[];
  stock_qty: number | null;
  out_of_stock: boolean;
  per_member_limit: number | null;
  draw_at: string | null;
  is_new: boolean;
  on_ladder: boolean;
  image: { path: string | null; url: string | null; alt: string; framed: boolean };
  raffle_notice: string | null;
}

type Seed = [
  id: string,
  title: string,
  shortName: string,
  category: string,
  points: number,
  stock: number,
  extra?: Partial<CatalogItemRow>,
];

const SIZES = ["S", "M", "L", "XL", "2XL"];
const SEEDS: Seed[] = [
  ["raffle-canopy", "Budweiser 10′ × 10′ Canopy", "canopy", "raffle", 20, 1, { on_ladder: true }],
  ["raffle-cooler", "Budweiser CSR Rolling Cooler Cart", "cooler cart", "raffle", 20, 1],
  ["raffle-speaker", "Bud Light Super Bowl LXI Speaker", "speaker", "raffle", 20, 1],
  [
    "fokai-towel",
    "Budweiser × Fōkai Mini Towel",
    "Fōkai towel",
    "outdoor",
    40,
    40,
    { on_ladder: true },
  ],
  ["bl-trucker", "Bud Light Trucker Hat", "trucker hat", "hats", 80, 30, { on_ladder: true }],
  [
    "fokai-umbrella",
    "Budweiser × Fōkai Umbrella",
    "Fōkai umbrella",
    "outdoor",
    100,
    42,
    { per_member_limit: 1 },
  ],
  [
    "bud-stein",
    "Budweiser 150th Holiday Stein",
    "holiday stein",
    "holiday",
    120,
    20,
    { is_new: true, on_ladder: true },
  ],
  ["bud-winter-hat", "Budweiser Winter 2026 Hat", "winter hat", "hats", 130, 20, { is_new: true }],
  [
    "bl-summer-tee",
    "Bud Light Easy To Drink T-Shirt",
    "Bud Light tee",
    "shirts",
    130,
    25,
    { sizes: SIZES },
  ],
  ["bl-nfl-hat", "Bud Light × NFL Snapback Hat", "NFL snapback", "hats", 130, 15],
  [
    "bud-holiday-tee",
    "Budweiser Holiday Can T-Shirt",
    "holiday tee",
    "shirts",
    140,
    25,
    { is_new: true, also_in: ["holiday"], sizes: SIZES },
  ],
  ["bl-nfl-tee", "Bud Light × NFL T-Shirt", "NFL tee", "shirts", 140, 25, { sizes: SIZES }],
  [
    "bud-corduroy-hat",
    "Budweiser 150th Corduroy Hat",
    "corduroy hat",
    "hats",
    160,
    15,
    { on_ladder: true },
  ],
  [
    "mich-golf-tee",
    "Michelob Ultra Golf Club T-Shirt",
    "golf tee",
    "shirts",
    165,
    20,
    { sizes: SIZES },
  ],
  ["bad-day-hat", "Bad Day To Be A Budweiser Hat", "Bad Day hat", "hats", 175, 10],
  [
    "mich-umbrella",
    "Michelob Ultra 62″ MVP Umbrella",
    "MVP umbrella",
    "outdoor",
    185,
    12,
    { is_new: true },
  ],
  ["bud-henley", "Budweiser Baseball Henley", "henley", "shirts", 220, 0, { sizes: SIZES }],
  [
    "king-grill-tee",
    "Budweiser King Of The Grill T-Shirt",
    "grill tee",
    "shirts",
    240,
    20,
    { sizes: SIZES },
  ],
];

export function catalogItems(now = Date.now()): CatalogItemRow[] {
  const draws: Record<string, number> = {
    "raffle-canopy": 10,
    "raffle-cooler": 22,
    "raffle-speaker": 52,
  };
  return SEEDS.map(([id, title, shortName, category, points, stock, extra]) => {
    const raffle = category === "raffle";
    return {
      id,
      title,
      short_name: shortName,
      description: null,
      kind: raffle ? "raffle" : "merch",
      category,
      also_in: [],
      points_cost: points,
      sizes: [],
      stock_qty: raffle ? null : stock,
      out_of_stock: !raffle && stock <= 0,
      per_member_limit: null,
      draw_at: raffle ? new Date(now + (draws[id] ?? 10) * DAY_MS).toISOString() : null,
      is_new: false,
      on_ladder: false,
      image: { path: `merch/${id}.webp`, url: null, alt: title, framed: false },
      raffle_notice: raffle ? NOTICE : null,
      ...extra,
    };
  });
}

export const CATALOG_STORES = [
  ["synthetic-tamuning", "Tamuning Pickup Point", "Tamuning"],
  ["synthetic-dededo", "Dededo Pickup Point", "Dededo"],
  ["synthetic-hagatna", "Hagatna Pickup Point", "Hagatna"],
  ["synthetic-mangilao", "Mangilao Pickup Point", "Mangilao"],
  ["synthetic-barrigada", "Barrigada Pickup Point", "Barrigada"],
  ["synthetic-yigo", "Yigo Pickup Point", "Yigo"],
  ["synthetic-agat", "Agat Pickup Point", "Agat"],
].map(([id, name, village]) => ({
  id: id!,
  name: name!,
  village: village!,
  address: `Sample address, ${village}`,
  hours_text: "Pickups 10 AM – 6 PM",
  pickup_weekdays: [0, 1, 2, 3, 4, 5, 6],
}));

export function catalogBody(items: CatalogItemRow[] = catalogItems()) {
  return {
    items,
    points_per_pack: 10,
    categories: [
      { id: "new", label: "New this week" },
      { id: "hats", label: "Hats" },
      { id: "shirts", label: "Shirts" },
      { id: "outdoor", label: "Outdoor" },
      { id: "holiday", label: "Holiday" },
      { id: "raffle", label: "Prize drawings" },
      { id: "all", label: "All" },
    ],
    stores: CATALOG_STORES,
    pickup_windows: [
      { id: "am", label: "10 AM – 12 PM", starts_hour: 10, ends_hour: 12 },
      { id: "mid", label: "1 – 3 PM", starts_hour: 13, ends_hour: 15 },
      { id: "pm", label: "4 – 6 PM", starts_hour: 16, ends_hour: 18 },
    ],
    booking_horizon_days: 21,
    hold_days: 7,
    raffle_notice: NOTICE,
    eligibility_note: "Rewards are for Guam residents 21 and older.",
  };
}

interface StubStore {
  id: string;
  pickup_weekdays?: number[];
  pickup_windows?: { id: string; label: string }[];
}

/**
 * Slice R4: a store's open visit days, as `GET /api/v1/rewards/visit_days` answers them. Starts
 * tomorrow in Guam (UTC+10) so every window is open whatever time the suite runs, and runs 14 days
 * on the store's pickup weekdays.
 */
export function visitDaysBody(catalog: unknown, storeId: string, now = Date.now()) {
  const body = catalog as {
    stores?: StubStore[];
    pickup_windows?: { id: string; label: string }[];
  };
  const store = body.stores?.find((s) => s.id === storeId);
  const windows = store?.pickup_windows ?? body.pickup_windows ?? [];
  const guamToday = new Date(now + 10 * 3600_000);
  const days = [];
  for (let i = 1; i <= 14 && store; i += 1) {
    const d = new Date(
      Date.UTC(guamToday.getUTCFullYear(), guamToday.getUTCMonth(), guamToday.getUTCDate() + i),
    );
    if (!(store.pickup_weekdays ?? []).includes(d.getUTCDay())) continue;
    days.push({
      date: d.toISOString().slice(0, 10),
      windows: windows.map((w) => ({ id: w.id, label: w.label, open: true, reason: null })),
    });
  }
  return { pickup_store_id: storeId, days };
}

/**
 * Serves the catalog (the live build reads it for the Rewards and Shop tabs), and each store's
 * visit days from the same body.
 */
export async function stubCatalog(page: Page, body: () => unknown = () => catalogBody()) {
  await page.route("**/api/v1/public/rewards_catalog", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body()),
    }),
  );
  await page.route("**/api/v1/rewards/visit_days*", (route: Route) => {
    const storeId = new URL(route.request().url()).searchParams.get("pickup_store_id") ?? "";
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(visitDaysBody(body(), storeId)),
    });
  });
}
