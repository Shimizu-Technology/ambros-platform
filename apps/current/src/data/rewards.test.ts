import { describe, expect, it, vi } from "vitest";
import { RewardsApiError, type RewardsApi } from "../lib/rewardsApi";
import { itemsInCategory } from "../lib/shop";
import rewardsSource from "./rewards.ts?raw";
import {
  catalogFromApi,
  createShopClients,
  redemptionFromApi,
  replayedBookingMessage,
  type ApiCatalog,
  type ApiCatalogItem,
} from "./rewards";

const MEDIA = "https://media.example.test";

it.each([10, 25, null, undefined, 0, -1, 1.5])(
  "accepts only whole positive pack rates (%s)",
  (rate) => {
    const body = { ...catalog([]), points_per_pack: rate };
    expect(catalogFromApi(body, MEDIA).catalog.pointsPerPack).toBe(
      rate === 10 || rate === 25 ? rate : undefined,
    );
  },
);

it("falls back to the fixed rate when an older API omits the field", () => {
  const body: Partial<ApiCatalog> = { ...catalog([]) };
  delete body.points_per_pack;
  expect(catalogFromApi(body as ApiCatalog, MEDIA).catalog.pointsPerPack).toBe(10);
});

function row(overrides: Partial<ApiCatalogItem> = {}): ApiCatalogItem {
  return {
    id: "spec-hat",
    title: "Spec Hat",
    short_name: "hat",
    description: null,
    kind: "merch",
    category: "hats",
    also_in: [],
    points_cost: 80,
    sizes: [],
    stock_qty: 4,
    out_of_stock: false,
    per_member_limit: null,
    draw_at: null,
    is_new: false,
    on_ladder: false,
    image: { path: "merch/spec-hat.webp", url: null, alt: "A hat", framed: false },
    raffle_notice: null,
    ...overrides,
  };
}

function catalog(items: ApiCatalogItem[]): ApiCatalog {
  return {
    items,
    categories: [
      { id: "new", label: "New this week" },
      { id: "hats", label: "Hats" },
      { id: "beach-gear", label: "Beach Gear" },
      { id: "all", label: "All" },
    ],
    stores: [
      {
        id: "spec-store",
        name: "Spec Store",
        village: "Tamuning",
        address: "Synthetic",
        hours_text: "10–6",
        pickup_weekdays: [1, 3],
      },
    ],
    pickup_windows: [{ id: "am", label: "10 AM – 12 PM" }],
  };
}

