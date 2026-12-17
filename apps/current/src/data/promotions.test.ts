import { describe, expect, it, vi } from "vitest";
import {
  createPromotionsClient,
  fetchLivePromotions,
  fetchPromotionLookup,
  mediaOriginUrl,
  promotionFromApi,
  PROMOTIONS_DEADLINE_MS,
  startPromotions,
  type ApiPromotion,
} from "./promotions";
import type { PromotionsPayload } from "./types";
import { getMediaBaseUrl } from "../lib/config";
import { requestPhoto } from "../lib/photo";

vi.mock("../lib/photo", async (original) => ({
  ...(await original<typeof import("../lib/photo")>()),
  requestPhoto: vi.fn(),
}));

const MEDIA = "https://media.current-e2e.invalid";

function apiPromotion(overrides: Partial<ApiPromotion> = {}): ApiPromotion {
  return {
    id: 41,
    slug: "synthetic-flyaway",
    title: "Synthetic Flyaway",
    summary: "Scan to enter the live drawing.",
    kicker: "Synthetic Lager × Synthetic Light",
    brands: [
      { name: "Synthetic Lager", slug: "synthetic-lager" },
      { name: "Synthetic Light", slug: "synthetic-light" },
    ],
    starts_at: "2026-12-01T00:00:00Z",
    ends_at: "2027-01-01T00:00:00Z",
    timezone: "Pacific/Guam",
    hero: { url: `${MEDIA}/current/hero.jpg`, alt_text: "Synthetic hero" },
    official_rules_markdown: "**NO PURCHASE NECESSARY.** Synthetic rules.",
    sase_amoe_instructions: "Mail a card with a SASE.",
    is_raffle_demo: true,
    raffle_demo_notice: "Demo — Official Rules / AMOE required before live launch",
    eligibility_note: "Rewards are for Guam residents 21 and older.",
    share_advisory: "Please don't share with anyone under 21",
    is_sample: false,
    og: {
      title: "Synthetic Flyaway · Current Guam",
      description: "21+ · Enjoy responsibly.",
      image_url: null,
      image_alt: "Current Guam. 21+ · Enjoy responsibly.",
      default_card: true,
    },
    ...overrides,
  };
}

const fixtures: PromotionsPayload = {
  drops: [],
  promotions: [
    {
      id: "demo",
      kind: "promotion",
      kicker: "Demo",
      title: "Demo",
      line: "",
      startsAt: "2026-12-01T00:00:00Z",
      endsAt: "2027-01-01T00:00:00Z",
    },
  ],
  pastDrops: [],
};

function ok(body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;
}

describe("promotionFromApi", () => {
  it("maps a multi-brand promo with its rules, free entry and default social card", () => {
    const promo = promotionFromApi(apiPromotion(), MEDIA);
    expect(promo).toMatchObject({
      id: "promo-41",
      slug: "synthetic-flyaway",
      kicker: "Synthetic Lager × Synthetic Light",
      line: "Scan to enter the live drawing.",
      brands: ["Synthetic Lager", "Synthetic Light"],
      raffleNotice: "Demo — Official Rules / AMOE required before live launch",
      photo: { url: `${MEDIA}/current/hero.jpg`, alt: "Synthetic hero" },
    });
    expect(promo.rules).toContain("NO PURCHASE NECESSARY");
    expect(promo.freeEntry).toContain("SASE");
    expect(promo.og).toMatchObject({ defaultCard: true, imageUrl: null });
  });

  it("keeps an approved social image and drops a hero that isn't on the media origin", () => {
    const promo = promotionFromApi(
      apiPromotion({
        hero: { url: "https://elsewhere.example.test/x.jpg", alt_text: "x" },
        og: {
          title: "t",
          description: "d",
          image_url: "https://elsewhere.example.test/x.jpg",
          image_alt: "x",
          default_card: false,
        },
      }),
      MEDIA,
    );
    expect(promo.photo).toBeUndefined();
    expect(promo.og).toMatchObject({
      defaultCard: false,
      imageUrl: "https://elsewhere.example.test/x.jpg",
    });
  });

  it("keeps the stored sizes that are on the media origin and have dimensions", () => {
    const medium = { url: `${MEDIA}/m.webp`, width: 1200, height: 800 };
    const sizes = [
      medium,
      { url: "https://elsewhere.example.test/l.webp", width: 2400, height: 1600 },
      { url: `${MEDIA}/x.webp`, width: 0, height: 0 },
    ];
    const hero = { url: `${MEDIA}/l.webp`, alt_text: "x", sizes };
    expect(promotionFromApi(apiPromotion({ hero }), MEDIA).photo?.sizes).toEqual([medium]);
    // An API from before sizes, or a photo with one file.
    expect(promotionFromApi(apiPromotion(), MEDIA).photo).toMatchObject({
      url: `${MEDIA}/current/hero.jpg`,
      sizes: [],
    });
  });

  it("only accepts https images on the media origin", () => {
    expect(mediaOriginUrl(`${MEDIA}/a.jpg`, MEDIA)).toBe(`${MEDIA}/a.jpg`);
    expect(mediaOriginUrl("http://media.current-e2e.invalid/a.jpg", MEDIA)).toBeNull();
    expect(mediaOriginUrl("javascript:alert(1)", MEDIA)).toBeNull();
    expect(mediaOriginUrl(null, MEDIA)).toBeNull();
  });
});

