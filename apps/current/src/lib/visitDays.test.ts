import { describe, expect, it } from "vitest";
import type { PickupStore } from "../data/types";
import { guamTime } from "./time";
import {
  bookableDays,
  demoVisitDays,
  pickedDay,
  visitDayLabels,
  windowReasonWords,
  windowStartMinutes,
  windowStillOpen,
} from "./visitDays";

const WINDOWS = [
  { id: "am", label: "10 AM – 12 PM" },
  { id: "mid", label: "1 – 3 PM" },
  { id: "pm", label: "4 – 6 PM" },
];
const STORE: PickupStore = {
  id: "store-1",
  name: "Sample Store",
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  windows: WINDOWS,
};

describe("visit days", () => {
  it("labels a Guam calendar date the same in any device zone", () => {
    expect(visitDayLabels("2026-12-22")).toMatchObject({ dow: "Tue", label: "Dec 22" });
    expect(visitDayLabels("nope").label).toBe("nope");
  });

  it("reads window starts from legacy and clock ids", () => {
    expect(windowStartMinutes("am")).toBe(600);
    expect(windowStartMinutes("1330-1530")).toBe(810);
    expect(windowStartMinutes("bad")).toBeNull();
  });

  // Same-day booking with an hour's cutoff, a rule staff can turn on.
  const SAME_DAY = { daysAhead: 14, leadMinutes: 60, sameDay: true };

  it("starts tomorrow by default, with no cutoff, up to 21 days ahead (today's behavior)", () => {
    const now = guamTime(2026, 12, 21, 9, 30);
    const days = demoVisitDays(STORE, WINDOWS, now);
    expect(days[0]?.iso).toBe("2026-12-22");
    expect(days[0]?.windows.every((w) => w.open)).toBe(true);
    expect(days).toHaveLength(21);
    expect(days.at(-1)?.iso).toBe("2027-01-11");
  });

  it("closes windows that start within the cutoff", () => {
    const now = guamTime(2026, 12, 21, 9, 30);
    const [today] = demoVisitDays(STORE, WINDOWS, now, SAME_DAY);
    expect(today?.iso).toBe("2026-12-21");
    expect(today?.windows.map((w) => [w.id, w.open, w.reason])).toEqual([
      ["am", false, "too_soon"],
      ["mid", true, null],
      ["pm", true, null],
    ]);
  });

  it("late in the Guam evening, today has nothing left and tomorrow is open", () => {
    const now = guamTime(2026, 12, 21, 22, 30);
    const days = demoVisitDays(STORE, WINDOWS, now, SAME_DAY);
    expect(days[0]?.iso).toBe("2026-12-21");
    expect(days[0]?.windows.every((w) => !w.open)).toBe(true);
    const open = bookableDays(days);
    expect(open[0]?.iso).toBe("2026-12-22");
    expect(open[0]?.windows.every((w) => w.open)).toBe(true);
  });

  it("offers today through the days-ahead limit, on the store's weekdays only", () => {
    const now = guamTime(2026, 12, 21, 8);
    const all = demoVisitDays(STORE, WINDOWS, now, SAME_DAY);
    expect(all).toHaveLength(15);
    expect(all.at(-1)?.iso).toBe("2027-01-04");
    const weekends = demoVisitDays({ ...STORE, weekdays: [0, 6] }, WINDOWS, now, {
      daysAhead: 7,
      leadMinutes: 60,
      sameDay: true,
    });
    expect(weekends.map((d) => d.iso)).toEqual(["2026-12-26", "2026-12-27"]);
  });

  it("knows when a picked window is still open", () => {
    const days = demoVisitDays(STORE, WINDOWS, guamTime(2026, 12, 21, 9, 30), SAME_DAY);
    const today = pickedDay({ days }, "2026-12-21");
    expect(windowStillOpen(today, "mid")).toBe(true);
    expect(windowStillOpen(today, "am")).toBe(false);
    expect(windowStillOpen(null, "mid")).toBe(false);
    expect(pickedDay({ days }, "2027-02-01")).toBeNull();
  });

  it("names why a window is closed", () => {
    expect(windowReasonWords("full")).toBe("Full");
    expect(windowReasonWords("too_soon")).toBe("Starts too soon");
  });
});
