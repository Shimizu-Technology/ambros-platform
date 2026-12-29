/**
 * The Rewards shop (p2.06). The live catalog client reads `GET /api/v1/public/rewards_catalog`
 * (items, pickup stores, pickup windows) once and serves both the catalog and the store list from
 * that one response. The live pickup client books through the member's Rewards session:
 *   POST /api/v1/rewards/redemptions               a pickup or raffle entries → code + balance
 *   GET  /api/v1/rewards/redemptions               the member's pickups and entries
 *   POST /api/v1/rewards/redemptions/:code/cancel  cancel a pending pickup → points back
 * Without an API base (local dev), the demo fixtures stand in. The preview's demo member always
 * books against the fixture client (AppState picks it), so demo taps never touch the ledger.
 */
import { getApiBaseUrl, getMediaBaseUrl } from "../lib/config";
import {
  createRewardsApi,
  RewardsApiError,
  type ApiHistoryRow,
  type ApiRedemption,
  type ApiWin,
  type RewardsApi,
} from "../lib/rewardsApi";
import { CATALOG_FEED, STARTUP_CREDENTIALS } from "../lib/startupFeeds";
import { demoVisitDays, visitDayLabels, type VisitDay } from "../lib/visitDays";
import { mediaOriginUrl, photoSizes } from "./promotions";
import type {
  Catalog,
  CatalogCategory,
  PhotoSize,
  PickupStore,
  PickupWindow,
  RewardItem,
} from "./types";

export interface CatalogClient {
  readonly source: "live" | "demo";
  getCatalog(): Promise<Catalog>;
}

export interface PickupBooking {
  itemId: string;
  storeId: string;
  /** YYYY-MM-DD in Guam */
  day: string;
  windowId: string;
  size?: string | null;
  /** Optional receipt address (sent once, never stored here). */
  receiptEmail?: string;
  /** The points the member confirmed, and the intent key that makes a retry safe. */
  expectedPoints?: number;
  requestKey?: string;
}

export interface RaffleEntryOptions {
  expectedPoints?: number;
  requestKey?: string;
}

/** What a booking or entry returns. `balance` is null for the demo client (spend locally). */
export interface RedeemResult {
  /** The redemption's server status (a replay can come back already cancelled or expired). */
  status?: ApiRedemption["status"];
  replayed?: boolean;
  confirmationCode: string;
  balance: number | null;
  /** null: unknown (a replay). */
  receiptQueued?: boolean | null;
  /** A pickup's hold end (ISO), when the server sent it. */
  expiresAt?: string | null;
  /** Slice R4: whether the member can still cancel or move the visit (the server's answer). */
  cancellable?: boolean;
  reschedulable?: boolean;
}

/**
 * What to tell a member whose retried booking comes back already closed (the first try went
 * through, then the pickup ended before the retry's answer arrived).
 */
export function replayedBookingMessage(status: ApiRedemption["status"]): string {
  switch (status) {
    case "fulfilled":
      return "This pickup was already booked, and it has since been picked up.";
    case "no_show":
      return "This pickup was already booked, and it was since marked as not collected. Your points came back.";
    case "expired":
      return "This pickup was already booked, and it has since expired. Your points came back.";
    case "cancelled":
      return "This pickup was already booked, and it has since been cancelled. Your points came back.";
    default:
      return "This pickup was already booked, and it has since ended.";
  }
}

/** A member's pickup or raffle entry, as the Rewards tab lists it. */
export interface MemberRedemption {
  code: string;
  kind: "pickup" | "raffle_entry";
  status: ApiRedemption["status"];
  itemId: string;
  /** Enough to show a pending pickup whose item has left the public catalog. */
  itemName: string;
  itemShortName: string;
  itemPoints: number;
  imagePath: string | null;
  /** The item's media photo, only on the media host (never an arbitrary address). */
  imageUrl: string | null;
  imageAlt: string;
  size: string | null;
  entries: number;
  storeName: string | null;
  /** Slice R4: the store's id (slug) and address, for the visit card. */
  storeId?: string | null;
  storeAddress?: string | null;
  /** YYYY-MM-DD in Guam. */
  day: string | null;
  windowId?: string | null;
  windowLabel: string | null;
  /** When the visit window starts (ISO): changing or cancelling ends then. */
  windowStartsAt?: string | null;
  cancellable: boolean;
  /** The member can still move the visit to another day or time. */
  reschedulable?: boolean;
  /** Staff marked the visit missed; the points are held until the store rebooks it. */
  visitMissed?: boolean;
  /** When a pending pickup stops being held (ISO), or null. */
  expiresAt?: string | null;
  /** A drawing winner's free prize pickup (slice D1). */
  prize?: boolean;
}

