// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { createFixtureClients } from "./data/clients";
import { createLiveScanClient } from "./data/claims";
import { createRewardsApi, tokenStore, type RewardsApi } from "./lib/rewardsApi";
import * as settings from "./lib/rewardsMode";
import { REWARDS_PATHS, rewrites } from "./lib/routes";
import { captureScanCodeFromUrl, peekPendingScanCode, setPendingScanCode } from "./lib/scanCode";

const destination = "https://rewards.example.invalid/start?from=events";

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  tokenStore.clear();
  setPendingScanCode(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const baseUrl = "https://api.example.com";
const closed = () =>
  Response.json({ code: "rewards_closed", message: "internal detail" }, { status: 503 });

it.each(["/", "/events"])(
  "silently restores a returning member on %s while closed",
  async (path) => {
    tokenStore.set("existing");
    const fetchImpl = vi.fn(async () => closed());
    const api = createRewardsApi(baseUrl, fetchImpl);
    const restore = vi.spyOn(api, "restore");
    render(
      <MemoryRouter initialEntries={[path]}>
        <App clients={createFixtureClients()} rewardsApi={api} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(restore).toHaveBeenCalled(), { timeout: 3000 });
    await expect(restore.mock.results[0]?.value).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledWith(
      baseUrl + "/api/v1/rewards/token/refresh",
      expect.anything(),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tokenStore.hinted()).toBe(true);
    expect(tokenStore.access).toBe("existing");
  },
);

it("keeps a closed refresh inline when scanning a printed code", async () => {
  const api = createRewardsApi(baseUrl, async () => closed());
  const clients = createFixtureClients();
  const refresh = vi.fn(api.refresh);
  clients.scan = createLiveScanClient({
    baseUrl,
    tokens: tokenStore,
    refresh,
    fetchImpl: async () => closed(),
  });
  setPendingScanCode("7K2M9QXR4HTW3N8DPZ6V1BC5JE0A");
  const account = {
    public_reference: "cg_test",
    status: "active",
    phone_masked: null,
    age_verified: true,
    sms_marketing_opt_in: false,
    points_balance: 0,
  };
  render(
    <MemoryRouter initialEntries={["/scan"]}>
      <App
        clients={clients}
        rewardsApi={api}
        initialSession={{ status: "member", kind: "live", account }}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Keep your code and try again later.")).toBeTruthy();
  expect(refresh).toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

async function requestSignInCode(reply: () => Response) {
  const api = createRewardsApi(baseUrl, async () => reply());
  render(
    <MemoryRouter initialEntries={["/join"]}>
      <App clients={createFixtureClients()} rewardsApi={api} />
    </MemoryRouter>,
  );
  const form = await screen.findByTestId("join-form");
  fireEvent.click(within(form).getByRole("button", { name: "Already a member? Sign in" }));
  const signin = within(await screen.findByTestId("join-signin"));
  fireEvent.click(signin.getByTestId("join-method-email"));
  fireEvent.change(signin.getByLabelText("Email"), { target: { value: "member@example.com" } });
  fireEvent.click(signin.getByRole("button", { name: "Email me a code" }));
}

it("shows a closed message for a sign-in action without exposing server text", async () => {
  await requestSignInCode(closed);
  const dialog = await screen.findByRole("dialog", { name: "Rewards isn't open yet." });
  expect(within(dialog).getByRole("link", { name: "Browse events" }).getAttribute("href")).toBe(
    "/events",
  );
  expect(screen.queryByText("internal detail")).toBeNull();
});

it("keeps an ordinary 503 in the sign-in form", async () => {
  await requestSignInCode(() => Response.json({}, { status: 503 }));
  expect(await screen.findByText("Rewards is busy right now. Try again in a minute.")).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "Rewards isn't open yet." })).toBeNull();
});

function visit(path: string) {
  const clients = createFixtureClients();
  const restore = vi.fn(async () => null);
  const catalog = vi.spyOn(clients.catalog, "getCatalog");
  render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={clients} rewardsApi={{ available: true, restore } as unknown as RewardsApi} />
    </MemoryRouter>,
  );
  expect(restore).not.toHaveBeenCalled();
  expect(catalog).not.toHaveBeenCalled();
}

