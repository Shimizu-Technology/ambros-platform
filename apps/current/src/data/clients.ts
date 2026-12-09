/**
 * One small client interface per domain. The scan claim is live (p2.05); the rest are still
 * fixture-backed (`source: "demo"`), and the ticket that ships each API replaces only its factory:
 *   EventsClient     → p2.02 (GET /api/v1/current/events)
 *   PromotionsClient → p2.03 (featured drop, promotions, past drops, Notify me interest)
 *   ScanClient       → live since p2.05 (POST /api/v1/rewards/claims), in data/claims.ts
 *   CatalogClient + PickupClient → p2.06 (catalog, stores, redemptions)
 * Screens only see these interfaces, so swapping a factory changes no UI.
 */
import { createScanClient, type ScanClient } from "./claims";
import { buildDemoFixtures, PICKUP_WINDOWS } from "./fixtures";
import type {
  Catalog,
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

export function createFixtureClients(now: number = Date.now()): DataClients {
  const fx = buildDemoFixtures(now);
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
    scan: createScanClient(),
    pickup: {
      source: "demo",
      listStores: () => resolve(fx.stores),
      windows: () => PICKUP_WINDOWS,
      bookPickup: async () => ({ confirmationCode: `CG-${randomCode(4)}` }),
      enterRaffle: async () => ({ confirmationCode: `CG-${randomCode(4)}` }),
    },
  };
}