/** One of the member's own drawing wins (slice D1), for the "You won" card. */
export interface MemberWin {
  id: number;
  itemTitle: string;
  status: ApiWin["status"];
  claimBy: string;
  pickupCode: string | null;
}

export interface PrizeBooking {
  storeId: string;
  day: string;
  windowId: string;
  requestKey?: string;
}

/** A page of the member's points history (slice M5). */
export interface MemberHistoryPage {
  rows: ApiHistoryRow[];
  next: string | null;
}

export interface PickupClient {
  readonly source: "live" | "demo";
  listStores(): Promise<PickupStore[]>;
  windows(): PickupWindow[];
  bookPickup(booking: PickupBooking): Promise<RedeemResult>;
  enterRaffle(itemId: string, entries: number, options?: RaffleEntryOptions): Promise<RedeemResult>;
  /** The signed-in member's redemptions (live). The demo client has none on the server. */
  listRedemptions(): Promise<{
    redemptions: MemberRedemption[];
    balance: number | null;
    wins?: MemberWin[];
  }>;
  /** A drawing winner books the prize pickup (live only, slice D1). */
  bookPrize?(winId: number, booking: PrizeBooking): Promise<RedeemResult>;
  cancelPickup(code: string): Promise<{ balance: number | null }>;
  /** Slice R4: the days and visit windows open at a store now (the demo works them out locally). */
  visitDays(store: PickupStore, now: number): Promise<VisitDay[]>;
  /** Slice R4: moves a waiting visit to another day and window (null from the demo client). */
  reschedulePickup(
    code: string,
    visit: { day: string; windowId: string },
  ): Promise<MemberRedemption | null>;
  /** The signed-in member's points history (live only; the demo client has none). */
  listHistory?(before?: string | null): Promise<MemberHistoryPage>;
}

/** `GET /api/v1/public/rewards_catalog`. */
export interface ApiCatalogItem {
  id: string;
  numeric_id?: number;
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
  image: {
    path: string | null;
    url: string | null;
    sizes?: PhotoSize[] | null;
    alt: string;
    framed: boolean;
  };
  raffle_notice: string | null;
  official_rules_url?: string | null;
  sase_amoe_instructions?: string | null;
  entries_open?: boolean | null;
  entries_closed_reason?: "draw_passed" | "rules_required" | "called_off" | null;
}

/** An https link, else null (rules links open in a new tab; nothing else is followed). */
function httpsOnly(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export interface ApiCatalog {
  points_per_pack?: number | null;
  items: ApiCatalogItem[];
  categories: { id: string; label: string }[];
  stores: {
    id: string;
    name: string;
    village: string;
    address: string | null;
    hours_text: string | null;
    pickup_weekdays: number[];
    pickup_windows?: PickupWindow[];
  }[];
  pickup_windows: { id: string; label: string }[];
  /** Slice R4: the store visit rules (older APIs leave it out). */
  visit_rules?: { hold_missed?: boolean } | null;
}

export const CATALOG_DEADLINE_MS = 8000;

function isApiItem(value: unknown): value is ApiCatalogItem {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.title === "string" &&
    typeof v.points_cost === "number" &&
    (v.kind === "merch" || v.kind === "raffle") &&
    typeof v.image === "object" &&
    v.image !== null
  );
}