it("lists every SPA rewrite before Netlify's 404, with no wildcard 200", () => {
  expect(
    rewrites
      .trim()
      .split("\n")
      .map((line) => line.replace(/ \/index.html 200$/, "")),
  ).toEqual([
    "/",
    "/promos/:slug",
    "/events",
    "/events/:slug",
    "/terms",
    "/privacy",
    "/rules",
    "/join",
    "/scan",
    "/s/:code",
    "/rewards",
    "/rewards/preferences",
    "/rewards/shop",
    "/rewards/shop/:category",
    "/rewards/items/:id",
    "/items/:id",
    "/member",
    "/member/preferences",
    "/c/:code",
  ]);
  expect(readFileSync("src/App.tsx", "utf8")).not.toMatch(
    /<Route\b[^>]*\bpath\s*=\s*(?:\{\s*)?["'\x60]\//,
  );
  const config = readFileSync("netlify.toml", "utf8");
  expect(config).toMatch(/from = "\/\*"\s+to = "\/index.html"\s+status = 404/);
  expect(config).not.toContain("status = 200");
});

it("defaults to native and rejects mistyped modes and unsafe destinations at build time", () => {
  expect(settings.rewardsMode()).toBe("native");
  const site = "https://events.example.invalid";
  expect(() =>
    settings.checkRewardsSettings({ VITE_CURRENT_REWARDS_MODE: "disabled" }, site),
  ).toThrow();
  for (const url of ["", "http://example.invalid", site, "/scan", "javascript:void(0)"]) {
    expect(() =>
      settings.checkRewardsSettings(
        { VITE_CURRENT_REWARDS_MODE: "external", VITE_CURRENT_REWARDS_EXTERNAL_URL: url },
        site,
      ),
    ).toThrow();
  }
  vi.stubEnv("VITE_CURRENT_REWARDS_MODE", "off");
  expect(settings.rewardsUrl()).toBe("https://currentguam.com/");
});

it.each([
  ["/join", "join-form"],
  ["/member", "rewards-pitch"],
  ["/member/preferences", "prefs-signed-out"],
  ["/items/bl-trucker", "item-detail"],
  ["/rewards/items/bl-trucker", "item-detail"],
])("opens the native view for %s with Rewards selected", async (path, view) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={createFixtureClients()} />
    </MemoryRouter>,
  );
  await screen.findByTestId(view);
  expect(screen.getByTestId("tab-rewards").getAttribute("aria-current")).toBe("page");
  expect(document.body.dataset.view).toBe("rewards");
});

it("opens the next native reward when just the item id changes", async () => {
  render(
    <MemoryRouter initialEntries={["/items/bl-trucker"]}>
      <Link to="/items/fokai-towel">Next item</Link>
      <App clients={createFixtureClients()} />
    </MemoryRouter>,
  );
  expect((await screen.findByTestId("item-detail")).textContent).toContain("Trucker Hat");
  const background = screen.getByTestId("screen");
  fireEvent.click(screen.getByText("Next item"));
  await waitFor(() =>
    expect(screen.getByTestId("item-detail").textContent).toContain("Mini Towel"),
  );
  expect(screen.getByTestId("screen")).toBe(background);
});

it("keeps the event list mounted and in place when opening a drop event in off mode", async () => {
  vi.stubEnv("VITE_CURRENT_REWARDS_MODE", "off");
  visit("/events/drop-popup");
  const background = screen.getByTestId("screen");
  const sheet = await screen.findByTestId("event-sheet");
  expect(sheet.textContent).toContain("photo ID");
  expect(sheet.textContent).not.toContain("Rewards members");
  expect(screen.getByTestId("screen")).toBe(background);
  expect(background.classList.contains("screen-in")).toBe(false);
  expect(window.scrollTo).not.toHaveBeenCalled();
});

it("keeps the free-entry notice without Rewards copy on a live promotion in off mode", async () => {
  vi.stubEnv("VITE_CURRENT_REWARDS_MODE", "off");
  visit("/promos/spin-night");
  const sheet = await screen.findByTestId("promo-sheet");
  expect(sheet.textContent).toContain("No purchase necessary.");
  expect(sheet.textContent).not.toContain("Rewards are for");
});

