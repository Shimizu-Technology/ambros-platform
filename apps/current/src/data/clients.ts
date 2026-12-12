/**
 * One small client interface per domain. Each is live when the build has an API base and falls
 * back to the demo fixtures (`source: "demo"`) without one. Only demo-content builds
 * (`__DEMO_CONTENT__`: dev, e2e) carry fixtures; the preview and production builds get none:
 *   EventsClient     → GET /api/v1/public/current_events (p2.02), in data/events.ts
 *   PromotionsClient → GET /api/v1/public/promotions (p2.03), in data/promotions.ts; drops stay
 *                      demo in preview and dev builds
 *   ScanClient       → POST /api/v1/rewards/claims (p2.05), in data/claims.ts
 *   CatalogClient + PickupClient → the Rewards shop (p2.06), in data/rewards.ts
 * Screens only see these interfaces, so swapping a factory changes no UI.
 */
import { createScanClient, type ScanClient } from "./claims";
import { createEventsClient, type EventsClient } from "./events";
import { createPromotionsClient, type PromotionsClient } from "./promotions";
import { buildDemoFixtures, PICKUP_WINDOWS, type DemoFixtures } from "./fixtures";
import { createShopClients, type CatalogClient, type PickupClient } from "./rewards";

export type { EventsClient, PromotionsClient, CatalogClient, PickupClient };
export type { PickupBooking, RedeemResult, MemberRedemption } from "./rewards";
export { randomCode } from "./rewards";

export interface DataClients {
  events: EventsClient;
  promotions: PromotionsClient;
  catalog: CatalogClient;
  scan: ScanClient;
  pickup: PickupClient;
}

const NO_FIXTURES: DemoFixtures = {
  events: [],
  promotions: { drops: [], pastDrops: [], promotions: [] },
  catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
  stores: [],
};

export function createFixtureClients(now: number = Date.now()): DataClients {
  const fx = __DEMO_CONTENT__ ? buildDemoFixtures(now) : NO_FIXTURES;
  const shop = createShopClients({
    catalog: fx.catalog,
    stores: fx.stores,
    // Pickup times come from the API; only demo-content builds invent them.
    windows: __DEMO_CONTENT__ ? PICKUP_WINDOWS : [],
  });

  return {
    events: createEventsClient(fx.events),
    promotions: createPromotionsClient(fx.promotions),
    catalog: shop.catalog,
    scan: createScanClient(),
    pickup: shop.pickup,
  };
}
