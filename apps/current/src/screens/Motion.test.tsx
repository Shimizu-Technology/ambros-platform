// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type PickupClient } from "../data/clients";
import type { DropPhase } from "../lib/dropState";
import { tokenStore, type RewardsApi } from "../lib/rewardsApi";
import type { Session } from "../state/AppState";

// Slice CG-Motion: each moment plays with motion on, and under reduced motion the screen shows its
// end state at once with nothing moving (no burst, no reveal, settled numbers and copy).

const DEMO: Session = { status: "member", kind: "demo" };

function setReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  tokenStore.clear();
  // jsdom has no matchMedia of its own; put it back the way the other suites expect.
  delete (window as { matchMedia?: unknown }).matchMedia;
});

function api(overrides: Partial<RewardsApi> = {}): RewardsApi {
  const sent = {
    status: "otp_sent" as const,
    message: "",
    preview_mode: true,
    expires_in_seconds: 600,
  };
  return {
    available: true,
    signup: vi.fn(async () => sent),
    requestCode: vi.fn(async () => sent),
    verify: vi.fn(),
    restore: vi.fn(async () => null),
    me: vi.fn(),
    refresh: vi.fn(async () => "ended" as const),
    signOut: vi.fn(async () => undefined),
    notifyInterests: vi.fn(async () => []),
    setNotifyInterest: vi.fn(async () => undefined),
    resendEmailConfirmation: vi.fn(async () => "sent" as const),
    ...overrides,
  } as RewardsApi;
}

function renderApp(
  path: string,
  opts: {
    session?: Session;
    clients?: ReturnType<typeof createFixtureClients>;
    rewardsApi?: RewardsApi;
    drop?: DropPhase;
  } = {},
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App
        initialSession={opts.session}
        clients={opts.clients}
        rewardsApi={opts.rewardsApi ?? api()}
        initialDropOverride={opts.drop ?? null}
      />
    </MemoryRouter>,
  );
}

describe("drop countdown and go-live reveal", () => {
  it("shows two digits a unit and moves nothing on the first render", async () => {
    setReducedMotion(false);
    renderApp("/", { drop: "before" });
    const countdown = await screen.findByTestId("drop-countdown");
    const numbers = countdown.querySelectorAll("b");
    expect(numbers).toHaveLength(4);
    for (const b of numbers) expect(b.textContent).toMatch(/^\d{2}$/);
    expect(countdown.querySelector(".tick")).toBeNull();
  });

  it("plays the reveal when the drop goes from before to live", async () => {
    setReducedMotion(false);
    renderApp("/", { drop: "before" });
    const seg = await screen.findByTestId("demo-drop-state");
    expect(screen.getByTestId("drop-hero").className).not.toContain("go-live");
    fireEvent.click(within(seg).getByRole("button", { name: "Live" }));
    const hero = screen.getByTestId("drop-hero");
    expect(hero.getAttribute("data-phase")).toBe("live");
    expect(hero.className).toContain("go-live");
    expect(within(hero).getByTestId("burst")).toBeTruthy();
  });

  it("opens straight on a live drop at rest, with no reveal", async () => {
    setReducedMotion(false);
    renderApp("/", { drop: "live" });
    const hero = await screen.findByTestId("drop-hero");
    expect(hero.className).not.toContain("go-live");
    expect(within(hero).queryByTestId("burst")).toBeNull();
  });

  it("under reduced motion, going live shows the end state with no burst", async () => {
    setReducedMotion(true);
    renderApp("/", { drop: "before" });
    const seg = await screen.findByTestId("demo-drop-state");
    fireEvent.click(within(seg).getByRole("button", { name: "Live" }));
    const hero = screen.getByTestId("drop-hero");
    expect(screen.getByTestId("drop-left").textContent).toMatch(/^\d+ of \d+ left$/);
    expect(within(hero).queryByTestId("burst")).toBeNull();
    expect(screen.getByRole("button", { name: /^Redeem · \d+ pts$/ })).toBeTruthy();
  });
});

describe("scan celebration", () => {
  it("bursts when the points land, and the copy waits for the count-up", async () => {
    setReducedMotion(false);
    renderApp("/scan", { session: DEMO });
    fireEvent.click(await screen.findByTestId("scan-shutter"));
    const result = await screen.findByTestId("scan-result");
    expect(within(result).getByTestId("burst")).toBeTruthy();
    expect(screen.getByTestId("scan-say").className).not.toMatch(/\bin\b/);
  });

  it.each(["empty", "error"])("formats a large scan award with an %s catalog", async (status) => {
    setReducedMotion(true);
    const clients = createFixtureClients();
    clients.catalog.getCatalog = async () => {
      if (status === "error") throw new Error("Catalog unavailable");
      return { items: [], ladderIds: [], raffleIds: [], categories: [] };
    };
    clients.scan.claim = async () => ({ ok: true, points: 1_200, balance: 1_500, replayed: false });
    renderApp("/scan", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("scan-shutter"));
    const result = await screen.findByTestId("scan-result");
    expect(within(result).getByTestId("scan-plus").textContent).toBe("+1,200");
    expect(within(result).getByText("Plus 1,200 points")).toBeTruthy();
    expect(within(result).getByTestId("scan-say").textContent).toBe(
      status === "empty" ? "Rewards coming soon" : "",
    );
  });

  it("under reduced motion, shows the settled numbers, bar and copy at once with no burst", async () => {
    setReducedMotion(true);
    renderApp("/scan", { session: DEMO });
    fireEvent.click(await screen.findByTestId("scan-shutter"));
    const result = await screen.findByTestId("scan-result");
    expect(within(result).queryByTestId("burst")).toBeNull();
    expect(screen.getByTestId("scan-plus").textContent).toBe("+10");
    expect(screen.getByTestId("scan-balance").textContent).toBe("95");
    expect(screen.getByTestId("scan-say").className).toMatch(/\bin\b/);
    expect(screen.getByTestId("scan-bar").style.transform).toBe("scaleX(0.95)");
  });
});