describe("catalogFromApi", () => {
  it("maps per-store windows, keeping closed stores distinct from old catalogs", () => {
    const body = catalog([]);
    const store = body.stores[0]!;
    const times = [{ id: "1400-1600", label: "2 – 4 PM" }];
    body.stores = [
      { ...store, pickup_windows: times },
      { ...store, id: "closed", pickup_windows: [] },
      { ...store, id: "legacy" },
    ];
    const { stores, windows } = catalogFromApi(body, MEDIA);
    expect(stores[0]).toMatchObject({ windows: times, hours: "2 – 4 PM" });
    expect(stores[1]?.windows).toEqual([]);
    expect(stores[2]?.windows).toBeUndefined();
    expect(stores[2]?.hours).toBe("10–6");
    expect(windows).toEqual(body.pickup_windows);
  });

  it("keeps the live item's database id for Notify me, and leaves it off when absent (slice N3)", () => {
    const out = catalogFromApi(
      catalog([row({ id: "hat", numeric_id: 34 }), row({ id: "cap" })]),
      MEDIA,
    );
    const [hat, cap] = out.catalog.items;
    expect(hat?.numericId).toBe(34);
    expect(cap).not.toHaveProperty("numericId");
  });

  it("maps items, the ladder, raffles, stores and windows", () => {
    const out = catalogFromApi(
      catalog([
        row({
          id: "tee",
          points_cost: 140,
          on_ladder: true,
          sizes: ["S", "M"],
          category: "shirts",
        }),
        row({ id: "towel", points_cost: 40, on_ladder: true, category: "outdoor" }),
        row({
          id: "canopy",
          kind: "raffle",
          category: "raffle",
          points_cost: 20,
          stock_qty: null,
          draw_at: "2027-01-10T09:00:00Z",
        }),
        row({ id: "gone", out_of_stock: true, stock_qty: 0 }),
      ]),
      MEDIA,
    );
    expect(out.catalog.ladderIds).toEqual(["towel", "tee"]);
    expect(out.catalog.raffleIds).toEqual(["canopy"]);
    expect(out.catalog.categories.map((c) => c.id)).toEqual(["new", "hats", "beach-gear", "all"]);
    const tee = out.catalog.items.find((i) => i.id === "tee")!;
    expect(tee).toMatchObject({
      hasSizes: true,
      sizes: ["S", "M"],
      category: "shirts",
      stockLeft: 4,
    });
    const gone = out.catalog.items.find((i) => i.id === "gone")!;
    expect(gone).toMatchObject({ soldOut: true, stockLeft: 0 });
    const canopy = out.catalog.items.find((i) => i.id === "canopy")!;
    expect(canopy).toMatchObject({
      category: "raffle",
      drawAt: "2027-01-10T09:00:00Z",
      soldOut: false,
    });
    expect(out.stores).toEqual([
      {
        id: "spec-store",
        name: "Spec Store",
        area: "Tamuning",
        address: "Synthetic",
        hours: "10–6",
        weekdays: [1, 3],
      },
    ]);
    expect(out.windows).toEqual([{ id: "am", label: "10 AM – 12 PM" }]);
  });

  it("maps a raffle's rules link (https only), free-entry text and closed entries", () => {
    const out = catalogFromApi(
      catalog([
        row({
          id: "open",
          kind: "raffle",
          category: "raffle",
          official_rules_url: "https://example.test/rules",
          sase_amoe_instructions: "Mail a card.",
          entries_open: true,
        }),
        row({
          id: "closed",
          kind: "raffle",
          category: "raffle",
          official_rules_url: "javascript:alert(1)",
          entries_open: false,
        }),
      ]),
      MEDIA,
    );
    expect(out.catalog.items.find((i) => i.id === "open")).toMatchObject({
      officialRulesUrl: "https://example.test/rules",
      freeEntry: "Mail a card.",
      entriesOpen: true,
    });
    expect(out.catalog.items.find((i) => i.id === "closed")).toMatchObject({
      officialRulesUrl: null,
      entriesOpen: false,
    });
  });

  it("keeps the API's category rows in its order, each once, and drops only broken ones", () => {
    const body = catalog([]);
    body.categories = [
      { id: "new", label: "New this week" },
      { id: "drinkware", label: "Drinkware" },
      { id: "hats", label: "Hats" },
      { id: "drinkware", label: "Drinkware again" },
      { id: "", label: "Empty" },
      { id: "x", label: 3 as unknown as string },
      { id: "all", label: "All" },
    ];
    expect(catalogFromApi(body, MEDIA).catalog.categories).toEqual([
      { id: "new", label: "New this week" },
      { id: "drinkware", label: "Drinkware" },
      { id: "hats", label: "Hats" },
      { id: "all", label: "All" },
    ]);
  });

  it("never relabels a category it doesn't know: the item shows under All only", () => {
    const out = catalogFromApi(
      catalog([
        row({ id: "mug", category: "drinkware-hidden", also_in: ["beach-gear", "gone"] }),
        row({ id: "towel", category: "beach-gear" }),
      ]),
      MEDIA,
    );
    const mug = out.catalog.items.find((i) => i.id === "mug")!;
    expect(mug.category).toBe("drinkware-hidden");
    expect(mug.alsoIn).toEqual(["beach-gear", "gone"]);
    const items = out.catalog.items;
    expect(itemsInCategory(items, "hats").map((i) => i.id)).toEqual([]);
    expect(itemsInCategory(items, "beach-gear").map((i) => i.id)).toEqual(["mug", "towel"]);
    expect(itemsInCategory(items, "all").map((i) => i.id)).toEqual(["mug", "towel"]);
  });

  it("has no category list of its own, and no fallback to Hats", () => {
    expect(rewardsSource).not.toMatch(/ITEM_CATEGORIES|SHOP_CATEGORIES/);
    expect(rewardsSource).not.toMatch(
      /["']hats["']|["']shirts["']|["']outdoor["']|["']holiday["']/,
    );
  });

  it("only offers valid photo sizes from the media origin for an allowed photo", () => {
    const medium = { url: `${MEDIA}/medium.webp`, width: 1200, height: 800 };
    const image = {
      path: null,
      url: `${MEDIA}/large.webp`,
      alt: "Hat",
      framed: true,
      sizes: [medium, { ...medium, width: 0 }, { ...medium, url: "https://elsewhere.test/b.webp" }],
    };
    const out = catalogFromApi(
      catalog([
        row({ image, sizes: ["M"] }),
        row({ id: "blocked", image: { ...image, url: null } }),
      ]),
      MEDIA,
    );
    const [hat, blocked] = out.catalog.items;
    expect(hat?.image.sizes).toEqual([medium]);
    expect(hat?.sizes).toEqual(["M"]);
    expect(blocked?.image.sizes).toBeUndefined();
  });

  it("keeps an image URL only when it's on the media origin", () => {
    const out = catalogFromApi(
      catalog([
        row({ id: "ok", image: { path: null, url: `${MEDIA}/a.jpg`, alt: "a", framed: true } }),
        row({
          id: "off",
          image: {
            path: "merch/b.webp",
            url: "https://elsewhere.test/b.jpg",
            alt: "b",
            framed: false,
          },
        }),
      ]),
      MEDIA,
    );
    expect(out.catalog.items.find((i) => i.id === "ok")!.image.url).toBe(`${MEDIA}/a.jpg`);
    expect(out.catalog.items.find((i) => i.id === "off")!.image.url).toBeUndefined();
  });
});

describe("createShopClients", () => {
  const fixtures = {
    catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
    stores: [],
    windows: [],
  };

  it("uses the demo fixtures without an API base", async () => {
    const shop = createShopClients(fixtures, "");
    expect(shop.catalog.source).toBe("demo");
    expect(shop.pickup.source).toBe("demo");
    expect(
      (
        await shop.pickup.bookPickup({
          itemId: "x",
          storeId: "s",
          day: "2027-01-04",
          windowId: "am",
        })
      ).balance,
    ).toBeNull();
  });

  it("loads the catalog and stores from one request, and books through the member API", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(catalog([row()])), { status: 200 }),
    ) as unknown as typeof fetch;
    const redeem = vi.fn(async () => ({
      redemption: { confirmation_code: "CG-ABC234" },
      points_balance: 5,
      receipt_queued: true,
    }));
    const api = { redeem } as unknown as RewardsApi;
    const shop = createShopClients(fixtures, "https://api.example.test", api, fetchImpl);

    const [cat, stores] = await Promise.all([shop.catalog.getCatalog(), shop.pickup.listStores()]);
    expect(cat.items.map((i) => i.id)).toEqual(["spec-hat"]);
    expect(stores.map((s) => s.id)).toEqual(["spec-store"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(shop.pickup.windows()).toEqual([{ id: "am", label: "10 AM – 12 PM" }]);

    const res = await shop.pickup.bookPickup({
      itemId: "spec-hat",
      storeId: "spec-store",
      day: "2027-01-04",
      windowId: "am",
      size: null,
      receiptEmail: "member@example.test",
    });
    expect(res).toMatchObject({ confirmationCode: "CG-ABC234", balance: 5, receiptQueued: true });
    expect(redeem).toHaveBeenCalledWith({
      itemId: "spec-hat",
      storeId: "spec-store",
      day: "2027-01-04",
      windowId: "am",
      size: null,
      receiptEmail: "member@example.test",
      kind: "pickup",
      expectedPoints: undefined,
      requestKey: undefined,
    });
  });
});

