// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import { createLiveEventsClient } from "../data/events";
import type { CurrentEvent } from "../data/types";
import type { RewardsApi } from "../lib/rewardsApi";
import { DAY_MS, guamTime, monthDay, startOfGuamDay, weekendFriday } from "../lib/time";

const rewardsApi = { available: false, restore: vi.fn(async () => null) } as unknown as RewardsApi;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(path: string, clients: DataClients) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={clients} rewardsApi={rewardsApi} />
      <LocationProbe />
    </MemoryRouter>,
  );
}

function event(id: string, startsAt: number, extra: Partial<CurrentEvent> = {}): CurrentEvent {
  return {
    id,
    title: `Synthetic ${id}`,
    startsAt: new Date(startsAt).toISOString(),
    timeLabel: "",
    venue: "Tumon",
    adultOnly: false,
    body: "",
    source: "curated",
    link: { type: "calendar", label: "Add to calendar" },
    ...extra,
  };
}

/** Events relative to the pinned clock, so every test means the same thing on any weekday. */
function eventsFor(now: number): CurrentEvent[] {
  const tomorrow = startOfGuamDay(now) + DAY_MS;
  return [
    event("golf", tomorrow + 7 * 3600 * 1000, {
      adultOnly: true,
      source: "hafagolf",
      link: { type: "hafagolf", label: "Register on HafaGolf", url: "https://example.invalid/go" },
    }),
    event("spin", tomorrow + 19 * 3600 * 1000, { isGiveaway: true }),
    event("cleanup", tomorrow + 2 * DAY_MS + 7 * 3600 * 1000),
  ];
}

function clientsWith(now: number, events: DataClients["events"]): DataClients {
  return { ...createFixtureClients(now), events };
}

