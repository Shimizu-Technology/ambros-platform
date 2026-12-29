// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import type { PromotionLookup } from "../data/promotions";
import type { ClaimResult, Promotion } from "../data/types";
import { setPendingScanCode } from "../lib/scanCode";
import { AppStateProvider, useAppState, type Session } from "../state/AppState";
import {
  RewardsApiError,
  tokenStore,
  type ConsumerSummary,
  type RewardsApi,
} from "../lib/rewardsApi";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // A sign-in in one test mustn't leave the next one looking like a returning member's device.
  tokenStore.clear();
  tokenStore.writeHint(false);
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "clipboard");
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

function clients(
  promotions: Promotion[] = [livePromo()],
  getPromotions?: DataClients["promotions"]["getPromotions"],
): DataClients {
  const base = createFixtureClients();
  return {
    ...base,
    promotions: {
      source: "live",
      getPromotions:
        getPromotions ?? (async () => ({ ...(await base.promotions.getPromotions()), promotions })),
    },
  };
}

const rewardsApi = {
  available: false,
  restore: vi.fn(async () => null),
} as unknown as RewardsApi;

function renderAt(path: string, appClients: DataClients = clients(), initialSession?: Session) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App clients={appClients} rewardsApi={rewardsApi} initialSession={initialSession} />
    </MemoryRouter>,
  );
}

const ogImage = () =>
  document.head.querySelector('meta[property="og:image"]')?.getAttribute("content");

