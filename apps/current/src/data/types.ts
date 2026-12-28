/**
 * Current Guam domain types. They follow the spec's data shapes (design-brief-cg-v3 "Data the mix
 * implies") so the later API tickets can return them as-is:
 *   events → p2.02, promotions and drops → p2.03, QR claims → p2.05, shop and pickup → p2.06
 *   (live: GET /api/v1/public/rewards_catalog and /api/v1/rewards/redemptions, data/rewards.ts).
 * Times are ISO 8601 strings with an offset, evaluated in Pacific/Guam.
 */

/** Where a payload came from. `demo` screens carry the quiet demo-data label. */
export type DataSource = "live" | "demo";

/** One stored size of a photo, in real pixels. */
export interface PhotoSize {
  url: string;
  width: number;
  height: number;
}

/** A media path under the Current Guam media prefix, e.g. "merch/bl-trucker.webp". */
export interface MediaRef {
  path: string;
  /**
   * An absolute URL on the media origin (API-served promo heroes). Wins over `path`; anything
   * off the media origin is dropped before it gets here, so the CSP never blocks a shown image.
   */
  url?: string;
  /** The same photo at each size the API has stored, so a phone can take a smaller one than `url`. */
  sizes?: PhotoSize[];
  alt: string;
  /** Lifestyle photo that fills its tile (cover) instead of a cut-out on a flat tile (contain). */
  framed?: boolean;
  width?: number;
  height?: number;
}

export type EventLinkType = "hafapass" | "hafagolf" | "calendar";
/** Where an event comes from: HåfaPass (promoted by staff), the HafaGolf card, or our own listing. */
export type EventSource = "hafapass" | "hafagolf" | "curated";

export interface CurrentEvent {
  id: string;
  slug?: string;
  title: string;
  startsAt: string;
  /** When it ends, if known. A finished event drops off the list. */
  endsAt?: string;
  /** Human time range, e.g. "7–10 PM". */
  timeLabel: string;
  venue: string;
  area?: string;
  /** "Free", "$65", "From $15". Live events don't carry a price, so it can be missing. */
  priceLabel?: string;
  /** Alcohol is served or promoted: shows the "21+" marker and the "21+ event" note. */
  adultOnly: boolean;
  noAlcoholServed?: boolean | null;
  /** A drop pop-up: shows the "Drop" marker. */
  isDrop?: boolean;
  isFree?: boolean;
  /** A giveaway, drawing or spin at the event: listed under the Giveaways filter. */
  isGiveaway?: boolean;
  /**
   * Where it comes from (the API's `source_kind`). Source filters read this, not the link: a
   * partner event without a usable link still lists under HåfaPass or HafaGolf, just not tappable
   * through to the partner.
   */
  source: EventSource;
  photo?: MediaRef;
  body: string;
  link: { type: EventLinkType; label: string; url?: string };
}

/**
 * The item's shop category: the slug of a category staff manage in the admin (slice C1-Shop).
 * "raffle" is the built-in Prize drawings category; "drop" marks a drop's own draw (fixtures).
 */
export type ItemCategory = string;

export interface RewardItem {
  id: string;
  /** The live catalog's database id, for Notify me (slice N3). Demo items have none. */
  numericId?: number;
  name: string;
  /** Lowercase short name for copy: "15 to the trucker hat". */
  shortName: string;
  points: number;
  category: ItemCategory;
  image: MediaRef;
  isNew?: boolean;
  /** Extra Shop all categories, e.g. a holiday tee also listed under Holiday. */
  alsoIn?: CatalogCategory["id"][];
  hasSizes?: boolean;
  /** Raffle items: the draw date. Each entry costs `points`. */
  drawAt?: string;
  /** Limited items (drops): how many were made. */
  made?: number;
  perMemberLimit?: number;
  /** The sizes on offer. An item with `hasSizes` lists them here. */
  sizes?: string[];
  /** Merch left in stock (live catalog). Unknown for demo items. */
  stockLeft?: number | null;
  /** No stock left: shows "Out of stock" and can't be redeemed. */
  soldOut?: boolean;
  description?: string | null;
  /** Raffles: the official rules link and free-entry (SASE/AMOE) method, once published. */
  officialRulesUrl?: string | null;
  freeEntry?: string | null;
  /** Raffles: false when entries are closed (production, until rules and AMOE exist). */
  entriesOpen?: boolean;
  /** Why entries are closed: the draw passed, or the rules and AMOE aren't published yet. */
  entriesClosedReason?: "draw_passed" | "rules_required" | "called_off" | null;
  /**
   * Raffles: the demo notice, or null for a live raffle (rules and AMOE published, production).
   * Undefined (demo fixtures) counts as demo.
   */
  raffleNotice?: string | null;
}

