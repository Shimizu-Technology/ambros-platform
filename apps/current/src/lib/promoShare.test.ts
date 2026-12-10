// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { Promotion } from "../data/types";
import { applyPromoOg, promoOg, SHARE_ADVISORY, sharePromotion } from "./promoShare";

const ORIGIN = "https://current.example.test";

function promo(overrides: Partial<Promotion> = {}): Promotion {
  return {
    id: "promo-1",
    kind: "promotion",
    slug: "synthetic-flyaway",
    kicker: "Synthetic Lager × Synthetic Light",
    title: "Synthetic Flyaway",
    line: "Scan to enter.",
    startsAt: "2026-12-01T00:00:00Z",
    endsAt: "2027-01-01T00:00:00Z",
    photo: { path: "", url: "https://media.example.test/hero.jpg", alt: "Synthetic hero" },
    og: {
      title: "Synthetic Flyaway · Current Guam",
      description: "Scan to enter. 21+ · Enjoy responsibly.",
      imageUrl: null,
      imageAlt: "Current Guam. 21+ · Enjoy responsibly.",
      defaultCard: true,
    },
    ...overrides,
  };
}

describe("promo social card", () => {
  it("uses the default 21+ card when the hero isn't approved, even with a hero photo", () => {
    expect(promoOg(promo(), ORIGIN)).toEqual({
      title: "Synthetic Flyaway · Current Guam",
      description: "21+ · Enjoy responsibly.",
      image: `${ORIGIN}/og-default.png`,
      imageAlt: "Current Guam. 21+ · Enjoy responsibly.",
      url: `${ORIGIN}/promos/synthetic-flyaway`,
      defaultCard: true,
    });
  });

  it("uses the approved image only when the promo is approved", () => {
    const approved = promo({
      og: {
        title: "Synthetic Flyaway · Current Guam",
        description: "Scan to enter. 21+ · Enjoy responsibly.",
        imageUrl: "https://media.example.test/hero.jpg",
        imageAlt: "Synthetic hero",
        defaultCard: false,
      },
    });
    expect(promoOg(approved, ORIGIN)).toMatchObject({
      image: "https://media.example.test/hero.jpg",
      defaultCard: false,
    });
    // A demo promo with no social data at all falls back to the default card too.
    expect(promoOg(promo({ og: undefined }), ORIGIN).image).toBe(`${ORIGIN}/og-default.png`);
  });

  it("points the page's OG tags at the promo and puts them back", () => {
    document.head.innerHTML =
      '<meta property="og:image" content="https://site/og-default.png"><meta property="og:title" content="Current Guam">';
    const restore = applyPromoOg(document, promo(), ORIGIN);
    const content = (p: string) =>
      document.head.querySelector(`meta[property="${p}"]`)?.getAttribute("content");
    expect(content("og:image")).toBe(`${ORIGIN}/og-default.png`);
    expect(content("og:title")).toBe("Synthetic Flyaway · Current Guam");
    expect(content("og:url")).toBe(`${ORIGIN}/promos/synthetic-flyaway`);
    restore();
    expect(content("og:image")).toBe("https://site/og-default.png");
    expect(content("og:title")).toBe("Current Guam");
    expect(document.head.querySelector('meta[property="og:url"]')).toBeNull();
  });
});

describe("sharePromotion", () => {
  it("shares the promo link with the under-21 advisory in the text", async () => {
    const share = vi.fn(async () => undefined);
    expect(await sharePromotion(promo(), ORIGIN, { share })).toBe("shared");
    expect(share).toHaveBeenCalledWith({
      title: "Synthetic Flyaway",
      text: `Synthetic Flyaway. 21+ · Enjoy responsibly. ${SHARE_ADVISORY}.`,
      url: `${ORIGIN}/promos/synthetic-flyaway`,
    });
    expect(SHARE_ADVISORY).toBe("Please don't share with anyone under 21");
  });

  it("copies the link and advisory without a share sheet, and reports a cancel", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    expect(await sharePromotion(promo(), ORIGIN, { clipboard: { writeText } })).toBe("copied");
    expect(writeText.mock.calls[0]![0]).toContain(SHARE_ADVISORY);

    const abort = Object.assign(new Error("cancel"), { name: "AbortError" });
    const share = vi.fn(async () => {
      throw abort;
    });
    expect(await sharePromotion(promo(), ORIGIN, { share })).toBe("cancelled");
    expect(await sharePromotion(promo(), ORIGIN, {})).toBe("failed");
  });
});
