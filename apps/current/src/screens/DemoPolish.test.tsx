// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import { tokenStore, type RewardsApi } from "../lib/rewardsApi";

afterEach(() => {
  cleanup();
  tokenStore.writeHint(false);
});

const rewardsApi = {
  available: false,
  restore: vi.fn(async () => null),
} as unknown as RewardsApi;

/** Every feed reports live; the catalog can leave out the drop's draw item. */
function liveClients({ dropDrawInCatalog = true } = {}): DataClients {
  const base = createFixtureClients();
  return {
    events: { ...base.events, source: "live", listEvents: base.events.listEvents },
    promotions: {
      source: "live",
      getPromotions: base.promotions.getPromotions,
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
    expect(hero.querySelector(".cd-fine")?.textContent).toContain("100 pts · 10 twelve-packs");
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
  it("shows the card art and the in-app camera instruction, with typing the code as a button", async () => {
    render(
      <MemoryRouter initialEntries={["/scan"]}>
        <App clients={createFixtureClients()} rewardsApi={rewardsApi} />
      </MemoryRouter>,
    );
    const how = await screen.findByTestId("scan-how");
    expect(how.textContent).toContain("Tap “Scan with camera” and point it at the QR on the card.");
    const art = how.querySelector("svg.scan-card");
    expect(art).toBeTruthy();
    expect(art!.textContent).toBe("");
    expect(art!.querySelector("text")).toBeNull();
    expect(art!.getAttribute("aria-hidden")).toBe("true");
    expect(art!.querySelector(".scan-print path")).toBeTruthy();
    expect(art!.querySelector(".scan-print + .scan-foil")).toBeTruthy();
    expect(art!.querySelector("path[stroke]")).toBeTruthy();
    const instructions = screen.getByTestId("scan-stage").textContent ?? "";
    expect(instructions).toContain("Budweiser, Bud Light and Michelob Ultra 12-packs");
    expect(instructions).toContain("Scratch the card in each twelve-pack to earn points.");
    expect(instructions.indexOf("Scratch the card")).toBeLessThan(
      instructions.indexOf("Tap “Scan with camera”"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Type the code instead" }));
    const help = (await screen.findByTestId("code-sheet")).textContent ?? "";
    expect(help).toContain("printed on the code card inside your 12-pack");
    expect(help).not.toMatch(/under the QR|silver|coating/i);
    const stage = screen.getByTestId("scan-stage");
    expect(stage.textContent).not.toContain("Line up the code");
    expect(stage.querySelector(".vf, .vf-box")).toBeNull();
    const typeCode = screen.getAllByRole("button", { name: "Type the code instead" })[0]!;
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

describe("Rewards header while a returning member's session comes back (B-15 review)", () => {
  function restoringApi() {
    let finish: (value: null) => void = () => {};
    const api = {
      available: true,
      restore: vi.fn(() => new Promise<null>((resolve) => (finish = resolve))),
    } as unknown as RewardsApi;
    return { api, finish: (value: null) => finish(value) };
  }

  function renderRewards(api: RewardsApi, path = "/rewards") {
    render(
      <MemoryRouter initialEntries={[path]}>
        <App clients={createFixtureClients()} rewardsApi={api} />
      </MemoryRouter>,
    );
  }

  it("holds the member's space, not the visitor pitch or Sign in, until the restore settles", async () => {
    tokenStore.writeHint(true);
    const { api, finish } = restoringApi();
    renderRewards(api);
    expect(await screen.findByTestId("rewards-restoring")).toBeTruthy();
    expect(screen.queryByTestId("rewards-pitch")).toBeNull();
    const header = document.querySelector<HTMLElement>("header.top")!;
    expect(within(header).getByTestId("header-restoring")).toBeTruthy();
    expect(within(header).queryByRole("button", { name: "Sign in" })).toBeNull();

    // The token turned out to be dead: now the visitor version shows.
    await waitFor(() => expect(api.restore).toHaveBeenCalled());
    await act(async () => finish(null));
    expect(await screen.findByTestId("rewards-pitch")).toBeTruthy();
    expect(screen.queryByTestId("rewards-restoring")).toBeNull();
    expect(within(header).getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("on the Drop page, holds the member's points row and never offers Join meanwhile", async () => {
    tokenStore.writeHint(true);
    const { api, finish } = restoringApi();
    renderRewards(api, "/");
    expect(await screen.findByTestId("points-strip-restoring")).toBeTruthy();
    await waitFor(() => expect(api.restore).toHaveBeenCalled());
    expect(screen.queryByTestId("points-strip")).toBeNull();
    expect(screen.queryByRole("button", { name: /Join Rewards/ })).toBeNull();

    await act(async () => finish(null));
    expect(await screen.findByTestId("points-strip")).toBeTruthy();
    expect(screen.queryByTestId("points-strip-restoring")).toBeNull();
    expect(screen.getAllByRole("button", { name: /Join Rewards/ }).length).toBeGreaterThan(0);
  });

  it("on Preferences, holds the page instead of saying Sign in or join", async () => {
    tokenStore.writeHint(true);
    const { api, finish } = restoringApi();
    renderRewards(api, "/rewards/preferences");
    expect(await screen.findByTestId("prefs-restoring")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in or join" })).toBeNull();

    await waitFor(() => expect(api.restore).toHaveBeenCalled());
    await act(async () => finish(null));
    expect(await screen.findByTestId("prefs-signed-out")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in or join" })).toBeTruthy();
  });

  it("an item opened meanwhile waits for the account instead of offering Join", async () => {
    tokenStore.writeHint(true);
    const { api, finish } = restoringApi();
    renderRewards(api);
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    const waiting = within(detail).getByTestId("item-restoring") as HTMLButtonElement;
    expect(waiting.disabled).toBe(true);
    expect(within(detail).queryByRole("button", { name: /Join Rewards/ })).toBeNull();

    await waitFor(() => expect(api.restore).toHaveBeenCalled());
    await act(async () => finish(null));
    expect(await within(detail).findByRole("button", { name: /Join Rewards/ })).toBeTruthy();
  });

  it("shows a first-time visitor the pitch straight away (no stored session)", async () => {
    const { api } = restoringApi();
    renderRewards(api);
    expect(await screen.findByTestId("rewards-pitch")).toBeTruthy();
    expect(screen.queryByTestId("rewards-restoring")).toBeNull();
  });
});

describe("Prize drawings on Rewards", () => {
  const clients = (drawings: boolean): DataClients => {
    const base = createFixtureClients();
    return {
      ...base,
      promotions: {
        ...base.promotions,
        getPromotions: async () => ({ ...(await base.promotions.getPromotions()), drops: [] }),
      },
      catalog: {
        ...base.catalog,
        getCatalog: async () => {
          const catalog = await base.catalog.getCatalog();
          return drawings ? catalog : { ...catalog, raffleIds: [] };
        },
      },
    } as DataClients;
  };

  it("keeps Shop all outside the two columns for drawings and member activity", async () => {
    render(
      <MemoryRouter initialEntries={["/rewards"]}>
        <App clients={clients(true)} rewardsApi={rewardsApi} />
      </MemoryRouter>,
    );
    const lists = await screen.findByTestId("rewards-lists");
    const section = within(lists).getByRole("region", { name: "Prize drawings" });
    expect(within(section).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(lists.contains(screen.getByRole("region", { name: "Shop all" }))).toBe(false);
    expect(lists.className).toBe("a-two");
  });

  it("leaves the whole section and its desktop column out when there are none", async () => {
    render(
      <MemoryRouter initialEntries={["/rewards"]}>
        <App clients={clients(false)} rewardsApi={rewardsApi} />
      </MemoryRouter>,
    );
    const lists = await screen.findByTestId("rewards-lists");
    expect(within(lists).queryByRole("heading", { name: "Prize drawings" })).toBeNull();
    expect(screen.getByRole("region", { name: "Shop all" })).toBeTruthy();
    expect(lists.className).toBe("");
    expect(lists.children).toHaveLength(1);
  });
});