describe.each(["off", "external"])("Rewards %s", (mode) => {
  beforeEach(() => {
    vi.spyOn(settings, "redirectToRewards").mockImplementation(() => undefined);
    vi.stubEnv("VITE_CURRENT_REWARDS_MODE", mode);
    vi.stubEnv("VITE_CURRENT_REWARDS_EXTERNAL_URL", destination);
  });

  it("keeps Drop and Events public without restoring a member or opening Join locally", async () => {
    visit("/");
    await screen.findByTestId("drop-hero");
    for (const name of ["Main", "Tabs"]) {
      const nav = within(screen.getByRole("navigation", { name }));
      expect(nav.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(
        mode === "off" ? ["/", "/events"] : ["/", "/events", destination, destination],
      );
    }
    expect(screen.queryByTestId("points-strip")).toBeNull();
    expect(screen.queryByTestId("demo-member-switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /join|sign in|notify me|redeem/i })).toBeNull();
    const links = screen.queryAllByRole("link", { name: /join|sign in/i });
    expect(links).toHaveLength(mode === "off" ? 0 : 3);
    for (const link of links) expect(link.getAttribute("href")).toBe(destination);
    expect(screen.getByTestId("site-footer").textContent).not.toMatch(
      /member view|sign out|preferences/i,
    );
  });

  it.each(REWARDS_PATHS)("handles a direct visit to %s", (path) => {
    visit(path.replace(/:\w+/, "CARD"));
    expect(
      screen.getByText("Current Guam Rewards is still on the main Current Guam site."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Rewards" }).getAttribute("href")).toBe(
      path === "/s/:code" ? destination + "&code=CARD" : destination,
    );
    if (mode === "external") {
      expect(settings.redirectToRewards).toHaveBeenCalledWith(
        path === "/s/:code" ? destination + "&code=CARD" : destination,
      );
    } else expect(settings.redirectToRewards).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["/scan?code=++", "/scan#code=%20", "/s/%20"])("ignores blank codes on %s", (path) => {
    visit(path);
    expect(screen.getByRole("link", { name: "Go to Rewards" }).getAttribute("href")).toBe(
      destination,
    );
    if (mode === "external") expect(settings.redirectToRewards).toHaveBeenCalledWith(destination);
  });

  it("forgets a printed code when leaving the handoff and returning to Scan", async () => {
    setPendingScanCode("CARD");
    render(
      <MemoryRouter initialEntries={["/scan"]}>
        <Link to="/scan">Return to Scan</Link>
        <App clients={createFixtureClients()} />
      </MemoryRouter>,
    );
    const href = () => screen.getByRole("link", { name: "Go to Rewards" }).getAttribute("href");
    expect(href()).toBe(destination + "&code=CARD");
    expect(peekPendingScanCode()).toBeNull();
    fireEvent.click(screen.getByTestId("tab-events"));
    await screen.findByTestId("events-chips");
    fireEvent.click(screen.getByText("Return to Scan"));
    expect(href()).toBe(destination);
    if (mode === "external")
      expect(settings.redirectToRewards).toHaveBeenLastCalledWith(destination);
  });

  it.each(["/scan?code=A%2BB&other=ignore", "/scan#code=A%2BB", "/s/A%2BB"])(
    "forwards only the printed code from %s after URL cleanup",
    (path) => {
      const replaceState = vi.fn();
      captureScanCodeFromUrl(new URL(path, "https://events.example.invalid"), { replaceState });
      expect(replaceState).toHaveBeenCalledWith(null, "", "/scan");
      visit("/scan");
      if (mode === "external")
        expect(settings.redirectToRewards).toHaveBeenCalledWith(destination + "&code=A%2BB");
      else expect(settings.redirectToRewards).not.toHaveBeenCalled();
      expect(screen.getByRole("link", { name: "Go to Rewards" }).getAttribute("href")).toBe(
        destination + "&code=A%2BB",
      );
    },
  );
});
