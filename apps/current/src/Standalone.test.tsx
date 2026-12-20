// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { createFixtureClients } from "./data/clients";
import type { RewardsApi } from "./lib/rewardsApi";
import * as settings from "./lib/rewardsMode";
import { REWARDS_PATHS, rewrites } from "./lib/routes";
import { captureScanCodeFromUrl, setPendingScanCode } from "./lib/scanCode";

const destination = "https://rewards.example.invalid/start?from=events";

afterEach(() => {
  cleanup();
  setPendingScanCode(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
  ]);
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
    expect(screen.getByText("Rewards is on the current Current Guam site.")).toBeTruthy();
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
