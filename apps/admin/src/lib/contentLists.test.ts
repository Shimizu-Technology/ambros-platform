import { describe, expect, it } from "vitest";
import {
  eventTab,
  eventWhen,
  namesForSlugs,
  openTab,
  tabsWithCounts,
  telHref,
  thumbSrc,
  wordsFromSlug,
} from "./contentLists";

describe("content list helpers (W1)", () => {
  it("prefers the small thumbnail and falls back to the full photo, then nothing", () => {
    expect(thumbSrc({ thumb_url: "a", url: "b" })).toBe("a");
    expect(thumbSrc({ thumb_url: null, url: "b" })).toBe("b");
    expect(thumbSrc(null)).toBeNull();
  });

  it("names slugs from their records, and turns an unknown slug into words", () => {
    expect(namesForSlugs(["guam-hq", "rota-x"], [{ slug: "guam-hq", name: "Guam HQ" }])).toEqual([
      "Guam HQ",
      "Rota X",
    ]);
    expect(wordsFromSlug("saipan-marpac")).toBe("Saipan Marpac");
  });

  it("files events as upcoming, past (finished, or started with no end) or hidden", () => {
    const now = Date.parse("2026-12-11T00:00:00Z");
    const base = { active: true, starts_at: "2026-12-10T08:00:00Z", ends_at: null };
    expect(eventTab(base, now)).toBe("past");
    expect(eventTab({ ...base, ends_at: "2026-12-12T00:00:00Z" }, now)).toBe("upcoming");
    expect(eventTab({ ...base, starts_at: "2027-01-01T00:00:00Z" }, now)).toBe("upcoming");
    expect(eventTab({ ...base, active: false }, now)).toBe("hidden");
  });

  it("writes event times in the island's own clock, naming the end day when it differs", () => {
    expect(
      eventWhen({
        starts_at: "2027-08-15T08:00:00Z",
        ends_at: "2027-08-16T02:00:00Z",
        timezone: "Pacific/Guam",
      }),
    ).toEqual({
      date: "Sun, Aug 15, 2027",
      time: "6:00 PM – Mon, Aug 16, 2027, 12:00 PM Guam time",
    });
    expect(
      eventWhen({ starts_at: "2027-08-15T08:00:00Z", ends_at: null, timezone: "Pacific/Guam" }),
    ).toEqual({ date: "Sun, Aug 15, 2027", time: "6:00 PM Guam time" });
  });

  it("opens the chosen tab, else the first tab with rows", () => {
    const tabs = tabsWithCounts(["b", "b"], (row) => row as "a" | "b", [
      ["a", "A"],
      ["b", "B"],
    ]);
    expect(tabs).toEqual([
      { value: "a", label: "A", count: 0 },
      { value: "b", label: "B", count: 2 },
    ]);
    expect(openTab(tabs, null)).toBe("b");
    expect(openTab(tabs, "a")).toBe("a");
  });

  it("builds tel: links from typed numbers", () => {
    expect(telHref("+1 (671) 000-0202")).toBe("tel:+16710000202");
    expect(telHref("671-000-0202")).toBe("tel:6710000202");
    expect(telHref("n/a")).toBeNull();
  });
});
