/**
 * Current Guam promotions (p2.03). The live client reads `GET /api/v1/public/promotions`: active,
 * multi-brand promotions staff published in the admin, each with its official rules, the free
 * entry (SASE/AMOE) instructions and its social card.
 *
 * Drops (`kind: drop`, a promotion with reward items attached) need the rewards catalog, which
 * ships with p2.06. Until then preview and dev builds keep the demo drop and past drops; a
 * production build has none, so the Drop hero falls back to the latest live promotion.
 *
 * The promotions feed never holds up the Drop tab: if it is slow or fails, the tab shows no
 * promo rows (UX-02) instead of an error, as with the events feed.
 */
import { getApiBaseUrl, getMediaBaseUrl } from "../lib/config";
import type { DataSource, MediaRef, Promotion, PromotionsPayload } from "./types";

export interface PromotionsClient {
  readonly source: DataSource;
  getPromotions(): Promise<PromotionsPayload>;
  /** Records Notify me interest for a member. The POC sends nothing. */
  requestDropNotify(dropId: string, wanted: boolean): Promise<{ status: "recorded" | "removed" }>;
  /**
   * What a shared `/promos/:slug` link points at when the feed doesn't list it running (slice W4):
   * ended, not started yet, or gone. Without it, the screen reads the feed it already has.
   */
  lookupPromotion?(slug: string): Promise<PromotionLookup>;
}

/** A shared promo link's answer: still running, ended (with when), not started, or not found. */
export type PromotionLookup =
  | { status: "running"; promotion: Promotion }
  | { status: "scheduled"; title: string; startsAt: string }
  | { status: "ended"; title: string; endsAt: string }
  | { status: "missing" };

/** One row of `GET /api/v1/public/promotions`. */
export interface ApiPromotion {
  id: number;
  slug: string;
  title: string;
  summary: string;
  kicker: string;
  brands: { name: string; slug: string }[];
  starts_at: string;
  ends_at: string;
  timezone: string;
  hero: { url: string | null; alt_text: string } | null;
  official_rules_markdown: string;
  sase_amoe_instructions: string;
  is_raffle_demo: boolean;
  raffle_demo_notice: string | null;
  eligibility_note: string;
  share_advisory: string;
  is_sample: boolean;
  og: {
    title: string;
    description: string;
    image_url: string | null;
    image_alt: string;
    default_card: boolean;
  };
}

export const PROMOTIONS_DEADLINE_MS = 8000;

/** Sorts a promotion into running, scheduled or ended at `now`. */
export function promotionLookupFrom(
  promotion: Promotion,
  now: number = Date.now(),
): PromotionLookup {
  const starts = Date.parse(promotion.startsAt);
  const ends = Date.parse(promotion.endsAt);
  if (now >= ends) return { status: "ended", title: promotion.title, endsAt: promotion.endsAt };
  if (now < starts)
    return { status: "scheduled", title: promotion.title, startsAt: promotion.startsAt };
  return { status: "running", promotion };
}

/**
 * Reads `GET /api/v1/public/promotions/:slug`. An ended promotion comes back as
 * `{ ended: true, title, ends_at }` with no rules; a hidden or unknown one is 404. Rejects on
 * anything else, so the screen can fall back to the Drop tab.
 */
export async function fetchPromotionLookup(
  baseUrl: string,
  slug: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  mediaBase: string = getMediaBaseUrl(),
  now: number = Date.now(),
): Promise<PromotionLookup> {
  const response = await fetchImpl(
    `${baseUrl}/api/v1/public/promotions/${encodeURIComponent(slug.trim().toLowerCase())}`,
    {
      headers: { Accept: "application/json" },
      credentials: "omit",
      signal:
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(PROMOTIONS_DEADLINE_MS)
          : undefined,
    },
  );
  if (response.status === 404) return { status: "missing" };
  if (!response.ok) throw new Error(`promotion ${response.status}`);
  const body = (await response.json()) as { promotion?: Record<string, unknown> };
  const row = body?.promotion;
  if (!row || typeof row.title !== "string" || typeof row.ends_at !== "string")
    throw new Error("promotion payload");
  if (row.ended === true) {
    if (Number.isNaN(Date.parse(row.ends_at))) throw new Error("promotion payload");
    return { status: "ended", title: row.title, endsAt: row.ends_at };
  }
  if (!isApiPromotion(row)) throw new Error("promotion payload");
  return promotionLookupFrom(promotionFromApi(row, mediaBase), now);
}

function isApiPromotion(value: unknown): value is ApiPromotion {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "number" &&
    typeof v.slug === "string" &&
    typeof v.title === "string" &&
    typeof v.starts_at === "string" &&
    typeof v.ends_at === "string" &&
    !Number.isNaN(Date.parse(v.starts_at)) &&
    !Number.isNaN(Date.parse(v.ends_at))
  );
}