// The clock is pinned before fixtures are built and before rendering, and restored afterwards.
// Wednesday noon and late Sunday night in Guam (the edge that used to make these fail weekly).
describe.each([
  ["a Wednesday", guamTime(2026, 12, 9, 12)],
  ["a Sunday night", guamTime(2026, 12, 13, 22, 30)],
])("This Week tab on %s in Guam", (_label, now) => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const live = () =>
    clientsWith(now, { source: "live", listEvents: async () => eventsFor(Date.now()) });

  it.each([
    [-1, ""],
    [0, " and beyond"],
  ])("checks the last pick against Guam midnight (%i ms)", async (offset, suffix) => {
    const nextWeek = startOfGuamDay(now) + 7 * DAY_MS;
    const pick = event("late", nextWeek + offset);
    renderAt("/events", clientsWith(now, { source: "live", listEvents: async () => [pick] }));
    const row = await screen.findByTestId("event-row-late");
    expect(row.querySelector(".ev-when")?.textContent).toBe(offset ? "11:59 PM" : "12 AM");
    expect(screen.getByText(/^One pick/).textContent).toBe(
      `One pick. ${monthDay(now)} – ${monthDay(nextWeek - 1)}${suffix}.`,
    );
  });

  it("keeps Now and Tonight but omits Today under today's dated heading", async () => {
    const noon = startOfGuamDay(now) + DAY_MS / 2;
    vi.setSystemTime(noon);
    const hour = 3_600_000;
    const rows = [
      event("live", noon - hour, { endsAt: new Date(noon + hour).toISOString() }),
      event("day", noon + hour),
      event("night", noon + 5 * hour),
    ];
    renderAt("/events", clientsWith(noon, { source: "live", listEvents: async () => rows }));
    expect(await screen.findByRole("heading", { name: /^Today · / })).toBeTruthy();
    const label = (id: string) =>
      screen.getByTestId(`event-row-${id}`).querySelector(".ev-when span");
    expect(label("day")).toBeNull();
    expect(label("live")?.textContent).toBe("Now");
    expect(label("night")?.textContent).toBe("Tonight");
  });

  it("hides partners without events and keeps the chosen one in the URL", async () => {
    renderAt("/events", live());
    const chips = await screen.findByTestId("events-chips");
    expect(
      within(chips)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["All", "Tonight", "This Weekend", "HafaGolf", "Giveaways"]);
    expect(within(chips).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(within(chips).getByRole("button", { name: "HafaGolf" }));
    expect(screen.getByTestId("location").textContent).toBe("/events?filter=hafagolf");
    expect(
      within(chips).getByRole("button", { name: "HafaGolf" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByTestId("event-row-golf")).toBeTruthy();
    expect(screen.queryByTestId("event-row-cleanup")).toBeNull();
  });

  it("opens straight onto the filter in the URL (reload, Back, shared link)", async () => {
    renderAt("/events?filter=giveaways", live());
    const chips = await screen.findByTestId("events-chips");
    expect(
      within(chips).getByRole("button", { name: "Giveaways" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(await screen.findByTestId("event-row-spin")).toBeTruthy();
    expect(screen.queryByTestId("event-row-golf")).toBeNull();
  });

  it("counts giveaways without promising what they hand out, and clears the filter with All", async () => {
    renderAt("/events?filter=giveaways", live());
    expect(await screen.findByText(/^(One|Two|Three|Four|Five|\d+) picks?\.$/)).toBeTruthy();
    expect(screen.queryByText(/Free merch|Members only/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("location").textContent).toBe("/events");
    expect(screen.getByTestId("event-row-golf")).toBeTruthy();
  });

  it("keeps a missing event address until the visitor returns to all events", async () => {
    renderAt("/events/gone?filter=tonight", live());
    expect(await screen.findByRole("heading", { name: "This event isn’t available" })).toBeTruthy();
    expect(screen.getByTestId("location").textContent).toContain("/events/gone");
    fireEvent.click(screen.getByRole("link", { name: "All events" }));
    expect(await screen.findByTestId("event-row-golf")).toBeTruthy();
    expect(screen.getByTestId("location").textContent).toBe("/events");
  });

  it.each([0, 1, 2, 3, 4])(
    "tops up %i weekend picks from Monday onward, in order",
    async (count) => {
      const monday = weekendFriday(now) + 3 * DAY_MS;
      const picks = Array.from({ length: count }, (_, i) =>
        event(String(i), monday - 60000 * (i + 1), { adultOnly: i === 1 }),
      );
      const rows = [
        ...picks,
        event("last", monday + 3 * DAY_MS),
        event("next", monday, { adultOnly: true }),
        event("later", monday + DAY_MS),
        event("third", monday + 2 * DAY_MS),
        event("early", weekendFriday(now) - 1),
      ];
      renderAt(
        "/events?filter=weekend",
        clientsWith(now, { source: "live", listEvents: async () => rows }),
      );
      await screen.findByTestId("events-chips");
      expect(Boolean(screen.queryByText(/Bring your ID/))).toBe(count >= 2);
      expect(Boolean(screen.queryByRole("heading", { level: 2, name: "Coming up" }))).toBe(
        count < 3,
      );
      expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(Math.max(0, 3 - count));
      const expected = [
        ...picks.reverse().map((e) => e.id),
        ...["next", "later", "third"].slice(0, Math.max(0, 3 - count)),
      ].map((id) => "event-row-" + id);
      expect(screen.getAllByTestId(/^event-row-/).map((el) => el.dataset.testid)).toEqual(expected);
      cleanup();
      renderAt("/", clientsWith(now, { source: "live", listEvents: async () => rows }));
      await screen.findByTestId(expected[0]!);
      expect(Boolean(screen.queryByRole("heading", { name: "Coming up" }))).toBe(count < 3);
      expect(screen.getAllByTestId(/^event-row-/).map((el) => el.dataset.testid)).toEqual(expected);
    },
  );

  it.each([true, false, null, undefined])(
    "shows the staff alcohol note only for true (got %s)",
    async (flag) => {
      const events = createLiveEventsClient(
        "https://api.example.invalid",
        async () =>
          new Response(
            JSON.stringify({
              events: [
                {
                  id: 7,
                  slug: "cleanup",
                  starts_at: new Date(now).toISOString(),
                  title: "Beach cleanup",
                  source_kind: "curated",
                  no_alcohol_served: flag,
                },
              ],
            }),
          ),
      );
      renderAt("/events/cleanup", clientsWith(now, events));
      const sheet = await screen.findByTestId("event-sheet");
      expect(sheet.textContent?.includes("No alcohol served")).toBe(flag === true);
      expect(sheet.querySelector(".p-date")).toBeTruthy();
      expect(sheet.querySelector(".p-in > .k")).toBeNull();
    },
  );

  it("shows event media and exports a curated event with escaped text and UTC times", async () => {
    const cleanupEvent = event("beach", now, {
      title: "Beach, cleanup; morning",
      venue: "Park\nWest",
      endsAt: new Date(now + 3600000).toISOString(),
      photo: { path: "", url: "https://media.example.invalid/beach.jpg", alt: "Beach" },
    });
    renderAt(
      "/events/beach",
      clientsWith(now, { source: "live", listEvents: async () => [cleanupEvent] }),
    );
    const sheet = await screen.findByTestId("event-sheet");
    expect(within(sheet).getByAltText("Beach").getAttribute("src")).toBe(cleanupEvent.photo?.url);
    expect(sheet.querySelector(".p-date")).toBeNull();
    expect(sheet.querySelector(".p-in > .k")).toBeTruthy();
    expect(
      within(sheet)
        .getByRole("link", { name: /Park\s+West/ })
        .getAttribute("href"),
    ).toBe("https://www.google.com/maps/search/?api=1&query=Park%20West%2C%20Guam");
    const link = within(sheet).getByRole("link", { name: "Add to calendar" });
    expect(link.getAttribute("download")).toMatch(/\.ics$/);
    const ics = decodeURIComponent(link.getAttribute("href")!.split(",")[1]!);
    expect(ics).toContain("SUMMARY:Beach\\, cleanup\\; morning");
    expect(ics).toContain("LOCATION:Park\\nWest");
    expect(ics).toContain(
      "DTSTART:" + new Date(now).toISOString().replace(/[-:]/g, "").replace(".000", ""),
    );
    expect(ics).toContain(
      "DTEND:" + new Date(now + 3600000).toISOString().replace(/[-:]/g, "").replace(".000", ""),
    );
  });

  it("shows a calm empty state with a way forward", async () => {
    renderAt(
      "/events?filter=tonight",
      clientsWith(now, { source: "live", listEvents: async () => [] }),
    );
    const empty = await screen.findByTestId("events-empty");
    expect(empty.textContent).toContain("Quiet night");
    expect(within(screen.getByTestId("events-chips")).getAllByRole("button")).toHaveLength(3);
    expect(screen.queryByText(/Nothing yet/)).toBeNull();
    fireEvent.click(within(empty).getByRole("button", { name: "See This Weekend" }));
    expect(screen.getByTestId("location").textContent).toBe("/events?filter=weekend");
  });

  it("shows a calm couldn't-load state when the events feed fails", async () => {
    renderAt(
      "/events",
      clientsWith(now, { source: "live", listEvents: () => Promise.reject(new Error("down")) }),
    );
    const degraded = await screen.findByTestId("events-degraded");
    expect(degraded.getAttribute("role")).toBe("status");
    expect(within(degraded).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByTestId("screen-error")).toBeNull();
  });
});

describe("a stalled events feed", () => {
  afterEach(cleanup);

  const stalledClient = () =>
    clientsWith(Date.now(), { source: "live", listEvents: () => new Promise<never>(() => {}) });

  it("never holds up the Drop or Rewards tabs", async () => {
    renderAt("/", stalledClient());
    expect(await screen.findByTestId("weekend-loading")).toBeTruthy();
    expect(screen.queryByTestId("screen-loading")).toBeNull();

    cleanup();
    renderAt("/rewards", stalledClient());
    expect(await screen.findByRole("heading", { name: "The ladder" })).toBeTruthy();
  });

  it("reaches the Events retry state at the client's deadline", async () => {
    const stalledFetch = vi.fn(() => new Promise<Response>(() => {}));
    const events = createLiveEventsClient(
      "https://api.example.invalid",
      stalledFetch as unknown as typeof fetch,
      30,
    );
    renderAt("/events", clientsWith(Date.now(), events));
    expect(screen.getByTestId("screen-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("events-degraded")).toBeTruthy());
  });
});
