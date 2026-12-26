/**
 * This Week on Guam events (p2.02). The live client reads `GET /api/v1/public/current_events`,
 * which serves curated events only (internal picks plus HåfaPass and HafaGolf events staff
 * promoted), so a HåfaPass outage never empties or breaks this list. Partner links go through the
 * API's click counter (`outbound_path`), which redirects to the stored ticket or golf page.
 *
 * Without an API base, preview and dev builds use the demo fixtures; a production build never
 * does (vite.config.ts refuses to build production without one).
 */
import { getApiBaseUrl, getMediaBaseUrl } from "../lib/config";
import { EVENTS_FEED, STARTUP_CREDENTIALS } from "../lib/startupFeeds";
import { clockLabel, guamDaysBetween } from "../lib/time";
import { mediaOriginUrl } from "./promotions";
import type { CurrentEvent, EventSource, MediaRef } from "./types";

export interface EventsClient {
  readonly source: "live" | "demo";
  listEvents(): Promise<CurrentEvent[]>;
}

/** One row of `GET /api/v1/public/current_events`. */
export interface ApiCurrentEvent {
  id: number;
  slug: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  venue: string | null;
  summary: string;
  source_kind: EventSource;
  age_gate_21: boolean;
  no_alcohol_served?: boolean | null;
  image_url?: string | null;
  image_alt?: string | null;
  noAlcoholServed?: boolean | null;
  imageUrl?: string | null;
  imageAlt?: string | null;
  giveaway: boolean;
  is_sample: boolean;
  outbound_path: string | null;
  /** The photo staff chose (slice W4), already checked against the event's photo rule. */
  media?: { url: string | null; alt_text: string } | null;
  /** Lowest all-in HåfaPass ticket price, copied when staff promoted it. Null for our own events. */
  price_from_cents?: number | null;
}

const LINKS: Record<EventSource, CurrentEvent["link"]> = {
  hafapass: { type: "hafapass", label: "Get tickets on HåfaPass" },
  hafagolf: { type: "hafagolf", label: "Register on HafaGolf" },
  curated: { type: "calendar", label: "Add to calendar" },
};

/** "7 – 10 PM" style range on one Guam day, else just the start time. */
export function timeRangeLabel(startsAt: number, endsAt: number | null): string {
  const start = clockLabel(startsAt);
  if (endsAt === null || endsAt <= startsAt || guamDaysBetween(startsAt, endsAt) !== 0)
    return start;
  return `${start} – ${clockLabel(endsAt)}`;
}

function isApiEvent(value: unknown): value is ApiCurrentEvent {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "number" &&
    typeof v.title === "string" &&
    typeof v.starts_at === "string" &&
    !Number.isNaN(Date.parse(v.starts_at)) &&
    (v.source_kind === "hafapass" || v.source_kind === "hafagolf" || v.source_kind === "curated")
  );
}

/** "Free", "From $15" or "From $15.50"; undefined when the feed has no price. */
export function priceLabel(cents: unknown): string | undefined {
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 0) return undefined;
  if (cents === 0) return "Free";
  const dollars = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
  return `From $${dollars}`;
}

/** Maps the API row to the screen's event shape. A partner link only exists with an outbound path. */
export function eventFromApi(
  row: ApiCurrentEvent,
  baseUrl: string,
  mediaBase: string = getMediaBaseUrl(),
): CurrentEvent {
  const startsAt = Date.parse(row.starts_at);
  const endsAt = row.ends_at ? Date.parse(row.ends_at) : null;
  const outbound =
    row.source_kind !== "curated" &&
    typeof row.outbound_path === "string" &&
    row.outbound_path.startsWith("/api/v1/public/outbound/")
      ? `${baseUrl}${row.outbound_path}`
      : null;
  const link = outbound ? { ...LINKS[row.source_kind], url: outbound } : LINKS.curated;
  // Only a photo on the media origin shows (the CSP allows images from there alone).
  const staffPhoto = mediaOriginUrl(row.media?.url, mediaBase);
  const photoUrl = staffPhoto ?? mediaOriginUrl(row.image_url ?? row.imageUrl, mediaBase);
  const photo: MediaRef | undefined = photoUrl
    ? {
        path: "",
        url: photoUrl,
        alt: (staffPhoto ? row.media?.alt_text : (row.image_alt ?? row.imageAlt)) ?? "",
        framed: true,
      }
    : undefined;
  const price = priceLabel(row.price_from_cents);
  return {
    id: String(row.id),
    slug: row.slug,
    title: row.title,
    startsAt: new Date(startsAt).toISOString(),
    ...(endsAt !== null && !Number.isNaN(endsAt) && endsAt > startsAt
      ? { endsAt: new Date(endsAt).toISOString() }
      : {}),
    timeLabel: timeRangeLabel(startsAt, endsAt !== null && !Number.isNaN(endsAt) ? endsAt : null),
    venue: row.venue?.trim() || "Guam",
    adultOnly: row.age_gate_21 === true,
    noAlcoholServed: (row.no_alcohol_served ?? row.noAlcoholServed) === true,
    isGiveaway: row.giveaway === true,
    source: row.source_kind,
    body: typeof row.summary === "string" ? row.summary : "",
    link,
    ...(photo ? { photo } : {}),
    ...(price ? { priceLabel: price } : {}),
    ...(price === "Free" ? { isFree: true } : {}),
  };
}

/** How long the Events tab waits for the feed before showing its retry state. */
export const EVENTS_DEADLINE_MS = 8000;

export function createLiveEventsClient(
  baseUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  deadlineMs: number = EVENTS_DEADLINE_MS,
): EventsClient {
  return {
    source: "live",
    async listEvents() {
      // A stalled request (headers or body) is aborted and rejected at the deadline, even if the
      // fetch implementation ignores the abort signal.
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("events deadline"));
        }, deadlineMs);
      });
      const load = async () => {
        const response = await fetchImpl(`${baseUrl}${EVENTS_FEED}`, {
          credentials: STARTUP_CREDENTIALS,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`events ${response.status}`);
        const body = (await response.json()) as { events?: unknown };
        if (!body || !Array.isArray(body.events)) throw new Error("events payload");
        return body.events.filter(isApiEvent).map((row) => eventFromApi(row, baseUrl));
      };
      try {
        return await Promise.race([load(), deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Live with an API base; otherwise the demo fixtures in a demo-content build, or a calm error. */
export function createEventsClient(
  fixtures: CurrentEvent[],
  baseUrl: string = getApiBaseUrl(),
): EventsClient {
  if (baseUrl) return createLiveEventsClient(baseUrl);
  if (__DEMO_CONTENT__) {
    return { source: "demo", listEvents: () => Promise.resolve(structuredClone(fixtures)) };
  }
  return { source: "live", listEvents: () => Promise.reject(new Error("events unavailable")) };
}