/** An https URL on the media origin, else null (the CSP only allows images from there). */
export function mediaOriginUrl(
  url: string | null | undefined,
  mediaBase: string = getMediaBaseUrl(),
): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const base = new URL(mediaBase);
    return parsed.protocol === "https:" && parsed.origin === base.origin ? parsed.href : null;
  } catch {
    return null;
  }
}

export function promotionFromApi(
  row: ApiPromotion,
  mediaBase: string = getMediaBaseUrl(),
): Promotion {
  const heroUrl = mediaOriginUrl(row.hero?.url, mediaBase);
  const photo: MediaRef | undefined = heroUrl
    ? { path: "", url: heroUrl, alt: row.hero?.alt_text ?? "", framed: true }
    : undefined;
  const og = row.og ?? null;
  return {
    id: `promo-${row.id}`,
    kind: "promotion",
    slug: row.slug,
    kicker: typeof row.kicker === "string" && row.kicker ? row.kicker : "Current Guam",
    title: row.title,
    line: typeof row.summary === "string" ? row.summary : "",
    startsAt: new Date(Date.parse(row.starts_at)).toISOString(),
    endsAt: new Date(Date.parse(row.ends_at)).toISOString(),
    photo,
    brands: Array.isArray(row.brands) ? row.brands.map((b) => b.name) : [],
    rules: typeof row.official_rules_markdown === "string" ? row.official_rules_markdown : "",
    freeEntry: typeof row.sase_amoe_instructions === "string" ? row.sase_amoe_instructions : "",
    raffleNotice: row.is_raffle_demo ? row.raffle_demo_notice : null,
    og: {
      title: og?.title ?? `${row.title} · Current Guam`,
      description: og?.description ?? "21+ · Enjoy responsibly.",
      // An approved image only counts when it is a plain https URL; anything else falls back to
      // the default card.
      imageUrl:
        og && og.default_card === false && typeof og.image_url === "string"
          ? safeHttps(og.image_url)
          : null,
      imageAlt: og?.image_alt ?? "Current Guam. 21+ · Enjoy responsibly.",
      defaultCard: !(og && og.default_card === false && safeHttps(og.image_url)),
    },
  };
}

function safeHttps(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Fetches the live promotions, or [] when the feed is slow, down or malformed. */
export async function fetchLivePromotions(
  baseUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  deadlineMs: number = PROMOTIONS_DEADLINE_MS,
  mediaBase: string = getMediaBaseUrl(),
): Promise<Promotion[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("promotions deadline"));
    }, deadlineMs);
  });
  const load = async () => {
    const response = await fetchImpl(`${baseUrl}/api/v1/public/promotions`, {
      headers: { Accept: "application/json" },
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`promotions ${response.status}`);
    const body = (await response.json()) as { promotions?: unknown };
    if (!body || !Array.isArray(body.promotions)) throw new Error("promotions payload");
    return body.promotions.filter(isApiPromotion).map((row) => promotionFromApi(row, mediaBase));
  };
  try {
    return await Promise.race([load(), deadline]);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Live promotions with an API base. Drops stay demo-only (preview/dev) until p2.06; production
 * has none. Without an API base, the demo fixtures (never in production: vite.config.ts refuses
 * to build production without one).
 */
export function createPromotionsClient(
  fixtures: PromotionsPayload,
  baseUrl: string = getApiBaseUrl(),
  fetchImpl?: typeof fetch,
): PromotionsClient {
  const notify: PromotionsClient["requestDropNotify"] = (_dropId, wanted) =>
    Promise.resolve({ status: wanted ? ("recorded" as const) : ("removed" as const) });
  if (!baseUrl) {
    return {
      source: "demo",
      getPromotions: () => Promise.resolve(structuredClone(fixtures)),
      requestDropNotify: notify,
      lookupPromotion: async (slug) => {
        const promo = fixtures.promotions.find((p) => p.slug === slug);
        return promo ? promotionLookupFrom(structuredClone(promo)) : { status: "missing" };
      },
    };
  }
  return {
    source: "live",
    async getPromotions() {
      const promotions = await fetchLivePromotions(baseUrl, fetchImpl);
      const demoDrops = __PLATFORM_MODE__ !== "production";
      return {
        drops: demoDrops ? structuredClone(fixtures.drops) : [],
        pastDrops: demoDrops ? structuredClone(fixtures.pastDrops) : [],
        promotions,
      };
    },
    requestDropNotify: notify,
    lookupPromotion: (slug) => fetchPromotionLookup(baseUrl, slug, fetchImpl),
  };
}