describe("catalog cache after bookings (p2.06 round 2)", () => {
  const fixtures = {
    catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
    stores: [],
    windows: [],
  };
  const body = () => new Response(JSON.stringify(catalog([row()])), { status: 200 });

  it("revalidates the HTTP cache on the first read after a booking", async () => {
    const fetchImpl = vi.fn(async () => body()) as unknown as ReturnType<typeof vi.fn>;
    const api = {
      redeem: vi.fn(async () => ({
        redemption: { confirmation_code: "CG-AAA234" },
        points_balance: 1,
        receipt_queued: false,
      })),
    } as unknown as RewardsApi;
    const shop = createShopClients(
      fixtures,
      "https://api.example.test",
      api,
      fetchImpl as unknown as typeof fetch,
    );
    await shop.catalog.getCatalog();
    await shop.pickup.bookPickup({
      itemId: "spec-hat",
      storeId: "spec-store",
      day: "2027-01-04",
      windowId: "am",
    });
    await shop.catalog.getCatalog();
    const modes = fetchImpl.mock.calls.map((c) => (c[1] as RequestInit).cache);
    expect(modes).toEqual(["default", "no-cache"]);
  });

  it("drops pickup times admin removed: an empty list replaces the old one", async () => {
    const empty = () =>
      new Response(JSON.stringify({ ...catalog([row()]), pickup_windows: [] }), { status: 200 });
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(async () => body())
      .mockImplementation(async () => empty());
    const api = {
      redeem: vi.fn(async () => ({
        redemption: { confirmation_code: "CG-AAA234" },
        points_balance: 1,
        receipt_queued: false,
      })),
    } as unknown as RewardsApi;
    const shop = createShopClients(
      fixtures,
      "https://api.example.test",
      api,
      fetchImpl as unknown as typeof fetch,
    );
    await shop.catalog.getCatalog();
    expect(shop.pickup.windows()).toEqual([{ id: "am", label: "10 AM – 12 PM" }]);
    // A booking invalidates the catalog, so the next read reloads it, now with no times.
    await shop.pickup.bookPickup({
      itemId: "spec-hat",
      storeId: "spec-store",
      day: "2027-01-04",
      windowId: "am",
    });
    await shop.catalog.getCatalog();
    expect(shop.pickup.windows()).toEqual([]);
  });

  it("an older load failing late doesn't drop the newer one", async () => {
    let failOld: (e: unknown) => void = () => {};
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(() => new Promise((_, reject) => (failOld = reject)))
      .mockImplementation(async () => body());
    const api = {
      redeem: vi.fn(async () => ({
        redemption: { confirmation_code: "CG-AAA234" },
        points_balance: 1,
        receipt_queued: false,
      })),
    } as unknown as RewardsApi;
    const shop = createShopClients(
      fixtures,
      "https://api.example.test",
      api,
      fetchImpl as unknown as typeof fetch,
    );
    const old = shop.catalog.getCatalog().catch(() => null);
    await shop.pickup.bookPickup({
      itemId: "spec-hat",
      storeId: "spec-store",
      day: "2027-01-04",
      windowId: "am",
    });
    await shop.catalog.getCatalog(); // the newer load
    failOld(new Error("late failure"));
    await old;
    await shop.catalog.getCatalog(); // still the newer load: no extra request
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("conflicts refresh the catalog (p2.06 round 3)", () => {
  it("drops the cached catalog and revalidates after a price change refusal", async () => {
    const fixtures = {
      catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
      stores: [],
      windows: [],
    };
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(catalog([row()])), { status: 200 }),
    );
    const api = {
      redeem: vi.fn(async () => {
        throw new RewardsApiError("price_changed", 409);
      }),
    } as unknown as RewardsApi;
    const shop = createShopClients(
      fixtures,
      "https://api.example.test",
      api,
      fetchImpl as unknown as typeof fetch,
    );
    await shop.catalog.getCatalog();
    await expect(
      shop.pickup.enterRaffle("spec-raffle", 1, { expectedPoints: 20 }),
    ).rejects.toMatchObject({ code: "price_changed" });
    await shop.catalog.getCatalog();
    const modes = fetchImpl.mock.calls.map((c) => ((c as unknown[])[1] as RequestInit).cache);
    expect(modes).toEqual(["default", "no-cache"]);
  });
});

describe("replayedBookingMessage", () => {
  it("names how a replayed booking ended, and only promises points back when they came back", () => {
    expect(replayedBookingMessage("fulfilled")).toBe(
      "This pickup was already booked, and it has since been picked up.",
    );
    expect(replayedBookingMessage("fulfilled")).not.toContain("points");
    expect(replayedBookingMessage("no_show")).toContain(
      "marked as not collected. Your points came back.",
    );
    expect(replayedBookingMessage("expired")).toContain(
      "has since expired. Your points came back.",
    );
    expect(replayedBookingMessage("cancelled")).toContain(
      "has since been cancelled. Your points came back.",
    );
  });
});

describe("redemptionFromApi: the chosen photo (M3)", () => {
  const row = (image_url: string | null) => ({
    confirmation_code: "CG-PHOTO2",
    kind: "pickup" as const,
    status: "pending_pickup" as const,
    item: {
      id: "cap",
      title: "Cap",
      short_name: "cap",
      kind: "merch",
      image_path: null,
      image_url,
    },
    selected_size: null,
    entries: 1,
    points_spent: 90,
    pickup_store: null,
    pickup_date: null,
    pickup_window: null,
    pickup_window_label: null,
    expires_at: null,
  });

  it("keeps a media photo on the media host and drops any other address", () => {
    const base = "https://media.example.test";
    expect(redemptionFromApi(row(`${base}/media/cap.webp`) as never, base).imageUrl).toBe(
      `${base}/media/cap.webp`,
    );
    expect(
      redemptionFromApi(row("https://elsewhere.example.test/x.webp") as never, base).imageUrl,
    ).toBeNull();
    expect(redemptionFromApi(row(null) as never, base).imageUrl).toBeNull();
  });
});
