// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import { createLiveEventsClient } from "../data/events";
import type { CurrentEvent } from "../data/types";
import type { RewardsApi } from "../lib/rewardsApi";
import { DAY_MS, guamTime, startOfGuamDay } from "../lib/time";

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

  it("shows the six filters and keeps the chosen one in the URL", async () => {
    renderAt("/events", live());
    const chips = await screen.findByTestId("events-chips");
    expect(
      within(chips)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["All", "Tonight", "This Weekend", "HåfaPass 21+", "HafaGolf", "Giveaways"]);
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

  it("shows a calm empty state with a way forward", async () => {
    renderAt(
      "/events?filter=tonight",
      clientsWith(now, { source: "live", listEvents: async () => [] }),
    );
    const empty = await screen.findByTestId("events-empty");
    expect(empty.textContent).toContain("Quiet night");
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