export function itemFromApi(
  row: ApiCatalogItem,
  mediaBase: string = getMediaBaseUrl(),
): RewardItem {
  const raffle = row.kind === "raffle";
  // The category exactly as the API sends it: staff manage the list, so a slug this app has never
  // seen is normal. An item whose category isn't a shown row appears under "All" only.
  const category = raffle ? "raffle" : typeof row.category === "string" ? row.category : "";
  const url = mediaOriginUrl(row.image.url, mediaBase);
  const sizes = Array.isArray(row.sizes) ? row.sizes.filter((s) => typeof s === "string") : [];
  return {
    id: row.id,
    ...(typeof row.numeric_id === "number" ? { numericId: row.numeric_id } : {}),
    name: row.title,
    shortName: row.short_name || row.title,
    points: row.points_cost,
    category,
    image: {
      path: row.image.path ?? "",
      ...(url ? { url, sizes: photoSizes(row.image.sizes, mediaBase) } : {}),
      alt: row.image.alt || row.title,
      framed: row.image.framed === true,
    },
    isNew: row.is_new === true,
    alsoIn: (Array.isArray(row.also_in) ? row.also_in : []).filter(
      (c): c is string => typeof c === "string" && c !== "",
    ),
    hasSizes: sizes.length > 0,
    sizes,
    drawAt: raffle && row.draw_at ? row.draw_at : undefined,
    perMemberLimit: row.per_member_limit ?? undefined,
    stockLeft: raffle ? null : (row.stock_qty ?? null),
    soldOut: !raffle && row.out_of_stock === true,
    description: row.description,
    officialRulesUrl: raffle ? httpsOnly(row.official_rules_url) : null,
    freeEntry: raffle ? (row.sase_amoe_instructions ?? null) : null,
    entriesOpen: raffle ? row.entries_open !== false : undefined,
    entriesClosedReason: raffle ? (row.entries_closed_reason ?? null) : null,
    raffleNotice: raffle ? (row.raffle_notice ?? null) : null,
  };
}

function pickupWindows(value: PickupWindow[] | undefined): PickupWindow[] {
  return (Array.isArray(value) ? value : []).filter(
    (w) => typeof w?.id === "string" && !!w.id && typeof w?.label === "string" && !!w.label,
  );
}

/** Maps the catalog response to the screens' Catalog, stores and windows. */
/** The fixed rate the API used before the setting existed. */
const LEGACY_POINTS_PER_PACK = 10;

export function catalogFromApi(
  body: ApiCatalog,
  mediaBase: string = getMediaBaseUrl(),
): { catalog: Catalog; stores: PickupStore[]; windows: PickupWindow[] } {
  const items = (Array.isArray(body.items) ? body.items : [])
    .filter(isApiItem)
    .map((row) => itemFromApi(row, mediaBase));
  const onLadder = new Set(
    (Array.isArray(body.items) ? body.items : []).filter((r) => r?.on_ladder).map((r) => r.id),
  );
  const byPoints = [...items].sort((a, b) => a.points - b.points);
  // The "Shop all" rows in the API's order (staff set it), each once.
  const seen = new Set<string>();
  const categories = (Array.isArray(body.categories) ? body.categories : []).filter(
    (c): c is CatalogCategory => {
      if (typeof c?.id !== "string" || !c.id || typeof c.label !== "string" || seen.has(c.id))
        return false;
      seen.add(c.id);
      return true;
    },
  );
  const stores: PickupStore[] = (Array.isArray(body.stores) ? body.stores : [])
    .filter((s) => typeof s?.id === "string" && typeof s?.name === "string")
    .map((s) => {
      const windows = s.pickup_windows === undefined ? undefined : pickupWindows(s.pickup_windows);
      return {
        id: s.id,
        name: s.name,
        area: s.village || undefined,
        address: s.address,
        hours: windows?.map((w) => w.label).join(", ") ?? s.hours_text,
        windows,
        weekdays: Array.isArray(s.pickup_weekdays) ? s.pickup_weekdays : [],
      };
    });
  const windows = pickupWindows(body.pickup_windows);
  // An API that predates the rate setting omits the field; it awarded a fixed 10 per pack.
  // A present null means staff cleared the rate, which hides pack counts.
  const rate = "points_per_pack" in body ? body.points_per_pack : LEGACY_POINTS_PER_PACK;
  return {
    catalog: {
      items,
      pointsPerPack: rate && Number.isSafeInteger(rate) && rate > 0 ? rate : undefined,
      ladderIds: byPoints.filter((i) => onLadder.has(i.id)).map((i) => i.id),
      raffleIds: byPoints.filter((i) => i.category === "raffle").map((i) => i.id),
      categories,
      holdMissed: body.visit_rules?.hold_missed === true,
    },
    stores,
    windows,
  };
}

