import type { Page, Route } from "@playwright/test";

// Synthetic rows for the Current Guam events feed (`GET /api/v1/public/current_events`, p2.02).
// Times are Guam wall-clock times turned into instants (Guam is UTC+10 with no daylight saving).

export const API_ORIGIN = "https://api.current-e2e.invalid";
const GUAM_OFFSET_MS = 10 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export function guamTime(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - GUAM_OFFSET_MS;
}

export interface FeedRow {
  id: number;
  slug: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  venue: string;
  summary: string;
  source_kind: "curated" | "hafapass" | "hafagolf";
  age_gate_21: boolean;
  giveaway: boolean;
  is_sample: boolean;
  outbound_path: string | null;
}

export function feedRow(
  id: number,
  startsAt: number,
  overrides: Partial<Omit<FeedRow, "id" | "starts_at">> = {},
): FeedRow {
  const kind = overrides.source_kind ?? "curated";
  return {
    id,
    slug: `synthetic-${id}`,
    title: `Synthetic event ${id}`,
    starts_at: new Date(startsAt).toISOString(),
    ends_at: new Date(startsAt + 3 * 3600 * 1000).toISOString(),
    timezone: "Pacific/Guam",
    venue: "Synthetic Hall, Tumon",
    summary: "Synthetic event for the e2e suite.",
    age_gate_21: false,
    giveaway: false,
    is_sample: true,
    outbound_path: kind === "curated" ? null : `/api/v1/public/outbound/events/${id}`,
    ...overrides,
    source_kind: kind,
  };
}

/** A small feed relative to now: a 21+ HåfaPass night tomorrow and the HafaGolf round after. */
export function relativeFeed(now = Date.now()): FeedRow[] {
  return [
    feedRow(201, now + DAY_MS + 3600 * 1000, {
      title: "Synthetic Friday night out",
      source_kind: "hafapass",
      age_gate_21: true,
    }),
    feedRow(202, now + 2 * DAY_MS, {
      title: "Michelob Ultra Guam Golf Invitational",
      source_kind: "hafagolf",
      age_gate_21: true,
    }),
    feedRow(203, now + 2 * DAY_MS + 3600 * 1000, { title: "Synthetic beach cleanup" }),
  ];
}

/** Serves the events feed (call after any catch-all abort route: later routes win). */
export async function stubEventsFeed(page: Page, rows: FeedRow[] | (() => FeedRow[])) {
  await page.route("**/api/v1/public/current_events", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ events: typeof rows === "function" ? rows() : rows }),
    }),
  );
}
