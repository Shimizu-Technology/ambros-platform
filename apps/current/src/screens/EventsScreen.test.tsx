// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import type { RewardsApi } from "../lib/rewardsApi";

afterEach(cleanup);

const rewardsApi = { available: false, restore: vi.fn(async () => null) } as unknown as RewardsApi;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderEvents(path: string, clients?: DataClients) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={clients} rewardsApi={rewardsApi} />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("This Week tab", () => {
  it("shows the six filters and keeps the chosen one in the URL", async () => {
    renderEvents("/events");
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
    renderEvents("/events?filter=giveaways");
    const chips = await screen.findByTestId("events-chips");
    expect(
      within(chips).getByRole("button", { name: "Giveaways" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByTestId("event-row-wine-bakery")).toBeTruthy();
    expect(screen.queryByTestId("event-row-golf")).toBeNull();
  });

  it("shows a calm empty state with a way forward", async () => {
    const clients = {
      ...createFixtureClients(),
      events: { source: "live" as const, listEvents: async () => [] },
    };
    renderEvents("/events?filter=tonight", clients);
    const empty = await screen.findByTestId("events-empty");
    expect(empty.textContent).toContain("Quiet night");
    fireEvent.click(within(empty).getByRole("button", { name: "See This Weekend" }));
    expect(screen.getByTestId("location").textContent).toBe("/events?filter=weekend");
  });

  it("shows a calm couldn't-load state when the events feed fails, while other tabs keep working", async () => {
    const clients = {
      ...createFixtureClients(),
      events: { source: "live" as const, listEvents: () => Promise.reject(new Error("down")) },
    };
    renderEvents("/events", clients);
    const degraded = await screen.findByTestId("events-degraded");
    expect(degraded.getAttribute("role")).toBe("status");
    expect(within(degraded).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByTestId("screen-error")).toBeNull();
  });
});
