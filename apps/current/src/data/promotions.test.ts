import { describe, expect, it, vi } from "vitest";
import {
  createPromotionsClient,
  fetchLivePromotions,
  fetchPromotionLookup,
  mediaOriginUrl,
  promotionFromApi,
  type ApiPromotion,
} from "./promotions";
import type { PromotionsPayload } from "./types";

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
      expect.objectContaining({ credentials: "omit" }),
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

  it("never mixes the invented past drops into live data, even on preview", async () => {
    const withPast: PromotionsPayload = {
      ...fixtures,
      pastDrops: [
        { number: "03", itemId: "bad-day-hat", endedAt: "2026-11-09T00:00:00Z", note: "" },
      ],
    };
    const client = createPromotionsClient(withPast, "https://api.test", ok({ promotions: [] }));
    expect((await client.getPromotions()).pastDrops).toEqual([]);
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
