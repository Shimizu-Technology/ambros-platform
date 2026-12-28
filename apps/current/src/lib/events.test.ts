import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentEvent } from "../data/types";
import {
  eventWhere,
  eventDayLabel,
  filterEvents,
  filterWindow,
  parseFilter,
  type EventFilter,
} from "./events";
import { guamTime } from "./time";

// Tonight and This Weekend are Guam calendar days (Pacific/Guam, UTC+10, no daylight saving).
// The device zone is pinned far from Guam so a filter that read local time would fail here.
const ORIGINAL_TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Los_Angeles";
});
afterAll(() => {
  process.env.TZ = ORIGINAL_TZ;
});

function ev(id: string, startsAt: number, extra: Partial<CurrentEvent> = {}): CurrentEvent {
  return {
    id,
    title: id,
    startsAt: new Date(startsAt).toISOString(),
    timeLabel: "",
    venue: "Tumon",
    adultOnly: false,
    body: "",
    link: { type: "calendar", label: "Add to calendar" },
    source: "curated",
    ...extra,
  };
}

it("offers course selection only for HafaGolf events without a more specific place", () => {
  const golf = ev("round", 0, { source: "hafagolf", venue: "Guam" });
  expect(eventWhere(golf)).toBe("Choose your course on HafaGolf");
  expect(eventWhere({ ...golf, source: "curated" })).toBe("Guam");
  expect(eventWhere({ ...golf, venue: "First tee", area: "Yona" })).toBe("First tee, Yona");
});

const ids = (events: CurrentEvent[]) => events.map((e) => e.id);

// Thu Dec 10, 2026 … Mon Dec 14, 2026 in Guam.
const THU = (h: number, m = 0) => guamTime(2026, 12, 10, h, m);
const FRI = (h: number, m = 0) => guamTime(2026, 12, 11, h, m);
const SUN = (h: number, m = 0) => guamTime(2026, 12, 13, h, m);
const MON = (h: number, m = 0) => guamTime(2026, 12, 14, h, m);

const EVENTS = [
  ev("thu-late", THU(23, 59)),
  ev("fri-midnight", FRI(0, 0)),
  ev("fri-night", FRI(21)),
  ev("sun-last", SUN(23, 59)),
  ev("mon-early", MON(0, 0)),
  ev("next-fri", guamTime(2026, 12, 18, 20)),
];

describe("Tonight in Pacific/Guam", () => {
  it("runs from 5 PM up to (not including) Guam midnight", () => {
    expect(ids(filterEvents(EVENTS, "tonight", THU(18)))).toEqual(["thu-late"]);
    // One minute before Guam midnight: still Thursday.
    expect(ids(filterEvents(EVENTS, "tonight", THU(23, 59)))).toEqual(["thu-late"]);
    // At Guam midnight Friday begins, even though it is still Thursday morning in UTC.
    expect(ids(filterEvents(EVENTS, "tonight", FRI(0, 0)))).toEqual(["fri-night"]);
  });

  it.each([
    [0, 30],
    [6, 0],
    [16, 59],
    [17, 0],
    [23, 30],
  ] as const)(
    "keeps only evening starts when end times are unknown at %i:%i Guam time",
    (hour, minute) => {
      const rows = [
        ev("morning", THU(7, 30)),
        ev("afternoon", THU(16, 59)),
        ev("evening", THU(17)),
        ev("late", THU(23, 59)),
        ev("tomorrow", FRI(0)),
      ];
      expect(ids(filterEvents(rows, "tonight", THU(hour, minute)))).toEqual(["evening", "late"]);
    },
  );

  it("includes earlier starts that run past 5 PM until they finish", () => {
    const rows = [
      ev("day", THU(12), { endsAt: new Date(THU(17)).toISOString() }),
      ev("evening", THU(16), { endsAt: new Date(THU(22)).toISOString() }),
    ];
    expect(ids(filterEvents(rows, "tonight", THU(16)))).toEqual(["evening"]);
    expect(ids(filterEvents(rows, "tonight", THU(18)))).toEqual(["evening"]);
    expect(filterEvents(rows, "tonight", THU(22))).toEqual([]);
  });

  it("uses Guam's day even when the instant is a different date in UTC and on the device", () => {
    // Fri 08:30 in Guam is Thu 22:30 UTC and Thu 14:30 in Los Angeles.
    const now = FRI(8, 30);
    expect(new Date(now).getUTCDate()).toBe(10);
    expect(new Date(now).getDate()).toBe(10);
    expect(filterWindow("tonight", now)).toEqual([FRI(17), guamTime(2026, 12, 12, 0)]);
  });
});