describe("live promotions client", () => {
  it("reads the public feed and skips malformed rows", async () => {
    const fetchImpl = ok({ promotions: [apiPromotion(), { id: "x" }] });
    const promos = await fetchLivePromotions("https://api.test", fetchImpl, 1000, MEDIA);
    expect(promos.map((p) => p.slug)).toEqual(["synthetic-flyaway"]);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.test/api/v1/public/promotions",
      // Matches the preload in the HTML; another origin, so still no cookie.
      expect.objectContaining({ credentials: "same-origin" }),
    );
  });

  it("never holds up the Drop tab: a failing feed gives no promo rows", async () => {
    const down = vi.fn(async () => new Response("{}", { status: 503 })) as typeof fetch;
    expect(await fetchLivePromotions("https://api.test", down, 1000, MEDIA)).toEqual([]);
    const thrown = vi.fn(async () => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(await fetchLivePromotions("https://api.test", thrown, 1000, MEDIA)).toEqual([]);
  });

  it("serves live promotions with an API base instead of the demo ones", async () => {
    const client = createPromotionsClient(
      fixtures,
      "https://api.test",
      ok({ promotions: [apiPromotion()] }),
    );
    expect(client.source).toBe("live");
    const payload = await client.getPromotions();
    expect(payload.promotions.map((p) => p.title)).toEqual(["Synthetic Flyaway"]);
  });

  it("uses the demo fixtures without an API base", async () => {
    const client = createPromotionsClient(fixtures, "");
    expect(client.source).toBe("demo");
    expect((await client.getPromotions()).promotions.map((p) => p.id)).toEqual(["demo"]);
  });
});