describe("Promotions on the Drop tab (p2.03)", () => {
  const betweenDrops = () =>
    clients([], async () => ({ promotions: [], drops: [], pastDrops: [] }));

  it("leads with a photo outside the ladder, one header Join and a free path to Rewards", async () => {
    renderAt("/", betweenDrops());
    const hero = await screen.findByTestId("drop-hero");
    expect(
      within(hero).getByRole("heading", { name: "Scan your 12-pack. Get the gear." }),
    ).toBeTruthy();
    expect(
      within(hero)
        .getByRole("img", { name: /Fōkai beach umbrella/ })
        .getAttribute("src"),
    ).toMatch(/merch\/fokai-umbrella.jpg$/);
    expect(hero.textContent).toContain("100 pts · 10 × 12-packs");
    expect(hero.textContent).toContain("Guam residents · 21+");
    expect(hero.textContent).toContain("Budweiser, Bud Light and Michelob Ultra 12-packs.");
    expect(hero.textContent).toContain("Scratch the card in each 12-pack to earn points.");
    expect(hero.textContent).toContain("10 pts per pack.");
    expect(screen.getByText(/A drop is limited merch/)).toBeTruthy();
    expect(screen.getByText("Check here for the next drop.")).toBeTruthy();
    expect(screen.queryByText(/on its way/)).toBeNull();
    const next = screen.getByTestId("next-drop");
    expect(next.textContent).toBe("Next dropDate to come.");
    expect(next).toBe(screen.getByTestId("ladder").lastElementChild);
    expect(within(next).queryByRole("button")).toBeNull();
    expect(screen.getByRole("heading", { name: "This weekend" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Join/ })).toHaveLength(1);
    const homeSteps = screen.getByTestId("ladder").textContent;
    expect(homeSteps).toContain("40 pts · 4 × 12-packs");
    fireEvent.click(within(hero).getByRole("link", { name: "Browse Rewards" }));
    await screen.findByTestId("shop-categories");
    const ladder = await screen.findByTestId("ladder");
    const guide = screen.getByTestId("points-guide");
    expect(guide.textContent).toContain("Budweiser, Bud Light and Michelob Ultra 12-packs");
    const steps = within(guide).getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(steps[1]?.textContent).toContain("Scratch the card and scan the code.");
    expect(within(guide).getByRole("link").getAttribute("href")).toBe("/scan");
    expect(ladder.tagName).toBe("OL");
    expect(ladder.textContent).toBe(homeSteps);
    expect(
      within(ladder)
        .getAllByRole("button")
        .map((row) => row.querySelector(".rc-n")?.textContent),
    ).toEqual([
      "20 pts · 2 × 12-packs",
      "40 pts · 4 × 12-packs",
      "80 pts · 8 × 12-packs",
      "120 pts · 12 × 12-packs",
      "160 pts · 16 × 12-packs",
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses the first scheduled promotion on the empty rung without promising a merch drop", async () => {
    const soon = { ...livePromo(), startsAt: new Date(Date.now() + DAY).toISOString() };
    const later = {
      ...soon,
      id: "later",
      title: "Later",
      startsAt: new Date(Date.now() + 2 * DAY).toISOString(),
    };
    renderAt(
      "/",
      clients([], async () => ({ promotions: [later, soon], drops: [], pastDrops: [] })),
    );
    const next = await screen.findByTestId("next-drop");
    expect(next.querySelector("strong")?.textContent).toBe("Next promotion");
    expect(next.textContent).toContain(soon.title);
    expect(next.querySelector("time")?.dateTime).toBe(soon.startsAt);
    expect(screen.queryByText(/on its way/)).toBeNull();
  });

  it("leaves the Rewards rate line empty until the catalog provides the rate", async () => {
    const source = betweenDrops();
    const catalog = await source.catalog.getCatalog();
    source.catalog.getCatalog = async () => ({ ...catalog, pointsPerPack: 25 });
    renderAt("/rewards", source);
    const guide = screen.getByTestId("points-guide");
    const rate = guide.querySelector(".price-points");
    expect(rate?.textContent).toBe("");
    await screen.findByTestId("ladder");
    expect(guide.querySelector(".price-points")).toBe(rate);
    expect(rate?.textContent).toBe("1 × 12-pack = 25 pts.");
  });

  it("removes the reserved line when the catalog has no pack rate", async () => {
    const source = betweenDrops();
    const catalog = await source.catalog.getCatalog();
    delete catalog.pointsPerPack;
    source.catalog.getCatalog = async () => catalog;
    renderAt("/rewards", source);
    await screen.findByTestId("ladder");
    expect(screen.getByTestId("points-guide").querySelector(".price-points")).toBeNull();
  });

  it("keeps points and the scratch instructions when no pack rate is published", async () => {
    const source = betweenDrops();
    const catalog = await source.catalog.getCatalog();
    delete catalog.pointsPerPack;
    source.catalog.getCatalog = async () => catalog;
    renderAt("/", source);
    const hero = await screen.findByTestId("drop-hero");
    expect(hero.textContent).toContain("Scratch the card in each 12-pack to earn points.");
    expect(hero.textContent).toContain("100 pts");
    expect(hero.textContent).not.toMatch(/per pack|pts · \d+ × 12-packs|undefined/);
    expect(screen.getByTestId("ladder").querySelector(".price-packs")).toBeNull();
  });

  it("explains the contact options and opens Join from the banner", async () => {
    renderAt("/", betweenDrops());
    const hero = await screen.findByTestId("drop-hero");
    const join = within(hero).getByRole("button", { name: "Free to join" });
    expect(document.getElementById(join.getAttribute("aria-describedby")!)?.textContent).toContain(
      "birth date and a mobile number or email",
    );
    fireEvent.click(join);
    expect(await screen.findByRole("dialog", { name: "Join Rewards" })).toBeTruthy();
  });

  it.each(["loading", "failed"])("keeps the phone ladder below a %s events feed", async (state) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 767px)" }));
    const source = betweenDrops();
    source.events = {
      source: "live",
      listEvents: () =>
        state === "loading" ? new Promise<never>(() => {}) : Promise.reject(new Error("down")),
    };
    renderAt("/", source);
    const ladder = await screen.findByTestId("ladder");
    const weekend = screen.getByRole("region", { name: "This weekend" });
    if (state === "loading") expect(within(weekend).getByTestId("weekend-loading")).toBeTruthy();
    else expect(await within(weekend).findByText(/didn’t load/)).toBeTruthy();
    expect(weekend.compareDocumentPosition(ladder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("makes no schedule promise when the weekend preview is empty", async () => {
    const source = betweenDrops();
    source.events = { source: "live", listEvents: async () => [] };
    renderAt("/", source);
    const weekend = await screen.findByRole("region", { name: "This weekend" });
    expect(await within(weekend).findByText("Nothing on the list yet.")).toBeTruthy();
  });

  it("opens the full events list from the weekend preview", async () => {
    renderAt("/", betweenDrops());
    const preview = await screen.findByRole("region", { name: "This weekend" });
    const link = within(preview).getByRole("link", { name: "All events" });
    expect(link.getAttribute("href")).toBe("/events");
    fireEvent.click(link);
    expect((await screen.findAllByTestId(/^event-row-/)).length).toBeGreaterThan(0);
  });

  it("follows a changed first prize and rounds its pack count up", async () => {
    const source = betweenDrops();
    const catalog = await source.catalog.getCatalog();
    const hat = catalog.items.find((item) => item.id === "bl-trucker")!;
    catalog.items.find((item) => item.id === "fokai-umbrella")!.soldOut = true;
    hat.points = 31;
    source.catalog.getCatalog = async () => catalog;
    renderAt("/", source);
    const hero = await screen.findByTestId("drop-hero");
    expect(hero.textContent).toContain(hat.name);
    expect(hero.textContent).toContain("31 pts · 4 × 12-packs");
    expect(within(hero).getByRole("img").getAttribute("alt")).toBe(hat.image.alt);
  });

  it.each([false, true])(
    "prefers available merch and falls back to the cheapest when all sold out (%s)",
    async (allSoldOut) => {
      const source = betweenDrops();
      const catalog = await source.catalog.getCatalog();
      for (const item of catalog.items)
        item.soldOut = allSoldOut || ["fokai-towel", "fokai-umbrella"].includes(item.id);
      source.catalog.getCatalog = async () => catalog;
      renderAt("/", source);
      const hero = await screen.findByTestId("drop-hero");
      expect(hero.textContent).toContain(allSoldOut ? "Fōkai Mini Towel" : "Trucker Hat");
      expect(Boolean(within(hero).queryByText("Out of stock"))).toBe(allSoldOut);
    },
  );

  it("shows a neutral placeholder for a reward without a cleared photo", async () => {
    const source = betweenDrops();
    const catalog = await source.catalog.getCatalog();
    const towel = catalog.items.find((item) => item.id === "fokai-towel")!;
    catalog.items = [towel];
    towel.image = { path: "", alt: towel.name };
    source.catalog.getCatalog = async () => catalog;
    renderAt("/", source);
    const hero = await screen.findByTestId("drop-hero");
    expect(within(hero).getByTestId("item-photo-placeholder")).toBeTruthy();
    expect(hero.querySelector("img")).toBeNull();
    expect(hero.textContent).toContain(towel.name);
    expect(hero.textContent).toContain("40 pts · 4 × 12-packs");
  });

  it("keeps browsing available without inventing a price for an empty demo ladder", async () => {
    const source = betweenDrops();
    const catalog = await source.catalog.getCatalog();
    source.catalog.getCatalog = async () => ({ ...catalog, items: [], ladderIds: [] });
    renderAt("/", source);
    const hero = await screen.findByTestId("drop-hero");
    const photo = within(hero).getByRole("img");
    expect(photo.getAttribute("src")).toContain("fokai-umbrella-wide.jpg");
    expect(photo.getAttribute("width")).toBe("800");
    expect(photo.getAttribute("height")).toBe("533");
    expect(hero.querySelector(".merch-caption")).toBeNull();
    expect(screen.queryByTestId("ladder")).toBeNull();
    expect(within(hero).getByRole("link", { name: "Browse Rewards" })).toBeTruthy();
  });

  it("keeps member points and Scan between drops", async () => {
    renderAt("/", betweenDrops(), { status: "member", kind: "demo" });
    const strip = await screen.findByTestId("points-strip");
    expect(within(strip).getByRole("link", { name: "Scan" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Join/ })).toBeNull();
    expect(screen.queryByText("Free to join")).toBeNull();
  });

  describe.each([
    { state: "text only", layout: "b-text", promotions: [livePromo()] },
    {
      state: "photo",
      layout: "b-top",
      promotions: [{ ...livePromo(), photo: { path: "beach.webp", alt: "Beach" } }],
    },
  ])("$state hero", ({ layout, promotions }) => {
    const heroClients = () =>
      clients(promotions, async () => ({ drops: [], pastDrops: [], promotions }));

    it("uses the matching layout and offers one in-page Join Rewards action", async () => {
      renderAt("/", heroClients());
      const hero = await screen.findByTestId("drop-hero");
      expect(hero.classList.contains(layout)).toBe(true);
      expect(within(hero).getByTestId("drop-over").textContent).toBe(
        "Check here for the next drop.",
      );
      expect(hero.querySelector("img") !== null).toBe(Boolean(promotions[0]?.photo));
      const title = promotions[0]!.title;
      expect(within(hero).getByRole("region", { name: title })).toBeTruthy();
      expect(screen.getAllByRole("button", { name: "Join Rewards" })).toHaveLength(1);
    });

    it("offers members Scan without either Join button", async () => {
      renderAt("/", heroClients(), { status: "member", kind: "demo" });
      await screen.findByTestId("drop-hero");
      const strip = await screen.findByTestId("points-strip");
      expect(within(strip).getByRole("link", { name: "Scan" })).toBeTruthy();
      expect(screen.queryAllByRole("button", { name: /^Join( Rewards)?$/ })).toHaveLength(0);
    });
  });

  it("opens a multi-brand promo with its rules, free entry, 21+ note and the share advisory", async () => {
    renderAt("/");
    const row = await screen.findByTestId("promo-row");
    expect(row.textContent).toContain("Synthetic Lager × Synthetic Light");
    fireEvent.click(row);

    const sheet = await screen.findByTestId("promo-sheet");
    expect(within(sheet).getByTestId("promo-brands").textContent).toBe(
      "Synthetic Lager · Synthetic Light",
    );
    // The rules renderer loads on first use (components/RichText.tsx).
    const rules = await within(sheet).findByTestId("promo-rules");
    expect(rules.querySelectorAll("p")).toHaveLength(2);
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

describe("promotion review fixes", () => {
  it("renders the admin's formatted rules: headings, lists and safe links only", async () => {
    const appClients = clients([
      {
        ...livePromo(),
        rules:
          "# How to enter\n\n**No purchase necessary.**\n\n- Scan a code\n- Or mail a card\n\n[Full rules](https://example.com/rules) and [bad](javascript:alert(1)) <img src=x onerror=alert(1)>",
      },
    ]);
    renderAt("/", appClients);
    fireEvent.click(await screen.findByTestId("promo-row"));
    const rules = within(await screen.findByTestId("promo-sheet")).getByTestId("promo-rules");
    // The sheet's "Official rules" is an h3, so a stored heading renders as h4 under it.
    expect(within(rules).getByRole("heading", { level: 4, name: "How to enter" })).toBeTruthy();
    expect(rules.querySelectorAll("li")).toHaveLength(2);
    expect(within(rules).getByRole("link", { name: "Full rules" }).getAttribute("target")).toBe(
      "_blank",
    );
    expect(within(rules).queryByRole("link", { name: "bad" })).toBeNull();
    expect(rules.querySelector("img")).toBeNull();
    expect(rules.textContent).not.toMatch(/#|\*\*/);
  });

  it("shows the promo's own link to copy when share and copy both fail, starting from the Drop tab", async () => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async () => {
        throw new Error("not allowed");
      },
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    });
    renderAt("/");
    fireEvent.click(await screen.findByTestId("promo-row"));
    fireEvent.click(await screen.findByTestId("promo-share"));
    const url = (await screen.findByTestId("share-url")) as HTMLInputElement;
    expect(url.value).toBe(`${window.location.origin}/promos/synthetic-flyaway`);
    expect(url.readOnly).toBe(true);
    expect(screen.getByTestId("share-note").textContent).toContain("Copy this link");
  });

  it("puts the page's social tags back when the sheet closes, while its content stays mounted", async () => {
    document.head.innerHTML = '<meta property="og:image" content="/og-site.png">';
    renderAt("/");
    fireEvent.click(await screen.findByTestId("promo-row"));
    await screen.findByTestId("promo-sheet");
    await waitFor(() => expect(ogImage()).toBe(`${window.location.origin}/og-default.png`));

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(ogImage()).toBe("/og-site.png"));
    expect(screen.getByTestId("promo-sheet")).toBeTruthy();
    expect(document.head.querySelector('meta[property="og:url"]')).toBeNull();
  });

  it("a shared link to a promo that has ended or hasn't started says so on the Drop tab (slice W4)", async () => {
    const now = Date.now();
    const ended = {
      ...livePromo(),
      id: "p-ended",
      slug: "synthetic-ended",
      startsAt: new Date(now - 10 * DAY).toISOString(),
      endsAt: new Date(now - DAY).toISOString(),
    };
    const later = {
      ...livePromo(),
      id: "p-later",
      slug: "synthetic-later",
      startsAt: new Date(now + DAY).toISOString(),
      endsAt: new Date(now + 9 * DAY).toISOString(),
    };
    for (const [slug, state, words] of [
      ["synthetic-ended", "ended", "This promotion ended on"],
      ["synthetic-later", "scheduled", "This promotion starts on"],
    ] as const) {
      renderAt(`/promos/${slug}`, clients([ended, later]));
      expect(await screen.findByTestId("drop-hero")).toBeTruthy();
      const notice = await screen.findByTestId("promo-not-running");
      expect(notice.getAttribute("data-state")).toBe(state);
      expect(notice.textContent).toContain(words);
      expect(screen.queryByTestId("promo-sheet")).toBeNull();
      cleanup();
    }
  });

  it("drops a promo lookup that answers after the member left the link (slice W4)", async () => {
    const appClients = clients([]);
    let answer: (value: PromotionLookup) => void = () => {};
    const lookupPromotion = vi.fn(
      () =>
        new Promise<PromotionLookup>((resolve) => {
          answer = resolve;
        }),
    );
    appClients.promotions = { ...appClients.promotions, lookupPromotion };
    renderAt("/promos/synthetic-slow", appClients);
    await waitFor(() => expect(lookupPromotion).toHaveBeenCalled());
    fireEvent.click(screen.getAllByRole("link", { name: "Events" })[0]!);
    answer({ status: "ended", title: "Synthetic Slow Promo", endsAt: "2026-11-30T14:00:00Z" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("promo-not-running")).toBeNull();
  });

  it("asks the API about a shared link while the feed is asked again, not after", async () => {
    const lookupPromotion = vi.fn(async () => ({ status: "missing" as const }));
    const waitingClients = clients([], () => new Promise(() => {}));
    waitingClients.promotions = { ...waitingClients.promotions, lookupPromotion };
    renderAt("/promos/synthetic-summer", waitingClients);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The first read is still out: as on main, the link waits for it.
    expect(lookupPromotion).not.toHaveBeenCalled();
    cleanup();

    const askingAgain = clients([], (again) => {
      again?.();
      return new Promise(() => {});
    });
    askingAgain.promotions = { ...askingAgain.promotions, lookupPromotion };
    renderAt("/promos/synthetic-summer", askingAgain);
    await waitFor(() => expect(lookupPromotion).toHaveBeenCalledWith("synthetic-summer"));
  });

  it("asks the API about a link the feed doesn't list, and says when it ended", async () => {
    const appClients = clients([]);
    const lookupPromotion = vi.fn(async () => ({
      status: "ended" as const,
      title: "Synthetic Summer Flyaway",
      endsAt: "2026-11-30T14:00:00Z",
    }));
    appClients.promotions = { ...appClients.promotions, lookupPromotion };
    renderAt("/promos/synthetic-summer", appClients);
    const notice = await screen.findByTestId("promo-not-running");
    expect(lookupPromotion).toHaveBeenCalledWith("synthetic-summer");
    expect(notice.textContent).toContain("Synthetic Summer Flyaway");
    expect(notice.textContent).toContain("This promotion ended on Tue, Dec 1.");
    // Not indexed while it says it ended; the tag goes when the sheet closes.
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
      "noindex",
    );
    fireEvent.click(screen.getByRole("button", { name: "See what’s on now" }));
    await waitFor(() => expect(document.head.querySelector('meta[name="robots"]')).toBeNull());
  });

  for (const [label, getPromotions] of [
    ["stalls", () => new Promise<never>(() => {})],
    ["fails", () => Promise.reject(new Error("promotions down"))],
  ] as const) {
    it(`Drop, Rewards and Events still load when the promotions request ${label}`, async () => {
      renderAt("/", clients([], getPromotions));
      expect(await screen.findByTestId("points-strip")).toBeTruthy();
      cleanup();

      renderAt("/rewards", clients([], getPromotions));
      expect(await screen.findByTestId("rewards-pitch")).toBeTruthy();
      cleanup();

      renderAt("/events", clients([], getPromotions));
      expect((await screen.findAllByTestId(/^event-row-/)).length).toBeGreaterThan(0);
    });
  }
});

describe("Notify me on a promotion that hasn't started (slice N3)", () => {
  const MEMBER: ConsumerSummary = {
    public_reference: "CGR-SYNTHETIC7",
    status: "active",
    phone_masked: "•••-•••-0142",
    age_verified: true,
    sms_marketing_opt_in: false,
    points_balance: 40,
  };

  function upcoming(): Promotion {
    const now = Date.now();
    return {
      ...livePromo(),
      id: "promo-42",
      slug: "synthetic-upcoming",
      title: "Synthetic Upcoming",
      startsAt: new Date(now + DAY).toISOString(),
      endsAt: new Date(now + 9 * DAY).toISOString(),
    };
  }

  function memberApi(overrides: Partial<RewardsApi> = {}): RewardsApi {
    return {
      available: true,
      restore: vi.fn(async () => null),
      me: vi.fn(async () => MEMBER),
      refresh: vi.fn(async () => "renewed" as const),
      signOut: vi.fn(async () => undefined),
      notifyInterests: vi.fn(async () => []),
      setNotifyInterest: vi.fn(async () => undefined),
      ...overrides,
    } as unknown as RewardsApi;
  }

  function renderMember(api: RewardsApi) {
    return render(
      <MemoryRouter initialEntries={["/promos/synthetic-upcoming"]}>
        <App
          clients={clients([upcoming()])}
          rewardsApi={api}
          initialSession={{ status: "member", kind: "live", account: MEMBER }}
        />
      </MemoryRouter>,
    );
  }

  it("saves it on the server, shows it saved, and takes it back", async () => {
    const api = memberApi();
    renderMember(api);
    const button = await screen.findByTestId("promo-notify");
    expect(button.textContent).toContain("Notify me when it starts");

    fireEvent.click(button);
    await waitFor(() =>
      expect(api.setNotifyInterest).toHaveBeenCalledWith({ type: "promotion", id: 42 }, true),
    );
    await waitFor(() =>
      expect(screen.getByTestId("promo-notify").textContent).toContain(
        "We’ll tell you when it starts",
      ),
    );

    fireEvent.click(screen.getByTestId("promo-notify"));
    await waitFor(() =>
      expect(api.setNotifyInterest).toHaveBeenLastCalledWith({ type: "promotion", id: 42 }, false),
    );
    await waitFor(() =>
      expect(screen.getByTestId("promo-notify").textContent).toContain("Notify me when it starts"),
    );
  });

  it("keeps a tap made while the saved list was still loading", async () => {
    let finishList: (targets: { type: "promotion"; id: number }[]) => void = () => {};
    const api = memberApi({
      notifyInterests: vi.fn(
        () => new Promise<{ type: "promotion"; id: number }[]>((resolve) => (finishList = resolve)),
      ),
    });
    renderMember(api);
    fireEvent.click(await screen.findByTestId("promo-notify"));
    await waitFor(() =>
      expect(screen.getByTestId("promo-notify").getAttribute("aria-pressed")).toBe("true"),
    );
    // The list left before the save landed, so it doesn't have it yet.
    finishList([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId("promo-notify").getAttribute("aria-pressed")).toBe("true");
  });

  it("ignores a late failure from a session that has since ended", async () => {
    let fail: (error: unknown) => void = () => {};
    const api = memberApi({
      setNotifyInterest: vi.fn(() => new Promise<void>((_resolve, reject) => (fail = reject))),
    });
    renderMember(api);
    fireEvent.click(await screen.findByTestId("promo-notify"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(api.signOut).toHaveBeenCalled());
    // Someone signs in on this tab before the old request answers.
    tokenStore.set("acc-next");
    fail(new RewardsApiError("invalid_consumer_token", 401));
    await new Promise((r) => setTimeout(r, 0));
    expect(tokenStore.access).toBe("acc-next");
    expect(screen.queryByTestId("promo-notify-error")).toBeNull();
  });

  it("never sends a queued change once the member who tapped it has signed out", async () => {
    let finishOn: () => void = () => {};
    const calls: boolean[] = [];
    const api = memberApi({
      setNotifyInterest: vi.fn((_target, on: boolean) => {
        calls.push(on);
        return on ? new Promise<void>((resolve) => (finishOn = resolve)) : Promise.resolve();
      }),
    });
    renderMember(api);
    fireEvent.click(await screen.findByTestId("promo-notify"));
    fireEvent.click(screen.getByTestId("promo-notify")); // the off waits for the on
    await waitFor(() => expect(calls).toEqual([true]));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull());
    // Someone else signs in on this tab before the first request answers: the queued off would go
    // out as them.
    tokenStore.set("acc-next");
    finishOn();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([true]);
    expect(tokenStore.access).toBe("acc-next");
  });

  it("sends on and off in the order tapped, and shows the last tap", async () => {
    let finishOn: () => void = () => {};
    const calls: boolean[] = [];
    const api = memberApi({
      setNotifyInterest: vi.fn((_target, on: boolean) => {
        calls.push(on);
        return on ? new Promise<void>((resolve) => (finishOn = resolve)) : Promise.resolve();
      }),
    });
    renderMember(api);
    fireEvent.click(await screen.findByTestId("promo-notify"));
    fireEvent.click(screen.getByTestId("promo-notify"));
    // The off waits for the on, so the server can't end up holding it.
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([true]);
    finishOn();
    await waitFor(() => expect(calls).toEqual([true, false]));
    expect(screen.getByTestId("promo-notify").getAttribute("aria-pressed")).toBe("false");
  });

  it("waits, without opening Join, while a returning member's session comes back", async () => {
    tokenStore.writeHint(true);
    let finish: (v: null) => void = () => {};
    const api = memberApi({ restore: vi.fn(() => new Promise<null>((r) => (finish = r))) });
    render(
      <MemoryRouter initialEntries={["/promos/synthetic-upcoming"]}>
        <App clients={clients([upcoming()])} rewardsApi={api} />
      </MemoryRouter>,
    );
    const button = (await screen.findByTestId("promo-notify")) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(screen.queryByTestId("join-form")).toBeNull();
    await waitFor(() => expect(api.restore).toHaveBeenCalled());
    await act(async () => finish(null));
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("joins from Notify me, says so only once saved, and offers another try", async () => {
    let fail = true;
    const api = memberApi({
      restore: vi.fn(async () => null),
      requestCode: vi.fn(async () => ({
        status: "otp_sent" as const,
        message: "",
        preview_mode: true,
        expires_in_seconds: 600,
      })),
      verify: vi.fn(async () => MEMBER),
      setNotifyInterest: vi.fn(async () => {
        if (fail) throw new RewardsApiError("network", 0);
      }),
    });
    render(
      <MemoryRouter initialEntries={["/promos/synthetic-upcoming"]}>
        <App clients={clients([upcoming()])} rewardsApi={api} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId("promo-notify"));
    fireEvent.click(await screen.findByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.change(within(signin).getByLabelText("Mobile number"), {
      target: { value: "6710000000" },
    });
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    const note = await screen.findByTestId("join-done-note");
    await waitFor(() => expect(note.textContent).toContain("couldn’t save your Notify me"));
    expect(api.verify).toHaveBeenCalledTimes(1);

    fail = false;
    fireEvent.click(screen.getByTestId("join-notify-retry"));
    await waitFor(() =>
      expect(screen.getByTestId("join-done-note").textContent).toContain(
        "We’ll tell you when Synthetic Upcoming starts",
      ),
    );
    expect(api.verify).toHaveBeenCalledTimes(1);
  });

  // The save fails because the session is over: its own 401, or an answer that lands after a held
  // code's claim already ended the session (the request is dropped, not saved).
  for (const how of ["a 401", "a held code's claim"] as const) {
    it(`never says saved when ${how} ended the session; signing in again saves it`, async () => {
      let over = true;
      let failSave: (error: unknown) => void = () => {};
      const api = memberApi({
        requestCode: vi.fn(async () => ({
          status: "otp_sent" as const,
          message: "",
          preview_mode: true,
          expires_in_seconds: 600,
        })),
        verify: vi.fn(async () => MEMBER),
        setNotifyInterest: vi.fn(() =>
          over ? new Promise<void>((_resolve, reject) => (failSave = reject)) : Promise.resolve(),
        ),
      });
      let endClaim: (result: ClaimResult) => void = () => {};
      const source = clients([upcoming()]);
      source.scan.claim = vi.fn(() => new Promise<ClaimResult>((resolve) => (endClaim = resolve)));
      render(
        <MemoryRouter initialEntries={["/promos/synthetic-upcoming"]}>
          <App clients={source} rewardsApi={api} />
        </MemoryRouter>,
      );
      fireEvent.click(await screen.findByTestId("promo-notify"));
      fireEvent.click(await screen.findByRole("button", { name: "Already a member? Sign in" }));
      const signIn = async () => {
        const signin = await screen.findByTestId("join-signin");
        fireEvent.change(within(signin).getByLabelText("Mobile number"), {
          target: { value: "6710000000" },
        });
        fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
        fireEvent.change(await screen.findByLabelText("6-digit code"), {
          target: { value: "123456" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Verify" }));
      };
      if (how !== "a 401") setPendingScanCode("7K2M9QXR4HTW3N8DPZ6V1BC5JE0A");
      await signIn();
      await waitFor(() => expect(api.setNotifyInterest).toHaveBeenCalledTimes(1));
      if (how !== "a 401") {
        endClaim({ ok: false, reason: "signed_out" });
        await waitFor(() => expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull());
      }
      failSave(new RewardsApiError("invalid_consumer_token", 401));

      const ended = await screen.findByTestId("join-notify-ended");
      expect(ended.textContent).toContain("Your session ended before we could save");
      expect(screen.queryByTestId("join-done")).toBeNull();

      over = false;
      setPendingScanCode(null);
      fireEvent.click(within(ended).getByRole("button", { name: "Sign in" }));
      await signIn();
      await waitFor(() =>
        expect(screen.getByTestId("join-done-note").textContent).toContain(
          "We’ll tell you when Synthetic Upcoming starts",
        ),
      );
      expect(api.setNotifyInterest).toHaveBeenCalledTimes(2);
    });
  }

  it("tells its caller saved from dropped", async () => {
    let finishOn: () => void = () => {};
    const api = memberApi({
      setNotifyInterest: vi.fn((_target, on: boolean) =>
        on ? new Promise<void>((resolve) => (finishOn = resolve)) : Promise.resolve(),
      ),
    });
    let app!: ReturnType<typeof useAppState>;
    function Probe() {
      app = useAppState();
      return null;
    }
    render(
      <AppStateProvider
        clients={clients([upcoming()])}
        rewardsApi={api}
        initialSession={{ status: "member", kind: "live", account: MEMBER }}
      >
        <Probe />
      </AppStateProvider>,
    );
    let first!: Promise<string>;
    let queued!: Promise<string>;
    await act(async () => {
      first = app.requestNotify("promotion:42", true);
      queued = app.requestNotify("promotion:42", false);
    });
    await act(async () => app.endSession());
    finishOn();
    // The first did reach the server; the one behind it never left.
    await expect(first).resolves.toBe("saved");
    await expect(queued).resolves.toBe("dropped");
    expect(api.setNotifyInterest).toHaveBeenCalledTimes(1);
    // Nobody is signed in now: there's nothing to save it to, and nothing shows as saved.
    await act(async () => expect(await app.requestNotify("promotion:42", true)).toBe("dropped"));
    expect(app.notified.has("promotion:42")).toBe(false);
  });

  it("drops a Notify me sent as the session ends, and never shows it to the next member", async () => {
    const api = memberApi();
    let app!: ReturnType<typeof useAppState>;
    function Probe() {
      app = useAppState();
      return null;
    }
    render(
      <AppStateProvider
        clients={clients([upcoming()])}
        rewardsApi={api}
        initialSession={{ status: "member", kind: "live", account: MEMBER }}
      >
        <Probe />
      </AppStateProvider>,
    );
    // Both in one render: the session has ended, but this call still sees the old member's.
    let late!: Promise<string>;
    await act(async () => {
      app.endSession();
      late = app.requestNotify("promotion:42", true);
    });
    await expect(late).resolves.toBe("dropped");
    expect(api.setNotifyInterest).not.toHaveBeenCalled();

    await act(async () => app.setLiveMember({ ...MEMBER, public_reference: "CGR-SYNTHETIC9" }));
    expect(app.notified.has("promotion:42")).toBe(false);
  });

  it("shows what the server already has as saved", async () => {
    renderMember(
      memberApi({
        notifyInterests: vi.fn(async () => [{ type: "promotion" as const, id: 42 }]),
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("promo-notify").getAttribute("aria-pressed")).toBe("true"),
    );
  });

  it("undoes the saved state and says why when the server refuses", async () => {
    const api = memberApi({
      setNotifyInterest: vi.fn(async () => {
        throw new RewardsApiError("already_started", 422);
      }),
    });
    renderMember(api);
    fireEvent.click(await screen.findByTestId("promo-notify"));
    expect((await screen.findByTestId("promo-notify-error")).textContent).toBe(
      "This has already started.",
    );
    expect(screen.getByTestId("promo-notify").getAttribute("aria-pressed")).toBe("false");
  });

  it("sends a visitor to Join first", async () => {
    render(
      <MemoryRouter initialEntries={["/promos/synthetic-upcoming"]}>
        <App clients={clients([upcoming()])} rewardsApi={rewardsApi} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId("promo-notify"));
    const form = await screen.findByTestId("join-form");
    expect(form.textContent).toContain("we’ll tell you when Synthetic Upcoming starts");
  });
});