describe("This Weekend in Pacific/Guam", () => {
  it("on a weekday is the coming Friday 00:00 to Monday 00:00", () => {
    expect(filterWindow("weekend", THU(12))).toEqual([FRI(0), MON(0)]);
    expect(ids(filterEvents(EVENTS, "weekend", THU(23, 59)))).toEqual([
      "fri-midnight",
      "fri-night",
      "sun-last",
    ]);
  });

  it("during the weekend starts today and still ends at Monday 00:00 Guam", () => {
    expect(filterWindow("weekend", SUN(12))).toEqual([SUN(0), MON(0)]);
    expect(ids(filterEvents(EVENTS, "weekend", SUN(23, 59)))).toEqual(["sun-last"]);
  });

  it("rolls to the next weekend at Monday 00:00 Guam", () => {
    expect(filterWindow("weekend", MON(0, 0))).toEqual([
      guamTime(2026, 12, 18, 0),
      guamTime(2026, 12, 21, 0),
    ]);
    expect(ids(filterEvents(EVENTS, "weekend", MON(0, 0)))).toEqual(["next-fri"]);
  });
});

describe("All and the source filters", () => {
  const sources = [
    ev("hp-21", FRI(19), {
      adultOnly: true,
      source: "hafapass",
      link: { type: "hafapass", label: "", url: "x" },
    }),
    ev("hp-all-ages", FRI(10), {
      source: "hafapass",
      link: { type: "hafapass", label: "", url: "x" },
    }),
    ev("golf", guamTime(2026, 12, 12, 7), {
      source: "hafagolf",
      link: { type: "hafagolf", label: "", url: "x" },
    }),
    // Partner events whose link isn't usable: not tappable, but still under their source chip.
    ev("hp-no-link", FRI(22), { adultOnly: true, source: "hafapass" }),
    ev("golf-no-link", guamTime(2026, 12, 12, 9), { source: "hafagolf" }),
    ev("spin", THU(19), { isGiveaway: true }),
    ev("yesterday", guamTime(2026, 12, 9, 19), { isGiveaway: true }),
  ];
  const now = THU(12);

  it("All is every upcoming Guam day, soonest first; earlier days drop off", () => {
    expect(ids(filterEvents(sources, "all", now))).toEqual([
      "spin",
      "hp-all-ages",
      "hp-21",
      "hp-no-link",
      "golf",
      "golf-no-link",
    ]);
  });

  it("HåfaPass 21+, HafaGolf and Giveaways pick by source and marker", () => {
    expect(ids(filterEvents(sources, "hafapass", now))).toEqual(["hp-21", "hp-no-link"]);
    expect(ids(filterEvents(sources, "hafagolf", now))).toEqual(["golf", "golf-no-link"]);
    expect(ids(filterEvents(sources, "giveaways", now))).toEqual(["spin"]);
  });
});

describe("the filter in the URL", () => {
  it.each<[string, EventFilter]>([
    ["", "all"],
    ["filter=tonight", "tonight"],
    ["filter=weekend", "weekend"],
    ["filter=hafapass", "hafapass"],
    ["filter=hafagolf", "hafagolf"],
    ["filter=giveaways", "giveaways"],
    ["filter=nope", "all"],
    ["when=weekend", "weekend"],
    ["when=week", "all"],
  ])("?%s → %s", (query, expected) => {
    expect(parseFilter(new URLSearchParams(query))).toBe(expected);
  });
});

describe("Row day labels and finished events (B-02)", () => {
  const golf = ev("golf", SUN(7), { endsAt: new Date(SUN(12)).toISOString() });
  const party = ev("party", SUN(19), { endsAt: new Date(SUN(23)).toISOString() });
  const open = ev("open", SUN(9));

  it("says Today before 5 PM Guam time and Tonight from 5 PM", () => {
    expect(eventDayLabel(open, SUN(6))).toBe("Today");
    expect(eventDayLabel(golf, SUN(6))).toBe("Today");
    expect(eventDayLabel(party, SUN(6))).toBe("Tonight");
    expect(eventDayLabel(ev("five", SUN(17)), SUN(6))).toBe("Tonight");
    expect(eventDayLabel(ev("late", SUN(16, 59)), SUN(6))).toBe("Today");
    expect(eventDayLabel(party, FRI(12))).toBe("Sun");
  });

  it("says Now while an event with an end time is running", () => {
    expect(eventDayLabel(golf, SUN(8))).toBe("Now");
    expect(eventDayLabel(open, SUN(10))).toBe("Today");
  });

  it("drops an event once its end time has passed", () => {
    const list = [golf, party, open];
    expect(ids(filterEvents(list, "all", SUN(8)))).toEqual(["golf", "open", "party"]);
    expect(ids(filterEvents(list, "all", SUN(13)))).toEqual(["open", "party"]);
    const late = ev("late", SUN(16), { endsAt: new Date(MON(1)).toISOString() });
    expect(ids(filterEvents([...list, late], "tonight", SUN(23)))).toEqual(["late"]);
  });
});