/** A drop is a promotion (`kind: drop`) with reward items attached and a release window. */
export interface DropPromotion {
  id: string;
  kind: "drop";
  number: string;
  name: string;
  /** Headline lines, set in big Oswald caps. */
  headline: string[];
  collab: string;
  tagline: string;
  startsAt: string;
  endsAt: string;
  heroPhoto: MediaRef;
  leadItemId: string;
  drawItemId?: string;
  stockTotal: number;
  stockLeft: number;
  perMemberLimit: number;
}

/** The social card a shared promo link unfurls with (p2.03). */
export interface PromotionOg {
  title: string;
  description: string;
  /** The approved hero, or null for the default "21+ · Enjoy responsibly" card. */
  imageUrl: string | null;
  imageAlt: string;
  defaultCard: boolean;
}

export interface Promotion {
  id: string;
  kind: "promotion";
  /** Link name for /promos/:slug. Demo rows without one aren't shareable. */
  slug?: string;
  kicker: string;
  title: string;
  line: string;
  startsAt: string;
  endsAt: string;
  photo?: MediaRef;
  brands?: string[];
  /** Official rules (simple Markdown: paragraphs, **bold**, _italic_). */
  rules?: string;
  /** Free entry by mail: the no-purchase-necessary (SASE/AMOE) instructions. */
  freeEntry?: string;
  /** "Demo — Official Rules / AMOE required before live launch" on demo raffles. */
  raffleNotice?: string | null;
  og?: PromotionOg;
}

export interface PastDrop {
  number: string;
  itemId: string;
  endedAt: string;
  note: string;
}

export interface PromotionsPayload {
  drops: DropPromotion[];
  promotions: Promotion[];
  pastDrops: PastDrop[];
}

/**
 * A "Shop all" row, in the order the API sends: "new" (items marked New) first, the categories
 * staff show, then "all" (every item, including those in a hidden category).
 */
export interface CatalogCategory {
  id: string;
  label: string;
}

export interface Catalog {
  pointsPerPack?: number;
  items: RewardItem[];
  /** The always-available rungs, in point order. The live drop's lead item joins them. */
  ladderIds: string[];
  raffleIds: string[];
  categories: CatalogCategory[];
  /**
   * Slice R4: the optional "hold" visit rule is on, so a missed visit keeps its points (nothing
   * expires 7 days later). Off by default, which is how pickups have always worked.
   */
  holdMissed?: boolean;
}

export interface PickupStore {
  id: string;
  name: string;
  area?: string;
  address?: string | null;
  hours?: string | null;
  /** Omitted only by older catalogs and offline fixtures. */
  windows?: PickupWindow[];
  /** Weekdays with pickup (0 = Sunday). */
  weekdays: number[];
}

export interface PickupWindow {
  id: string;
  label: string;
}

/**
 * A 12-pack code claim, shaped after the p2.05 contract (`POST /api/v1/rewards/claims`):
 * 200 → ok (with `replayed` for the same member's retry), 404 → not_found, 409 → claimed_by_other,
 * 410 → expired, or void for `qr_code_void`; 429 → rate_limited, 401 → signed_out.
 */
export type ClaimFailure =
  | "format"
  | "rewards_closed"
  | "legacy_unavailable"
  | "not_found"
  | "claimed_by_other"
  | "expired"
  | "void"
  | "rate_limited"
  | "signed_out"
  | "network"
  /** The claim's session ended (or changed) before it answered: change nothing. */
  | "stale";

export type ClaimResult =
  | { ok: true; points: number; balance: number | null; replayed: boolean }
  | { ok: false; reason: ClaimFailure };
