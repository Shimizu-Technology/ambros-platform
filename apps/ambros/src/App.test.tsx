// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { clearAgeGateCookie, AMBROS_AGE_GATE_CONFIG } from "@ambros/age-gate";
import { AmbrosAppRoutes } from "./App";
import { HeritageRoadTimeline } from "./components/HeritageRoadTimeline";
import { DEFAULT_SITE_SETTINGS, resolveCurrentGuamTarget } from "./lib/siteSettings";
import { ThenNowSplit } from "./components/ThenNowSplit";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearAgeGateCookie({ cookieName: AMBROS_AGE_GATE_CONFIG.cookieName, doc: document });
  delete document.documentElement.dataset.age;
  document.getElementById("age-gate")?.remove();
  document.getElementById("app")?.removeAttribute("inert");
  document.head.querySelector('meta[property="og:description"]')?.remove();
  document.head.querySelector('meta[property="og:title"]')?.remove();
  document.head.querySelector('meta[name="description"]')?.remove();
});

function renderAtRoute(
  route: string,
  props: Partial<React.ComponentProps<typeof AmbrosAppRoutes>> = {},
) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AmbrosAppRoutes skipRemoteFetch {...props} />
    </MemoryRouter>,
  );
}

describe("apps/ambros flagship shell & routes", () => {
  it("renders Direction B hero, 3 instant doors, crimson Håfa Adai footer, and graceful fallback when API fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toMatch(/500 cases in 1949\./i);
    expect(heading.textContent).toMatch(/All of Oceania today\./i);

    // 3 Instant Doors
    const doorsNav = screen.getByRole("navigation", { name: "Start here" });
    const doorLinks = within(doorsNav).getAllByRole("link");
    expect(doorLinks).toHaveLength(3);
    expect(doorLinks[0]?.getAttribute("href")).toBe("/contact?door=new_account");
    expect(doorLinks[1]?.getAttribute("href")).toBe("/careers");
    expect(doorLinks[2]?.getAttribute("href")).toBe("/contact?door=brand_partner");

    // Crimson footer greeting
    expect(screen.getByText("Håfa Adai!")).toBeTruthy();

    // Even after rejected fetch, hero fallback stays intact and timeline shows plain-English error with Retry
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/500 cases in 1949\./i);
      expect(screen.getByTestId("heritage-error-state")).toBeTruthy();
    });
    expect(
      within(screen.getByTestId("heritage-error-state")).getByRole("button", { name: /Retry/i }),
    ).toBeTruthy();
  });

  it("hydrates hero copy and footer greeting live from GET /api/v1/public/site_settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/site_settings")) {
          return {
            ok: true,
            json: async () => ({
              site_settings: {
                ...DEFAULT_SITE_SETTINGS,
                hero_headline: "77 years in 1949. Live API Oceania.",
                hero_subheadline: "Hydrated directly from Rails site_settings.",
                footer_greeting: "Håfa Adai Guam!",
              },
            }),
          };
        }
        if (url.includes("/history_milestones")) {
          return { ok: true, json: async () => ({ history_milestones: [] }) };
        }
        if (url.includes("/community_initiatives")) {
          return { ok: true, json: async () => ({ community_initiatives: [] }) };
        }
        if (url.includes("/events")) {
          return { ok: true, json: async () => ({ events: [] }) };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Live API Oceania\./i);
    });
    expect(screen.getByText("Hydrated directly from Rails site_settings.")).toBeTruthy();
    expect(screen.getByText("Håfa Adai Guam!")).toBeTruthy();
  });

  it("supports keyboard slider control on ThenNowSplit and degrades to static side-by-side under reduced motion", () => {
    const { rerender } = render(
      <ThenNowSplit
        thenLabel="Tamuning · 1960s"
        nowLabel="Harmon · Today"
        thenMedia={null}
        nowMedia={null}
        reducedMotionOverride={false}
      />,
    );

    const slider = screen.getByRole("slider", {
      name: /Compare Tamuning · 1960s and Harmon · Today/i,
    });
    expect(slider.getAttribute("aria-valuenow")).toBe("50");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.getAttribute("aria-valuenow")).toBe("55");

    fireEvent.keyDown(slider, { key: "ArrowLeft", shiftKey: true });
    expect(slider.getAttribute("aria-valuenow")).toBe("35");

    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");

    fireEvent.keyDown(slider, { key: "End" });
    expect(slider.getAttribute("aria-valuenow")).toBe("100");

    // Reduced-motion mode: static side-by-side comparison without interactive slider
    rerender(
      <ThenNowSplit
        thenLabel="Tamuning · 1960s"
        nowLabel="Harmon · Today"
        thenMedia={null}
        nowMedia={null}
        reducedMotionOverride={true}
      />,
    );

    expect(screen.queryByRole("slider")).toBeNull();
    const group = screen.getByRole("group", {
      name: /Side-by-side comparison of Tamuning · 1960s and Harmon · Today/i,
    });
    expect(group).toBeTruthy();
    expect(screen.getByText("Tamuning · 1960s")).toBeTruthy();
    expect(screen.getByText("Harmon · Today")).toBeTruthy();
  });

  it("keeps pre-footer Current Guam card and /current-guam bridge strictly text + SVG wordmark with zero <img> elements", () => {
    const { unmount } = renderAtRoute("/");

    const prefooterCard = screen.getByTestId("current-guam-prefooter-card");
    expect(prefooterCard.querySelectorAll("img").length).toBe(0);
    expect(within(prefooterCard).getByRole("img", { name: "Current GUAM wordmark" })).toBeTruthy();
    expect(within(prefooterCard).getByText("21+ · Enjoy responsibly")).toBeTruthy();

    const exploreLink = within(prefooterCard).getByRole("link", { name: /Explore Current Guam/i });
    expect(exploreLink.getAttribute("href")).toBe("/current-guam");

    // Ensure no link points to un-gated live currentguam.com in Phase 1
    const allLinks = screen.getAllByRole("link");
    for (const link of allLinks) {
      expect(link.getAttribute("href") ?? "").not.toContain("currentguam.com");
    }

    unmount();

    // Render /current-guam bridge route (customer-facing copy, no internal phase jargon)
    renderAtRoute("/current-guam");
    const bridge = screen.getByTestId("current-guam-bridge-page");
    expect(bridge.querySelectorAll("img").length).toBe(0);
    expect(within(bridge).getByRole("img", { name: "Current GUAM wordmark" })).toBeTruthy();
    expect(within(bridge).getByText("21+ · Enjoy responsibly")).toBeTruthy();
    expect(within(bridge).getByText("Coming Soon")).toBeTruthy();
    expect(bridge.textContent).not.toMatch(/Phase\s+[12]/i);
    expect(within(bridge).getByRole("link", { name: /Back to Ambros Inc\./i })).toBeTruthy();
  });

  it("renders a mobile-visible Current Guam (21+) link in the sticky header outside the closed drawer (UX-01, UI-04)", () => {
    renderAtRoute("/");

    // Drawer is closed by default
    expect(screen.queryByRole("dialog", { name: "Mobile navigation" })).toBeNull();

    const header = screen.getByRole("banner");
    const mobileCurrentGuamLink = within(header).getByTestId("mobile-header-current-guam");
    expect(mobileCurrentGuamLink.tagName).toBe("A");
    expect(mobileCurrentGuamLink.getAttribute("href")).toBe("/current-guam");
    expect(mobileCurrentGuamLink.textContent).toMatch(/Current Guam/i);
    expect(mobileCurrentGuamLink.textContent).toContain("21+");

    // Still strictly ONE mobile navigation toggle button (UI-04)
    expect(within(header).getAllByRole("button", { name: "Open navigation menu" })).toHaveLength(1);
  });

  it("refuses un-gated currentguam.com targets unless VITE_PLATFORM_MODE is production", () => {
    expect(resolveCurrentGuamTarget("https://currentguam.com", "preview")).toEqual({
      href: "/current-guam",
      isExternal: false,
    });
    expect(resolveCurrentGuamTarget("https://www.currentguam.com/events", "")).toEqual({
      href: "/current-guam",
      isExternal: false,
    });
    expect(resolveCurrentGuamTarget("https://currentguam.com", "production")).toEqual({
      href: "https://currentguam.com",
      isExternal: true,
    });
    expect(resolveCurrentGuamTarget("https://www.currentguam.com", "production")).toEqual({
      href: "https://www.currentguam.com",
      isExternal: true,
    });
    expect(resolveCurrentGuamTarget("https://current.shimizu-technology.com", "preview")).toEqual({
      href: "https://current.shimizu-technology.com",
      isExternal: true,
    });
  });

  it("provides a single mobile menu toggle (UI-04) with drawer open/Escape close and resolves all route stubs cleanly", () => {
    renderAtRoute("/");

    // Single nav toggle button on the screen (UI-04)
    const openButtons = screen.getAllByRole("button", { name: "Open navigation menu" });
    expect(openButtons).toHaveLength(1);
    expect(openButtons[0]?.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(openButtons[0]!);
    expect(openButtons[0]?.getAttribute("aria-expanded")).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "Mobile navigation" });
    expect(dialog).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Mobile navigation" })).toBeNull();

    // Verify route stubs resolve cleanly
    for (const [path, heading] of [
      ["/about", /Generations Serving Oceania/i],
      ["/brands", /From Budweiser to Ziploc/i],
      ["/oceania", /Four Island Hubs/i],
      ["/careers", /Join the Ambros Family/i],
      ["/contact?door=brand_partner", /Contact Ambros Inc/i],
      ["/privacy", /Privacy Policy/i],
      ["/terms", /Terms of Use/i],
    ] as const) {
      cleanup();
      renderAtRoute(path);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(heading);
    }
  });

  it("uses external target when currentGuamUrlOverride is configured (Phase 2)", () => {
    renderAtRoute("/", { currentGuamUrlOverride: "https://current.shimizu-technology.com" });
    const prefooterCard = screen.getByTestId("current-guam-prefooter-card");
    const exploreLink = within(prefooterCard).getByRole("link", { name: /Explore Current Guam/i });
    expect(exploreLink.getAttribute("href")).toBe("https://current.shimizu-technology.com");
    expect(exploreLink.getAttribute("target")).toBe("_blank");
  });

  it("renders /community openly with zero age gate and shows Community Impact on the homepage", () => {
    const { unmount } = renderAtRoute("/community");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /Serving our islands beyond delivery/i,
    );
    expect(screen.getByTestId("community-card-irecycle-guam")).toBeTruthy();
    expect(document.getElementById("age-gate")).toBeNull();
    unmount();

    renderAtRoute("/");
    expect(screen.getByTestId("community-card-irecycle-guam")).toBeTruthy();
    expect(screen.getByTestId("home-event-card-annual-fishing-derby")).toBeTruthy();

    // Primary top header nav stays strictly the 5 links (About · Brands · Oceania · Careers · Contact) + Current Guam pill
    const primaryNav = screen.getByRole("navigation", { name: "Primary" });
    const navLinkLabels = within(primaryNav)
      .getAllByRole("link")
      .map((el) => el.textContent?.trim() ?? "");
    expect(navLinkLabels.slice(0, 5)).toEqual(["About", "Brands", "Oceania", "Careers", "Contact"]);
    expect(navLinkLabels).not.toContain("Events");

    // 21+ event card on homepage omits venue and summary/alcohol copy
    const homeGatedCard = screen.getByTestId("home-event-card-ambros-wine-soiree");
    expect(homeGatedCard.textContent).toContain("Ambros Annual Wine Soiree");
    expect(homeGatedCard.textContent).toContain("21+");
    expect(homeGatedCard.textContent).not.toContain("Tumon Bay Ballroom");
    expect(homeGatedCard.textContent).not.toContain("Curated fine wine");
  });

  it("renders /events with aria-pressed filter buttons, text-only 21+ cards omitting summary/venue/imagery, independent error retry, and empty state", async () => {
    const { unmount } = renderAtRoute("/events");

    const filterGroup = screen.getByRole("group", { name: "Filter community and events" });
    expect(filterGroup.hasAttribute("data-scroll-row")).toBe(true);

    // 21+ event card on open listing has 21+ badge, ZERO <img> elements, and NO summary/venue copy
    const gatedCard = screen.getByTestId("event-card-ambros-wine-soiree");
    expect(within(gatedCard).getByTestId("event-badge-21-ambros-wine-soiree")).toBeTruthy();
    expect(gatedCard.querySelectorAll("img").length).toBe(0);
    expect(gatedCard.textContent).not.toContain("Tumon Bay Ballroom");
    expect(gatedCard.textContent).not.toContain("Curated fine wine");

    // Filter to 21+ Events uses aria-pressed and hides ungated event and community initiatives
    const gatedFilterBtn = within(filterGroup).getByRole("button", { name: "21+ Events" });
    expect(gatedFilterBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(gatedFilterBtn);
    expect(gatedFilterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("event-card-annual-fishing-derby")).toBeNull();
    expect(screen.getByTestId("event-card-ambros-wine-soiree")).toBeTruthy();
    expect(screen.queryByTestId("events-community-card-irecycle-guam")).toBeNull();
    unmount();

    // Independent section error handling (UX-02): events fails while initiatives succeeds, then Retry recovers
    let eventsCallCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/site_settings")) {
          return { ok: true, json: async () => ({ site_settings: DEFAULT_SITE_SETTINGS }) };
        }
        if (url.includes("/community_initiatives")) {
          return {
            ok: true,
            json: async () => ({
              community_initiatives: [
                {
                  id: 1,
                  slug: "synthetic-initiative-01",
                  title: "Synthetic Initiative One",
                  metric_highlight: "100+ Sample Units",
                  body: "Still renders when events fetch fails.",
                  sort_order: 10,
                  media: null,
                },
              ],
            }),
          };
        }
        eventsCallCount += 1;
        if (eventsCallCount === 1) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return {
          ok: true,
          json: async () => ({
            events: [
              {
                id: 10,
                slug: "recovered-event",
                title: "Recovered Event",
                site_scope: "ambros",
                timezone: "Pacific/Guam",
                starts_at: "2027-08-01T08:00:00Z",
                ends_at: null,
                venue: "Civic Plaza",
                summary: "Loaded after retry.",
                age_gate_21: false,
                branch: null,
                media: null,
              },
            ],
          }),
        };
      }),
    );

    const partialErrorRender = render(
      <MemoryRouter initialEntries={["/events"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("events-fetch-error")).toBeTruthy();
      expect(screen.getByTestId("events-community-card-synthetic-initiative-01")).toBeTruthy();
    });

    fireEvent.click(
      within(screen.getByTestId("events-fetch-error")).getByRole("button", { name: "Retry" }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("event-card-recovered-event")).toBeTruthy();
    });
    partialErrorRender.unmount();

    // Empty state when API returns empty arrays
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/site_settings")) {
          return { ok: true, json: async () => ({ site_settings: DEFAULT_SITE_SETTINGS }) };
        }
        if (url.includes("/community_initiatives")) {
          return { ok: true, json: async () => ({ community_initiatives: [] }) };
        }
        return { ok: true, json: async () => ({ events: [] }) };
      }),
    );

    render(
      <MemoryRouter initialEntries={["/events"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("events-empty-state")).toBeTruthy();
    });
  });

  it("renders ungated /events/:slug openly once loaded without keeping the age gate", async () => {
    renderAtRoute("/events/annual-fishing-derby");

    await waitFor(() => {
      expect(screen.getByTestId("event-detail-content")).toBeTruthy();
    });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /Ambros Annual Fishing Derby/i,
    );
    expect(document.getElementById("age-gate")).toBeNull();
  });

  it("marks #app inert while gated on 21+ /events/:slug, removes inert on verification or unmount, and restores document metadata", async () => {
    const previousTitle = "Ambros Inc. — Generations Serving Oceania";
    document.title = previousTitle;

    const appRoot = document.createElement("div");
    appRoot.id = "app";
    document.body.appendChild(appRoot);

    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={["/events/ambros-wine-soiree"]}>
          <AmbrosAppRoutes skipRemoteFetch />
        </MemoryRouter>,
        { container: appRoot },
      );

      // Starts gated: event content is NOT in DOM, #age-gate overlay is mounted, and #app is inert
      await waitFor(() => {
        expect(document.getElementById("age-gate")).toBeTruthy();
        expect(appRoot.hasAttribute("inert")).toBe(true);
      });
      expect(screen.queryByTestId("event-detail-content")).toBeNull();
      expect(screen.getByTestId("event-detail-gated-placeholder")).toBeTruthy();

      // OG description includes "21+ · Enjoy responsibly" and ends with "21+ only."
      await waitFor(() => {
        const ogDesc = document.head
          .querySelector('meta[property="og:description"]')
          ?.getAttribute("content");
        expect(ogDesc).toContain("21+ · Enjoy responsibly");
        expect(ogDesc).toMatch(/21\+ only\.$/);
      });

      // Unmounting / navigating away while gated cleanly removes inert and restores title/meta
      unmount();
      expect(appRoot.hasAttribute("inert")).toBe(false);
      expect(document.getElementById("age-gate")).toBeNull();
      expect(document.title).toBe(previousTitle);
      expect(document.head.querySelector('meta[property="og:description"]')).toBeNull();

      // Re-mount into a fresh #app root and submit a valid 21+ DOB through the shared #age-gate form
      appRoot.remove();
      const secondAppRoot = document.createElement("div");
      secondAppRoot.id = "app";
      document.body.appendChild(secondAppRoot);

      try {
        render(
          <MemoryRouter initialEntries={["/events/ambros-wine-soiree"]}>
            <AmbrosAppRoutes skipRemoteFetch />
          </MemoryRouter>,
          { container: secondAppRoot },
        );

        await waitFor(() => {
          expect(document.getElementById("age-gate")).toBeTruthy();
          expect(secondAppRoot.hasAttribute("inert")).toBe(true);
        });

        const monthInput = document.getElementById("ag-month") as HTMLInputElement;
        const dayInput = document.getElementById("ag-day") as HTMLInputElement;
        const yearInput = document.getElementById("ag-year") as HTMLInputElement;
        const form = document.getElementById("ag-form") as HTMLFormElement;

        fireEvent.input(monthInput, { target: { value: "05" } });
        fireEvent.input(dayInput, { target: { value: "15" } });
        fireEvent.input(yearInput, { target: { value: "1990" } });
        fireEvent.submit(form);

        await waitFor(() => {
          expect(screen.getByTestId("event-detail-content")).toBeTruthy();
          expect(secondAppRoot.hasAttribute("inert")).toBe(false);
        });
        expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
          /Ambros Annual Wine Soiree/i,
        );
      } finally {
        cleanup();
        secondAppRoot.remove();
      }
    } finally {
      cleanup();
      appRoot.remove();
    }
  });

  it("drives the decorative Ambros delivery truck with roving tabIndex, focus sync, 44px route markers, heading levels, and reduced-motion fallback", () => {
    const syntheticMilestones = [
      {
        id: 1,
        year_label: "1950",
        era_slug: "synthetic-stop-01",
        stop_location: "Island Hub A",
        title: "Synthetic Founding Stop",
        body: "First synthetic structural milestone stop.",
        sort_order: 10,
        media: null,
      },
      {
        id: 2,
        year_label: "1980",
        era_slug: "synthetic-stop-02",
        stop_location: "Island Hub B",
        title: "Synthetic Regional Stop",
        body: "Second synthetic structural milestone stop.",
        sort_order: 20,
        media: null,
      },
      {
        id: 3,
        year_label: "2020",
        era_slug: "synthetic-stop-03",
        stop_location: "Island Hub C",
        title: "Synthetic Modern Stop",
        body: "Third synthetic structural milestone stop.",
        sort_order: 30,
        media: null,
      },
    ];

    const { rerender } = render(
      <HeritageRoadTimeline
        initialMilestones={syntheticMilestones}
        reducedMotionOverride={false}
        headingLevel="h3"
      />,
    );

    // Decorative Ambros delivery truck SVG is aria-hidden with strictly corporate branding
    const truck = screen.getByTestId("ambros-delivery-truck-svg");
    expect(truck.getAttribute("aria-hidden")).toBe("true");
    expect(truck.textContent).toContain("AMBROS INC.");

    // Card heading uses h4 when timeline headingLevel="h3"
    const activeCard = screen.getByTestId("heritage-active-card");
    expect(within(activeCard).getByRole("heading", { level: 4 }).textContent).toBe(
      "Synthetic Founding Stop",
    );

    const truckTrack = screen.getByTestId("heritage-truck-track");
    expect(truckTrack.style.transform).toBe("translateX(0%)");

    // Route stop markers have aria-current="step" on active stop and >= 44x44px touch target classes
    const firstMarker = screen.getByRole("button", {
      name: "Drive to 1950: Synthetic Founding Stop",
    });
    const secondMarker = screen.getByRole("button", {
      name: "Drive to 1980: Synthetic Regional Stop",
    });
    expect(firstMarker.getAttribute("aria-current")).toBe("step");
    expect(secondMarker.getAttribute("aria-current")).toBeNull();
    expect(firstMarker.className).toContain("min-w-[44px]");
    expect(firstMarker.className).toContain("min-h-[44px]");

    // Roving tabIndex on tablist
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.tabIndex).toBe(0);
    expect(tabs[1]?.tabIndex).toBe(-1);
    expect(tabs[2]?.tabIndex).toBe(-1);

    // Click Next button -> advances to stop 2 (50%)
    fireEvent.click(screen.getByRole("button", { name: "Next milestone" }));
    expect(screen.getByTestId("heritage-active-card").textContent).toMatch(/Island Hub B/i);
    expect(truckTrack.style.transform).toBe("translateX(50%)");
    expect(secondMarker.getAttribute("aria-current")).toBe("step");
    expect(firstMarker.getAttribute("aria-current")).toBeNull();

    // Keyboard navigation updates active stop, roving tabIndex, AND moves DOM focus
    tabs[1]!.focus();
    fireEvent.keyDown(tabs[1]!, { key: "End" });
    expect(truckTrack.style.transform).toBe("translateX(100%)");
    expect(document.activeElement).toBe(tabs[2]);
    expect(tabs[2]?.tabIndex).toBe(0);
    expect(tabs[1]?.tabIndex).toBe(-1);

    fireEvent.keyDown(tabs[2]!, { key: "ArrowLeft" });
    expect(truckTrack.style.transform).toBe("translateX(50%)");
    expect(document.activeElement).toBe(tabs[1]);

    fireEvent.keyDown(tabs[1]!, { key: "Home" });
    expect(truckTrack.style.transform).toBe("translateX(0%)");
    expect(document.activeElement).toBe(tabs[0]);

    // Single-row horizontal scroll chip container (UI-01)
    const tablist = screen.getByRole("tablist", { name: "Heritage timeline stops" });
    expect(tablist.getAttribute("data-scroll-row")).toBe("true");
    expect(tablist.className).toContain("overflow-x-auto");
    expect(tablist.className).not.toContain("flex-wrap");

    // Heading level h2 renders card title as h3 + reduced-motion static track fallback (UI-06)
    rerender(
      <HeritageRoadTimeline
        initialMilestones={syntheticMilestones}
        reducedMotionOverride={true}
        headingLevel="h2"
      />,
    );
    expect(
      within(screen.getByTestId("heritage-active-card")).getByRole("heading", { level: 3 })
        .textContent,
    ).toBe("Synthetic Founding Stop");
    expect(screen.getByTestId("heritage-road-timeline").getAttribute("data-timeline-mode")).toBe(
      "static",
    );
    expect(screen.getByTestId("heritage-static-track")).toBeTruthy();
    expect(screen.queryByTestId("heritage-truck-track")).toBeNull();
  });

  it("handles loading, missing API base URL, error with Retry recovery, and empty states cleanly", async () => {
    // 1. Loading state while fetch is pending
    let resolvePending: ((value: unknown) => void) | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvePending = resolve;
          }),
      ),
    );

    const { unmount: unmountLoading } = render(
      <HeritageRoadTimeline apiBaseUrl="https://api.example.test" reducedMotionOverride={false} />,
    );
    expect(screen.getByTestId("heritage-loading-state")).toBeTruthy();
    expect(screen.getByText(/Loading Ambros Inc\. heritage timeline/i)).toBeTruthy();

    resolvePending!({
      ok: true,
      json: async () => ({
        history_milestones: [
          {
            id: 42,
            year_label: "1980",
            era_slug: "synthetic-stop-02",
            stop_location: "Island Hub B",
            title: "Hydrated Live Stop",
            body: "Live API hydrated milestone story.",
            sort_order: 20,
            media: null,
          },
        ],
      }),
    });

    await waitFor(() => {
      expect(screen.getByText("Hydrated Live Stop")).toBeTruthy();
    });
    unmountLoading();

    // 2. Missing API base URL -> plain-English error state (no hardcoded fallback history)
    const { unmount: unmountMissingBase } = render(
      <HeritageRoadTimeline apiBaseUrl="" reducedMotionOverride={false} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("heritage-error-state")).toBeTruthy();
    });
    expect(screen.queryByText(/East Hagåtña/i)).toBeNull();
    unmountMissingBase();

    // 3. API failure -> error state with Retry button that recovers on second attempt
    const fetchSpy = vi
      .fn()
      .mockRejectedValueOnce(new Error("Temporary outage"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          history_milestones: [
            {
              id: 99,
              year_label: "2020",
              era_slug: "synthetic-stop-03",
              stop_location: "Island Hub C",
              title: "Recovered Milestone Stop",
              body: "Loaded after clicking Retry.",
              sort_order: 30,
              media: null,
            },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchSpy);

    const { unmount: unmountRetry } = render(
      <HeritageRoadTimeline apiBaseUrl="https://api.example.test" reducedMotionOverride={false} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("heritage-error-state")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText("Recovered Milestone Stop")).toBeTruthy();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    unmountRetry();

    // 4. Empty state (zero milestones returned)
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ history_milestones: [] }),
      }),
    );

    render(
      <HeritageRoadTimeline apiBaseUrl="https://api.example.test" reducedMotionOverride={false} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("heritage-empty-state")).toBeTruthy();
    });
    expect(screen.getByText(/Heritage timeline updates in progress/i)).toBeTruthy();
  });

  it("mounts HeritageRoadTimeline on both HomePage and /about", () => {
    const { unmount } = renderAtRoute("/");
    expect(screen.getByTestId("heritage-road-timeline")).toBeTruthy();
    unmount();

    renderAtRoute("/about");
    expect(screen.getByTestId("heritage-road-timeline")).toBeTruthy();
  });
});
