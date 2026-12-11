import { describe, expect, it } from "vitest";
import {
  announcementStatusLabel,
  announcementTab,
  eventTab,
  eventWhen,
  namesForSlugs,
  openTab,
  plainWhen,
  promotionTab,
  sortEventsForTab,
  tabsWithCounts,
  thumbSrc,
  wordsFromSlug,
  zoneWords,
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

  it("sorts a tab by start time: Past newest first, Upcoming and Hidden soonest first", () => {
    const rows = [
      { id: 1, starts_at: "2027-03-01T00:00:00Z" },
      { id: 2, starts_at: "not a date" },
      { id: 3, starts_at: "2027-01-01T00:00:00Z" },
      { id: 4, starts_at: "2027-01-01T00:00:00Z" },
    ];
    const ids = (tab: "upcoming" | "past" | "hidden") =>
      sortEventsForTab(rows, tab).map((r) => r.id);
    expect(ids("upcoming")).toEqual([3, 4, 1, 2]);
    expect(ids("hidden")).toEqual([3, 4, 1, 2]);
    expect(ids("past")).toEqual([1, 3, 4, 2]);
    // A copy: the list it was given keeps its order.
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3, 4]);
  });

  it("keeps an event that ends exactly now under Upcoming, and moves it a millisecond later", () => {
    const end = "2026-12-11T00:00:00.000Z";
    const event = { active: true, starts_at: "2026-12-10T22:00:00Z", ends_at: end };
    expect(eventTab(event, Date.parse(end))).toBe("upcoming");
    expect(eventTab(event, Date.parse(end) + 1)).toBe("past");
  });

  it("rolls the date over at Guam midnight (UTC+10), not UTC midnight", () => {
    // 13:59 UTC is 11:59 PM in Guam; 14:00 UTC is midnight, the next Guam day.
    expect(
      eventWhen({ starts_at: "2027-08-15T13:59:00Z", ends_at: null, timezone: "Pacific/Guam" }),
    ).toEqual({ date: "Sun, Aug 15, 2027", time: "11:59 PM Guam time" });
    expect(
      eventWhen({ starts_at: "2027-08-15T14:00:00Z", ends_at: null, timezone: "Pacific/Guam" }),
    ).toEqual({ date: "Mon, Aug 16, 2027", time: "12:00 AM Guam time" });
    expect(plainWhen("2027-08-15T14:00:00Z", "Pacific/Guam")).toBe(
      "Aug 16, 2027, 12:00 AM Guam time",
    );
  });

  it("labels the zone a time really uses: an unknown zone falls back to Guam and says so", () => {
    expect(zoneWords("Pacific/Saipan")).toBe("Saipan time");
    expect(zoneWords("Not/A_Zone")).toBe("Guam time");
    expect(zoneWords("")).toBe("Guam time");
    expect(plainWhen("2027-08-15T14:00:00Z", "Not/A_Zone")).toBe(
      "Aug 16, 2027, 12:00 AM Guam time",
    );
    expect(plainWhen("not a date", "Pacific/Guam")).toBe("Date not set");
    expect(plainWhen("2027-08-15T14:00:00Z", "Pacific/Guam", { zone: false })).toBe(
      "Aug 16, 2027, 12:00 AM",
    );
  });

  it("files promotions and announcements under the plain-word tabs", () => {
    expect(promotionTab({ status: "live" })).toBe("running");
    expect(promotionTab({ status: "scheduled" })).toBe("scheduled");
    expect(promotionTab({ status: "ended" })).toBe("ended");
    expect(promotionTab({ status: "inactive" })).toBe("hidden");
    expect(announcementTab({ status: "live" })).toBe("live");
    expect(announcementTab({ status: "scheduled" })).toBe("scheduled");
    expect(announcementTab({ status: "expired" })).toBe("ended");
    expect(announcementTab({ status: "inactive" })).toBe("hidden");
  });

  it("says Live now only when the site shows the announcement", () => {
    expect(announcementStatusLabel({ status: "live", publicly_visible: true })).toBe("Live now");
    expect(announcementStatusLabel({ status: "live", publicly_visible: false })).toBe(
      "Hidden island",
    );
    expect(announcementStatusLabel({ status: "expired", publicly_visible: false })).toBe("Ended");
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
});
