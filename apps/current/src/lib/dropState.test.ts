import { describe, expect, it } from "vitest";
import type { DropPromotion, Promotion, PromotionsPayload } from "../data/types";
import {
  countdownTo,
  dropPhase,
  latestPromotion,
  nextRelease,
  promoRows,
  resolveHero,
} from "./dropState";
import { clockLabel, dropWhenLong, dropWhenShort, guamTime } from "./time";

// Release: Fri Dec 11, 2026 at 6 PM in Guam (08:00 UTC).
const RELEASE = guamTime(2026, 12, 11, 18);
const END = guamTime(2026, 12, 25, 18);

function drop(overrides: Partial<DropPromotion> = {}): DropPromotion {
  return {
    id: "drop-04",
    kind: "drop",
    number: "04",
    name: "The Fōkai drop",
    headline: ["The Fōkai", "drop"],
    collab: "Budweiser × Fōkai",
    tagline: "Red camo beach gear.",
    startsAt: new Date(RELEASE).toISOString(),
    endsAt: new Date(END).toISOString(),
    heroPhoto: { path: "photos/x.jpg", alt: "" },
    leadItemId: "fokai-umbrella",
    stockTotal: 60,
    stockLeft: 42,
    perMemberLimit: 1,
    ...overrides,
  };
}

function promo(id: string, startsAt: number, endsAt: number): Promotion {
  return {
    id,
    kind: "promotion",
    kicker: "Giveaway",
    title: id,
    line: "",
    startsAt: new Date(startsAt).toISOString(),
    endsAt: new Date(endsAt).toISOString(),
  };
}

const payload = (drops: DropPromotion[], promotions: Promotion[] = []): PromotionsPayload => ({
  drops,
  promotions,
  pastDrops: [],
});

describe("drop release time in Pacific/Guam", () => {
  it("is 08:00 UTC for 6 PM Guam (UTC+10, no daylight saving)", () => {
    expect(new Date(RELEASE).toISOString()).toBe("2026-12-11T08:00:00.000Z");
  });

  it("labels the release in Guam time whatever the device zone", () => {
    expect(dropWhenShort(RELEASE)).toBe("Fri 12.11 · 6 PM");
    expect(dropWhenLong(RELEASE)).toBe("Friday, Dec 11 at 6 PM");
    expect(clockLabel(guamTime(2026, 12, 12, 7, 30))).toBe("7:30 AM");
  });
});

describe("dropPhase", () => {
  it("is before until the release instant", () => {
    expect(dropPhase(drop(), RELEASE - 1)).toBe("before");
  });

  it("is live from the release instant while stock remains", () => {
    expect(dropPhase(drop(), RELEASE)).toBe("live");
    expect(dropPhase(drop(), END - 1)).toBe("live");
  });

  it("is over at the end time or when it sells out", () => {
    expect(dropPhase(drop(), END)).toBe("over");
    expect(dropPhase(drop({ stockLeft: 0 }), RELEASE + 1000)).toBe("over");
  });
});

describe("countdownTo", () => {
  it("splits the time left into days, hours, minutes and seconds", () => {
    const now = RELEASE - (1 * 86400 + 21 * 3600 + 5 * 60 + 9) * 1000;
    expect(countdownTo(RELEASE, now)).toMatchObject({ days: 1, hours: 21, minutes: 5, seconds: 9 });
  });

  it("never goes negative", () => {
    expect(countdownTo(RELEASE, RELEASE + 5000)).toMatchObject({
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      totalMs: 0,
    });
  });
});

describe("nextRelease", () => {
  it("uses the featured countdown until release and then looks ahead", () => {
    const first = drop();
    const second = drop({ id: "next", startsAt: new Date(RELEASE + 3600000).toISOString() });
    const feed = payload([second, first]);
    expect(nextRelease(feed, resolveHero(feed, RELEASE - 1), RELEASE - 1)).toBe(first);
    expect(nextRelease(feed, resolveHero(feed, RELEASE), RELEASE)).toBe(second);
    expect(nextRelease(feed, resolveHero(feed, END), END)).toBeNull();
  });

  it("ignores an ended demo drop and a running promotion", () => {
    const feed = payload([drop()], [promo("live", RELEASE - 1000, END)]);
    expect(nextRelease(feed, resolveHero(feed, RELEASE - 1, "over"), RELEASE - 1)).toBeNull();
  });
});

describe("resolveHero", () => {
  const running = promo("flyaway", RELEASE - 86400000 * 5, END + 86400000 * 30);
  const older = promo("spin", RELEASE - 86400000 * 10, END + 86400000 * 30);

  it("shows the countdown before the release", () => {
    const hero = resolveHero(payload([drop()]), RELEASE - 60_000);
    expect(hero).toMatchObject({ kind: "drop", phase: "before" });
  });

  it("shows N left once live", () => {
    const hero = resolveHero(payload([drop()]), RELEASE + 60_000);
    expect(hero).toMatchObject({ kind: "drop", phase: "live" });
  });

  it("hands off to the next drop when the current one is over", () => {
    const next = drop({
      id: "drop-05",
      number: "05",
      startsAt: new Date(END + 86400000).toISOString(),
      endsAt: new Date(END + 86400000 * 10).toISOString(),
    });
    const hero = resolveHero(payload([drop(), next], [running]), END + 1000);
    expect(hero.kind).toBe("drop");
    if (hero.kind === "drop") expect(hero.drop.id).toBe("drop-05");
  });

  it("falls back to the latest running promotion with no next drop", () => {
    const hero = resolveHero(payload([drop({ stockLeft: 0 })], [older, running]), RELEASE + 1000);
    expect(hero.kind).toBe("promotion");
    if (hero.kind === "promotion") {
      expect(hero.promotion.id).toBe("flyaway");
      expect(hero.endedDrop?.id).toBe("drop-04");
    }
  });

  it("shows nothing loud when there is no drop and no promotion", () => {
    expect(resolveHero(payload([drop()]), END + 1000).kind).toBe("none");
  });

  it("lets the demo override force each state", () => {
    const now = RELEASE - 60_000;
    expect(resolveHero(payload([drop()], [running]), now, "live")).toMatchObject({
      kind: "drop",
      phase: "live",
    });
    expect(resolveHero(payload([drop()], [running]), now, "over").kind).toBe("promotion");
    expect(resolveHero(payload([drop()], [running]), END + 1000, "before")).toMatchObject({
      kind: "drop",
      phase: "before",
    });
  });
});

describe("promotion rows", () => {
  it("lists at most two running promotions, newest first, without the hero's", () => {
    const a = promo("a", RELEASE - 3000, END);
    const b = promo("b", RELEASE - 2000, END);
    const c = promo("c", RELEASE - 1000, END);
    const ended = promo("ended", RELEASE - 9000, RELEASE - 5000);
    expect(promoRows([a, b, c, ended], RELEASE, null).map((p) => p.id)).toEqual(["c", "b"]);
    expect(promoRows([a, b, c], RELEASE, "c").map((p) => p.id)).toEqual(["b", "a"]);
    expect(latestPromotion([a, ended], RELEASE)?.id).toBe("a");
  });
});