describe("prize drawing result", () => {
  const ACCOUNT = {
    public_reference: "CGR-SYNTHETIC2",
    status: "active",
    phone_masked: "•••-•••-0000",
    age_verified: true,
    sms_marketing_opt_in: false,
    points_balance: 200,
  };

  function renderWinner({ noWindows = false } = {}) {
    const clients = createFixtureClients();
    clients.pickup = {
      ...clients.pickup,
      ...(noWindows ? { windows: () => [] } : {}),
      source: "live",
      listRedemptions: vi.fn(async () => ({
        redemptions: [],
        balance: 200,
        wins: [
          {
            id: 5,
            itemTitle: "Synthetic Cooler",
            status: "choose_pickup" as const,
            claimBy: new Date(Date.now() + 10 * 86400_000).toISOString(),
            pickupCode: null,
          },
        ],
      })),
      bookPrize: vi.fn(async () => ({ confirmationCode: "CG-WIN234", balance: 200 })),
    } as PickupClient;
    const winner = { ...ACCOUNT, won_at: new Date(Date.now() - 3600_000).toISOString() };
    renderApp("/rewards", {
      clients,
      rewardsApi: api({ restore: vi.fn(async () => winner), me: vi.fn(async () => winner) }),
    });
  }

  async function openWin() {
    const card = await screen.findByTestId("win-5");
    fireEvent.click(within(card).getByRole("button", { name: "Choose a pickup" }));
    return screen.findByTestId("prize-store");
  }

  it("shows the result and pickup stores without a winner animation", async () => {
    window.localStorage.clear();
    setReducedMotion(false);
    renderWinner();
    const store = await openWin();
    const reveal = within(store).getByTestId("prize-result");
    expect(reveal.textContent).toContain("You won");
    expect(reveal.textContent).toContain("Synthetic Cooler");
    expect(within(reveal).queryByTestId("burst")).toBeNull();
    const stores = within(store).getByRole("group", { name: "Pickup store" });
    fireEvent.click(within(stores).getAllByRole("button")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByTestId("prize-day");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const again = await screen.findByTestId("prize-store");
    expect(within(again).getByTestId("prize-result").textContent).toContain("You won");
    expect(within(again).queryByTestId("burst")).toBeNull();
  });

  it("says no pickup times are set, and can't continue, when admin has set none", async () => {
    window.localStorage.clear();
    setReducedMotion(true);
    renderWinner({ noWindows: true });
    const store = await openWin();
    const stores = within(store).getByRole("group", { name: "Pickup store" });
    expect(within(store).getByTestId("prize-no-windows").textContent).toContain(
      "No pickup times are set right now.",
    );
    const options = within(stores).getAllByRole("button");
    expect(options.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(
      (within(store).getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("under reduced motion, shows the You won heading and stores with no burst", async () => {
    window.localStorage.clear();
    setReducedMotion(true);
    renderWinner();
    const store = await openWin();
    const reveal = within(store).getByTestId("prize-result");
    expect(reveal.textContent).toContain("You won");
    expect(within(reveal).queryByTestId("burst")).toBeNull();
    expect(within(store).getByRole("group", { name: "Pickup store" })).toBeTruthy();
  });
});

describe("screen change fade", () => {
  it("doesn't fade the first screen, and fades the next one", async () => {
    setReducedMotion(false);
    renderApp("/");
    const first = await screen.findByTestId("drop-hero");
    expect(first.closest(".screen-in")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId("tab-events"));
    });
    const events = await screen.findByRole("heading", { level: 1 });
    expect(events.closest(".screen-in")).toBeTruthy();
  });

  it("keeps the Shop screen, with no fade, when only the category changes", async () => {
    setReducedMotion(false);
    renderApp("/rewards/shop/hats");
    const shop = await screen.findByTestId("screen");
    expect(shop.className).not.toContain("screen-in");
    const chips = shop.querySelectorAll<HTMLAnchorElement>('a[href^="/rewards/shop/"]');
    const other = [...chips].find((a) => !a.getAttribute("href")!.endsWith("/hats"))!;
    await act(async () => {
      fireEvent.click(other);
    });
    expect(screen.getByTestId("screen")).toBe(shop);
    expect(shop.className).not.toContain("screen-in");
  });
});
