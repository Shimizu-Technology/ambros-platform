// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import type { Promotion } from "../data/types";
import type { RewardsApi } from "../lib/rewardsApi";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "share");
});

const DAY = 86_400_000;

function livePromo(): Promotion {
  const now = Date.now();
  return {
    id: "promo-41",
    kind: "promotion",
    slug: "synthetic-flyaway",
    kicker: "Synthetic Lager × Synthetic Light",
    title: "Synthetic Flyaway",
    line: "Scan to enter the live drawing.",
    startsAt: new Date(now - DAY).toISOString(),
    endsAt: new Date(now + 30 * DAY).toISOString(),
    brands: ["Synthetic Lager", "Synthetic Light"],
    rules: "**NO PURCHASE NECESSARY TO ENTER OR WIN.** Synthetic rules.\n\nSecond paragraph.",
    freeEntry: "Free entry by mail with a SASE.",
    raffleNotice: null,
    og: {
      title: "Synthetic Flyaway · Current Guam",
      description: "21+ · Enjoy responsibly.",
      imageUrl: null,
      imageAlt: "Current Guam. 21+ · Enjoy responsibly.",
      defaultCard: true,
    },
  };
}

function clients(): DataClients {
  const base = createFixtureClients();
  return {
    ...base,
    promotions: {
      source: "live",
      getPromotions: async () => ({
        ...(await base.promotions.getPromotions()),
        promotions: [livePromo()],
      }),
      requestDropNotify: base.promotions.requestDropNotify,
    },
  };
}

const rewardsApi = {
  available: false,
  restore: vi.fn(async () => null),
} as unknown as RewardsApi;

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={clients()} rewardsApi={rewardsApi} />
    </MemoryRouter>,
  );
}

describe("Promotions on the Drop tab (p2.03)", () => {
  it("opens a multi-brand promo with its rules, free entry, 21+ note and the share advisory", async () => {
    renderAt("/");
    const row = await screen.findByTestId("promo-row");
    expect(row.textContent).toContain("Synthetic Lager × Synthetic Light");
    fireEvent.click(row);

    const sheet = await screen.findByTestId("promo-sheet");
    expect(within(sheet).getByTestId("promo-brands").textContent).toBe(
      "Synthetic Lager · Synthetic Light",
    );
    expect(within(sheet).getByTestId("promo-rules").querySelectorAll("p")).toHaveLength(2);
    expect(within(sheet).getByText("NO PURCHASE NECESSARY TO ENTER OR WIN.").tagName).toBe(
      "STRONG",
    );
    expect(within(sheet).getByTestId("promo-free-entry").textContent).toContain("SASE");
    expect(sheet.textContent).toContain("Rewards are for Guam residents 21 and older.");
    expect(within(sheet).getByTestId("share-advisory").textContent).toBe(
      "Please don't share with anyone under 21.",
    );
    // The share button is described by the advisory, so screen readers hear it too.
    expect(within(sheet).getByTestId("promo-share").getAttribute("aria-describedby")).toBe(
      "promo-share-advisory",
    );
  });

  it("shares the promo link with the advisory and shows the default 21+ card while open", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    document.head.innerHTML = '<meta property="og:image" content="/og-default.png">';

    renderAt("/");
    fireEvent.click(await screen.findByTestId("promo-row"));
    fireEvent.click(await screen.findByTestId("promo-share"));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const data = share.mock.calls[0]![0];
    expect(data.text).toContain("Please don't share with anyone under 21");
    expect(data.url).toBe(`${window.location.origin}/promos/synthetic-flyaway`);
    expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe(
      `${window.location.origin}/og-default.png`,
    );
  });

  it("opens the promo from its shared link, and sends an unknown one to the Drop tab", async () => {
    renderAt("/promos/synthetic-flyaway");
    expect((await screen.findByTestId("promo-sheet")).textContent).toContain("Synthetic Flyaway");
    cleanup();

    renderAt("/promos/not-running");
    expect(await screen.findByTestId("drop-hero")).toBeTruthy();
    expect(screen.queryByTestId("promo-sheet")).toBeNull();
  });
});
