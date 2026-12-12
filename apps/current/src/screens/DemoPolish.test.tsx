// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

describe("Scan tab without a pretend camera (B-06)", () => {
  it("shows the card art and the phone-camera instruction, with typing the code as a button", async () => {
    render(
      <MemoryRouter initialEntries={["/scan"]}>
        <App clients={createFixtureClients()} rewardsApi={rewardsApi} />
      </MemoryRouter>,
    );
    const how = await screen.findByTestId("scan-how");
    expect(how.textContent).toContain(
      "Open your phone’s camera and point it at the QR on the card.",
    );
    expect(how.querySelector("svg.scan-card")).toBeTruthy();
    const stage = screen.getByTestId("scan-stage");
    expect(stage.textContent).not.toContain("Line up the code");
    expect(stage.querySelector(".vf, .vf-box")).toBeNull();
    const typeCode = screen.getByRole("button", { name: "Type the code instead" });
    expect(typeCode.className).toContain("btn");
    // The demo shutter stays on preview, where claims are demo claims.
    expect(screen.getByTestId("scan-shutter")).toBeTruthy();
  });
});

describe("Sign in for returning members (B-15)", () => {
  function renderAt(path: string) {
    render(
      <MemoryRouter initialEntries={[path]}>
        <App clients={createFixtureClients()} rewardsApi={rewardsApi} />
      </MemoryRouter>,
    );
  }

  it("puts Sign in beside Join in the signed-out header, opening the sign-in step", async () => {
    renderAt("/");
    const header = await screen.findByRole("banner");
    expect(within(header).getByRole("button", { name: "Join" })).toBeTruthy();
    fireEvent.click(within(header).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByTestId("join-signin")).toBeTruthy();
    expect(screen.queryByTestId("join-form")).toBeNull();
  });

  it("gives the Rewards pitch a sign-in path too", async () => {
    renderAt("/rewards");
    const pitch = await screen.findByTestId("rewards-pitch");
    fireEvent.click(within(pitch).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByTestId("join-signin")).toBeTruthy();
  });
});