export async function fetchLiveCatalog(
  baseUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  deadlineMs: number = CATALOG_DEADLINE_MS,
  mediaBase: string = getMediaBaseUrl(),
  /** "no-cache" after a booking or cancel: revalidate instead of reusing a cached snapshot. */
  cacheMode: RequestCache = "default",
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("catalog deadline"));
    }, deadlineMs);
  });
  const load = async () => {
    const response = await fetchImpl(`${baseUrl}${CATALOG_FEED}`, {
      credentials: STARTUP_CREDENTIALS,
      signal: controller.signal,
      cache: cacheMode,
    });
    if (!response.ok) throw new Error(`catalog ${response.status}`);
    const body = (await response.json()) as ApiCatalog;
    if (!body || !Array.isArray(body.items)) throw new Error("catalog payload");
    return catalogFromApi(body, mediaBase);
  };
  try {
    return await Promise.race([load(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function isHistoryRow(value: unknown): value is ApiHistoryRow {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "number" &&
    typeof v.points === "number" &&
    typeof v.title === "string" &&
    typeof v.created_at === "string"
  );
}

export function redemptionFromApi(
  row: ApiRedemption,
  mediaBase: string = getMediaBaseUrl(),
): MemberRedemption {
  return {
    code: row.confirmation_code,
    kind: row.kind,
    status: row.status,
    itemId: row.item.id,
    itemName: row.item.title,
    itemShortName: row.item.short_name,
    itemPoints: typeof row.item.points_cost === "number" ? row.item.points_cost : row.points_spent,
    imagePath: row.item.image_path ?? null,
    imageUrl: mediaOriginUrl(row.item.image_url, mediaBase),
    imageAlt: row.item.image_alt ?? row.item.title,
    size: row.selected_size,
    entries: row.entries,
    storeName: row.pickup_store?.name ?? null,
    storeId: row.pickup_store?.id ?? null,
    storeAddress: row.pickup_store?.address ?? null,
    day: row.pickup_date,
    windowId: row.pickup_window,
    windowLabel: row.pickup_window_label,
    windowStartsAt:
      typeof row.pickup_window_starts_at === "string" ? row.pickup_window_starts_at : null,
    cancellable: row.cancellable === true,
    reschedulable: row.reschedulable === true,
    visitMissed: row.visit_missed === true,
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
    prize: row.prize === true,
  };
}

const WIN_STATUSES = new Set<ApiWin["status"]>(["choose_pickup", "booked", "collected", "closed"]);

export function winFromApi(row: ApiWin): MemberWin | null {
  if (!row || typeof row.id !== "number" || !WIN_STATUSES.has(row.status)) return null;
  return {
    id: row.id,
    itemTitle: typeof row.item_title === "string" ? row.item_title : "Prize drawing",
    status: row.status,
    claimBy: typeof row.claim_by === "string" ? row.claim_by : "",
    pickupCode: typeof row.pickup_code === "string" ? row.pickup_code : null,
  };
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function randomCode(length: number, random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return out;
}

/** The demo pickup client: local confirmation codes, nothing sent anywhere. */
export function createFixturePickupClient(
  stores: PickupStore[],
  windows: PickupWindow[],
): PickupClient {
  return {
    source: "demo",
    listStores: () => Promise.resolve(structuredClone(stores)),
    windows: () => windows,
    bookPickup: async () => ({ confirmationCode: `CG-${randomCode(6)}`, balance: null }),
    enterRaffle: async () => ({ confirmationCode: `CG-${randomCode(6)}`, balance: null }),
    listRedemptions: async () => ({ redemptions: [], balance: null }),
    cancelPickup: async () => ({ balance: null }),
    visitDays: async (store, now) => demoVisitDays(store, store.windows ?? windows, now),
    reschedulePickup: async () => null,
  };
}

/**
 * The catalog and pickup clients. Live with an API base: one catalog request feeds both the
 * catalog and the stores. Without one, the demo fixtures (never in production: vite.config.ts
 * refuses to build production without an API base).
 */
export function createShopClients(
  fixtures: { catalog: Catalog; stores: PickupStore[]; windows: PickupWindow[] },
  baseUrl: string = getApiBaseUrl(),
  api: RewardsApi = createRewardsApi(baseUrl),
  fetchImpl?: typeof fetch,
): { catalog: CatalogClient; pickup: PickupClient } {
  if (!baseUrl) {
    return {
      catalog: {
        source: "demo",
        getCatalog: () => Promise.resolve(structuredClone(fixtures.catalog)),
      },
      pickup: createFixturePickupClient(fixtures.stores, fixtures.windows),
    };
  }
  let load: ReturnType<typeof fetchLiveCatalog> | null = null;
  let windows: PickupWindow[] = fixtures.windows;
  // Set by a booking or cancel: the next read must revalidate (the catalog is HTTP-cacheable).
  let revalidate = false;
  const invalidate = () => {
    load = null;
    revalidate = true;
  };
  // A price or kind conflict means the cached catalog is out of date: drop it (and revalidate the
  // HTTP cache) before the caller refreshes, so the member sees the new price.
  const withCatalogCheck = async <T>(submit: () => Promise<T>) => {
    try {
      return await submit();
    } catch (error) {
      if (
        error instanceof RewardsApiError &&
        (error.code === "price_changed" ||
          error.code === "item_changed" ||
          error.code === "invalid_pickup_window")
      ) {
        invalidate();
      }
      throw error;
    }
  };
  const redeemOrInvalidate = (input: Parameters<RewardsApi["redeem"]>[0]) =>
    withCatalogCheck(() => api.redeem(input));
  const shared = () => {
    if (!load) {
      const mine = fetchLiveCatalog(
        baseUrl,
        fetchImpl,
        undefined,
        undefined,
        revalidate ? "no-cache" : "default",
      ).then((result) => {
        // The API's times, even none: times admin removed must not stay on offer.
        windows = result.windows;
        return result;
      });
      revalidate = false;
      load = mine;
      // A failed load can be retried, but only this load's failure clears the cache: an older
      // request failing late must not drop a newer one.
      mine.catch(() => {
        if (load === mine) {
          invalidate();
          revalidate = true;
        }
      });
    }
    return load;
  };
  return {
    catalog: {
      source: "live",
      getCatalog: async () => (await shared()).catalog,
    },
    pickup: {
      source: "live",
      listStores: async () => (await shared()).stores,
      windows: () => windows,
      async bookPickup(booking) {
        const res = await redeemOrInvalidate({
          itemId: booking.itemId,
          storeId: booking.storeId,
          day: booking.day,
          windowId: booking.windowId,
          size: booking.size ?? null,
          receiptEmail: booking.receiptEmail,
          kind: "pickup",
          expectedPoints: booking.expectedPoints,
          requestKey: booking.requestKey,
        });
        // The next catalog read reflects the new stock.
        invalidate();
        return {
          confirmationCode: res.redemption.confirmation_code,
          balance: res.points_balance,
          receiptQueued: res.receipt_queued,
          status: res.redemption.status,
          replayed: res.replayed === true,
          expiresAt: res.redemption.expires_at,
          cancellable: res.redemption.cancellable,
          reschedulable: res.redemption.reschedulable === true,
        };
      },
      async enterRaffle(itemId, entries, options = {}) {
        const res = await redeemOrInvalidate({
          itemId,
          entries,
          kind: "raffle_entry",
          expectedPoints: options.expectedPoints,
          requestKey: options.requestKey,
        });
        return {
          confirmationCode: res.redemption.confirmation_code,
          balance: res.points_balance,
          status: res.redemption.status,
          replayed: res.replayed === true,
        };
      },
      async listRedemptions() {
        const res = await api.redemptions();
        return {
          redemptions: (Array.isArray(res.redemptions) ? res.redemptions : []).map((row) =>
            redemptionFromApi(row),
          ),
          balance: typeof res.points_balance === "number" ? res.points_balance : null,
          wins: (Array.isArray(res.wins) ? res.wins : [])
            .map((row) => winFromApi(row))
            .filter((w): w is MemberWin => w !== null),
        };
      },
      async bookPrize(winId, booking) {
        const res = await withCatalogCheck(() => api.bookPrize(winId, booking));
        return {
          confirmationCode: res.redemption.confirmation_code,
          balance: res.points_balance,
          status: res.redemption.status,
          replayed: res.replayed === true,
          expiresAt: res.redemption.expires_at,
        };
      },
      async cancelPickup(code) {
        const res = await api.cancelRedemption(code);
        invalidate();
        return { balance: res.points_balance };
      },
      async visitDays(store) {
        const res = await api.visitDays(store.id);
        return (Array.isArray(res.days) ? res.days : []).map((day) => ({
          ...visitDayLabels(day.date),
          windows: (Array.isArray(day.windows) ? day.windows : []).filter(
            (w) => typeof w?.id === "string" && typeof w?.label === "string",
          ),
        }));
      },
      async reschedulePickup(code, visit) {
        const res = await api.rescheduleRedemption(code, visit);
        return redemptionFromApi(res.redemption);
      },
      async listHistory(before) {
        const res = await api.history(before);
        return {
          rows: Array.isArray(res.history) ? res.history.filter(isHistoryRow) : [],
          next: typeof res.history_next === "string" ? res.history_next : null,
        };
      },
    },
  };
}
