// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "./App";
import { HeritageRoadTimeline } from "./components/HeritageRoadTimeline";
import { DEFAULT_SITE_SETTINGS, resolveCurrentGuamTarget } from "./lib/siteSettings";
import { ThenNowSplit } from "./components/ThenNowSplit";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
    expect(screen.getByRole("button", { name: /Retry/i })).toBeTruthy();
  });

  it("hydrates hero copy and footer greeting live from GET /api/v1/public/site_settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          site_settings: {
            ...DEFAULT_SITE_SETTINGS,
            hero_headline: "77 years in 1949. Live API Oceania.",
            hero_subheadline: "Hydrated directly from Rails site_settings.",
            footer_greeting: "Håfa Adai Guam!",
          },
        }),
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