describe("fetchPromotionLookup (slice W4)", () => {
  const BASE = "https://api.current-e2e.invalid";

  it("reads an ended promotion's title and end date, without rules", async () => {
    const fetchImpl = ok({
      promotion: {
        id: 41,
        slug: "synthetic-flyaway",
        title: "Synthetic Flyaway",
        ends_at: "2026-12-01T14:00:00Z",
        ended: true,
      },
    });
    await expect(
      fetchPromotionLookup(BASE, "Synthetic-Flyaway", fetchImpl, MEDIA),
    ).resolves.toEqual({
      status: "ended",
      title: "Synthetic Flyaway",
      endsAt: "2026-12-01T14:00:00Z",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `${BASE}/api/v1/public/promotions/synthetic-flyaway`,
      expect.anything(),
    );
  });

  it("sorts a full promotion into running or scheduled, and a 404 into missing", async () => {
    const row = apiPromotion();
    const running = await fetchPromotionLookup(
      BASE,
      row.slug,
      ok({ promotion: row }),
      MEDIA,
      Date.parse(row.starts_at) + 1000,
    );
    expect(running.status).toBe("running");
    const scheduled = await fetchPromotionLookup(
      BASE,
      row.slug,
      ok({ promotion: row }),
      MEDIA,
      Date.parse(row.starts_at) - 1000,
    );
    expect(scheduled).toEqual({
      status: "scheduled",
      title: row.title,
      startsAt: new Date(row.starts_at).toISOString(),
      // Slice N3: the id, so the sheet can offer Notify me.
      id: `promo-${row.id}`,
    });
    const gone = vi.fn(async () => new Response("{}", { status: 404 })) as typeof fetch;
    await expect(fetchPromotionLookup(BASE, "nope", gone, MEDIA)).resolves.toEqual({
      status: "missing",
    });
  });
});

describe("the first read, started before the app", () => {
  const API = "https://api.test";

  it("is the app's first answer, and later reads ask again", async () => {
    const early = ok({ promotions: [apiPromotion()] });
    const later = ok({ promotions: [] });
    startPromotions("/events", API, early);
    const client = createPromotionsClient(fixtures, API, later);
    expect((await client.getPromotions()).promotions.map((p) => p.id)).toEqual(["promo-41"]);
    expect(later).not.toHaveBeenCalled();
    expect((await client.getPromotions()).promotions).toEqual([]);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it("is asked again when it failed", async () => {
    startPromotions(
      "/",
      API,
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const client = createPromotionsClient(fixtures, API, ok({ promotions: [apiPromotion()] }));
    expect((await client.getPromotions()).promotions).toHaveLength(1);
  });

  it("is asked again when it timed out before the app started", async () => {
    vi.useFakeTimers();
    try {
      startPromotions(
        "/",
        API,
        vi.fn(() => new Promise<Response>(() => {})),
      );
      await vi.advanceTimersByTimeAsync(PROMOTIONS_DEADLINE_MS);
      const client = createPromotionsClient(fixtures, API, ok({ promotions: [apiPromotion()] }));
      expect((await client.getPromotions()).promotions).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never keeps the app waiting more than one deadline from when it asks", async () => {
    vi.useFakeTimers();
    try {
      const hang = () => vi.fn(() => new Promise<Response>(() => {}));
      startPromotions("/", API, hang());
      await vi.advanceTimersByTimeAsync(PROMOTIONS_DEADLINE_MS - 2000);
      const later = hang();
      const askingAgain = vi.fn();
      let settled: PromotionsPayload | undefined;
      void createPromotionsClient(fixtures, API, later)
        .getPromotions(askingAgain)
        .then((payload) => (settled = payload));
      await vi.advanceTimersByTimeAsync(2000);
      // The first read ran out after 2 s of the app's wait; the second gets the other 6.
      expect(askingAgain).toHaveBeenCalledTimes(1);
      expect(later).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(PROMOTIONS_DEADLINE_MS - 2000 - 1);
      expect(settled).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled?.promotions).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for the photo of a linked promotion only while it runs", async () => {
    const DAY = 24 * 3600 * 1000;
    const at = (offset: number) => new Date(Date.now() + offset).toISOString();
    const media = getMediaBaseUrl();
    const photo = (name: string) => ({ url: `${media}/current/${name}.jpg`, alt_text: name });
    const running = apiPromotion({ hero: photo("running"), starts_at: at(-DAY), ends_at: at(DAY) });
    const scheduled = apiPromotion({
      id: 42,
      slug: "synthetic-later",
      hero: photo("scheduled"),
      starts_at: at(DAY),
      ends_at: at(2 * DAY),
    });
    const asked = async (pathname: string) => {
      vi.mocked(requestPhoto).mockClear();
      startPromotions(pathname, API, ok({ promotions: [running, scheduled] }));
      await createPromotionsClient(fixtures, API, ok({ promotions: [] })).getPromotions();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return vi.mocked(requestPhoto).mock.calls.map(([media]) => media.url);
    };
    expect(await asked("/promos/synthetic-flyaway")).toEqual([`${media}/current/running.jpg`]);
    // A promotion that hasn't started shows a notice over the Drop, so the Drop's photo is asked for.
    expect(await asked("/promos/synthetic-later")).toEqual([`${media}/current/running.jpg`]);
    expect(await asked("/promos/synthetic-later/more")).toEqual([]);
  });

  it("is taken as it is when nothing is on", async () => {
    const later = ok({ promotions: [apiPromotion()] });
    startPromotions("/", API, ok({ promotions: [] }));
    const client = createPromotionsClient(fixtures, API, later);
    expect((await client.getPromotions()).promotions).toEqual([]);
    expect(later).not.toHaveBeenCalled();
  });
});
