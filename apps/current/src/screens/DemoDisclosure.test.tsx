// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import type { RewardsApi } from "../lib/rewardsApi";

afterEach(cleanup);

const rewardsApi = {
  available: false,
  restore: vi.fn(async () => null),
} as unknown as RewardsApi;

/** Preview with every feed live: only the drop (hero, countdown) is still a fixture. */
function liveClients({ dropDrawInCatalog = true } = {}): DataClients {
  const base = createFixtureClients();
  return {
    events: { ...base.events, source: "live", listEvents: base.events.listEvents },
    promotions: {
      source: "live",
      getPromotions: async () => ({ ...(await base.promotions.getPromotions()), pastDrops: [] }),
    },
    catalog: {
      ...base.catalog,
      source: "live",
      getCatalog: async () => {
        const catalog = await base.catalog.getCatalog();
        return dropDrawInCatalog
          ? catalog
          : { ...catalog, items: catalog.items.filter((i) => i.id !== "fokai-bucket-seat") };
      },
    },
    scan: { ...base.scan, source: "live" },
    pickup: { ...base.pickup, source: "live" },
  } as DataClients;
}

function renderDrop(appClients: DataClients) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <App clients={appClients} rewardsApi={rewardsApi} />
    </MemoryRouter>,
  );
}

describe("Drop fine print (B-03)", () => {
  it("names the draw item when the catalog has it", async () => {
    renderDrop(liveClients());
    const hero = await screen.findByTestId("drop-hero");
    expect(hero.querySelector(".cd-fine")?.textContent).toMatch(/The .+ is a draw\.$/);
  });

  it("leaves the draw sentence out when the item isn't in the catalog", async () => {
    renderDrop(liveClients({ dropDrawInCatalog: false }));
    const hero = await screen.findByTestId("drop-hero");
    const fine = hero.querySelector(".cd-fine")?.textContent ?? "";
    expect(fine).toMatch(/on island\.$/);
    expect(fine).not.toContain("draw");
  });
});
