/**
 * One small client interface per domain. Today every implementation below is fixture-backed
 * (`source: "demo"`); the ticket that ships each API replaces only its factory here:
 *   EventsClient     → p2.02 (GET /api/v1/current/events)
 *   PromotionsClient → p2.03 (featured drop, promotions, past drops, Notify me interest)
 *   ScanClient       → p2.05 (QR claim, POST /api/v1/rewards/claims)
 *   CatalogClient + PickupClient → p2.06 (catalog, stores, redemptions)
 * Screens only see these interfaces, so swapping a factory changes no UI.
 */
import { buildDemoFixtures, PICKUP_WINDOWS } from "./fixtures";
import type {
  Catalog,
  ClaimResult,
  CurrentEvent,
  DataSource,
  PickupStore,
  PickupWindow,
  PromotionsPayload,
} from "./types";

export interface EventsClient {
  readonly source: DataSource;
  listEvents(): Promise<CurrentEvent[]>;
}

export interface PromotionsClient {
  readonly source: DataSource;
  getPromotions(): Promise<PromotionsPayload>;
  /** Records Notify me interest for a member. The POC sends nothing. */
  requestDropNotify(dropId: string, wanted: boolean): Promise<{ status: "recorded" | "removed" }>;
}

export interface CatalogClient {
  readonly source: DataSource;
  getCatalog(): Promise<Catalog>;
}

export interface ScanClient {
  readonly source: DataSource;
  claim(code: string): Promise<ClaimResult>;
}

export interface PickupBooking {
  itemId: string;
  storeId: string;
  /** YYYY-MM-DD in Guam */
  day: string;
  windowId: string;
  size?: string | null;
}

export interface PickupClient {
  readonly source: DataSource;
  listStores(): Promise<PickupStore[]>;
  windows(): PickupWindow[];
  bookPickup(booking: PickupBooking): Promise<{ confirmationCode: string }>;
  enterRaffle(itemId: string, entries: number): Promise<{ confirmationCode: string }>;
}

export interface DataClients {
  events: EventsClient;
  promotions: PromotionsClient;
  catalog: CatalogClient;
  scan: ScanClient;
  pickup: PickupClient;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function randomCode(length: number, random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return out;
}

/** A 12-pack code is 9 letters and numbers, shown as K7Q-2MX-4PD. */
export const normalizeClaimCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const demoClaimCode = () => {
  const c = randomCode(9);
  return `${c.slice(0, 3)}-${c.slice(3, 6)}-${c.slice(6)}`;
};

export function createFixtureClients(now: number = Date.now()): DataClients {
  const fx = buildDemoFixtures(now);
  const usedCodes = new Set<string>();
  const resolve = <T>(value: T) => Promise.resolve(structuredClone(value));

  return {
    events: { source: "demo", listEvents: () => resolve(fx.events) },
    promotions: {
      source: "demo",
      getPromotions: () => resolve(fx.promotions),
      requestDropNotify: (_dropId, wanted) =>
        Promise.resolve({ status: wanted ? ("recorded" as const) : ("removed" as const) }),
    },
    catalog: { source: "demo", getCatalog: () => resolve(fx.catalog) },
    scan: {
      source: "demo",
      async claim(raw) {
        const code = normalizeClaimCode(raw);
        if (code.length !== 9) return { ok: false, reason: "format", code: raw };
        if (usedCodes.has(code)) return { ok: false, reason: "used", code: raw };
        usedCodes.add(code);
        return { ok: true, points: 10, code: raw };
      },
    },
    pickup: {
      source: "demo",
      listStores: () => resolve(fx.stores),
      windows: () => PICKUP_WINDOWS,
      bookPickup: async () => ({ confirmationCode: `CG-${randomCode(4)}` }),
      enterRaffle: async () => ({ confirmationCode: `CG-${randomCode(4)}` }),
    },
  };
}
