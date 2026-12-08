// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "./App";
import { AnnouncementBanner } from "./components/AnnouncementBanner";
import type { PublicBranch } from "./lib/oceania";
import { DEFAULT_SITE_SETTINGS, resolveCurrentGuamTarget } from "./lib/siteSettings";
import { ThenNowSplit } from "./components/ThenNowSplit";

const FIXTURE_BRANCHES: PublicBranch[] = [
  {
    id: 1,
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    address: "Synthetic Guam Address",
    map_url: "https://maps.google.com/?q=Guam",
    phone: "+1 (671) 000-0001",
    contact_email: "guam-test@example.test",
    hours_json: {
      warehouse: [{ days: "Mon – Fri", hours: "8:00 AM – 4:30 PM ChST" }],
      office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
    },
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: {
      id: 11,
      object_key: "open/guam-crest.svg",
      url: "https://cdn.example.test/guam-crest.svg",
      alt_text: "Guam Headquarters crest",
      license_status: "ambros_official",
      usage_scope: "open_corporate",
    },
    hero_media: {
      id: 12,
      object_key: "open/guam-hero.jpg",
      url: "https://cdn.example.test/guam-hero.jpg",
      alt_text: "Guam Headquarters warehouse",
      license_status: "ambros_official",
      usage_scope: "open_corporate",
    },
    description: "Synthetic Guam HQ fixture.",
    sort_order: 1,
    service_markets: [
      {
        id: 1,
        slug: "fsm-yap",
        name: "Yap",
        region_group: "fsm",
        description: "Synthetic FSM fixture.",
        sort_order: 1,
      },
      {
        id: 2,
        slug: "rmi-majuro-kwajalein",
        name: "Majuro / Kwajalein",
        region_group: "marshall_islands",
        description: "Synthetic RMI fixture.",
        sort_order: 2,
      },
    ],
    announcements: [],
  },
  {
    id: 2,
    slug: "saipan-marpac",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
    address: null,
    map_url: null,
    phone: null,
    contact_email: null,
    hours_json: {},
    external_consumer_url: "https://currentcnmi.com",
    external_consumer_label: "Visit Current CNMI",
    crest_media: null,
    hero_media: null,
    description: "Synthetic Saipan fixture.",
    sort_order: 2,
    service_markets: [],
    announcements: [],
  },
  {
    id: 3,
    slug: "palau-shimbros",
    name: "Palau Branch",
    territory_code: "PW",
    timezone: "Pacific/Palau",
    address: null,
    map_url: null,
    phone: null,
    contact_email: null,
    hours_json: {},
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description: "Synthetic Palau fixture.",
    sort_order: 3,
    service_markets: [],
    announcements: [],
  },
  {
    id: 4,
    slug: "american-samoa-sopac",
    name: "American Samoa Branch",
    territory_code: "AS",
    timezone: "Pacific/Pago_Pago",
    address: null,
    map_url: null,
    phone: null,
    contact_email: null,
    hours_json: {},
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description: "Synthetic American Samoa fixture.",
    sort_order: 4,
    service_markets: [],
    announcements: [],
  },
];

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

    // Even after rejected fetch, fallback stays intact (never blank or raw error)
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/500 cases in 1949\./i);
    });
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

  it("hydrates live announcement banner from GET /api/v1/public/announcements and auto-hides expired notices", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/api/v1/public/announcements")) {
        return {
          ok: true,
          json: async () => ({
            announcements: [
              {
                id: 99,
                title: "Expired Notice",
                body: "Should never render",
                cta_label: null,
                cta_url: null,
                branch_id: null,
                branch_slug: null,
                branch_name: null,
                timezone: "Pacific/Guam",
                starts_at: "2020-01-01T00:00:00Z",
                ends_at: "2020-01-02T00:00:00Z",
              },
              {
                id: 100,
                title: "Harmon Holiday Hours",
                body: "Warehouse closes at 12:00 PM ChST on Friday.",
                cta_label: "View Guam Hub",
                cta_url: "/oceania/guam-hq",
                branch_id: null,
                branch_slug: null,
                branch_name: null,
                timezone: "Pacific/Guam",
                starts_at: new Date(Date.now() - 60_000).toISOString(),
                ends_at: new Date(Date.now() + 86_400_000).toISOString(),
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ site_settings: DEFAULT_SITE_SETTINGS }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("live-announcement-banner")).toBeTruthy();
    });

    const banner = screen.getByTestId("live-announcement-banner");
    expect(banner.textContent).toContain("Harmon Holiday Hours");
    expect(banner.textContent).not.toContain("Expired Notice");

    fireEvent.click(within(banner).getByRole("button", { name: "Dismiss announcement" }));
    expect(screen.queryByTestId("live-announcement-banner")).toBeNull();
  });

  it("renders /oceania directory and branch hubs from API data, including UTC-11 clock, media slots, neutral consumer card, and 404 hub links", async () => {
    renderAtRoute("/oceania", { initialBranches: FIXTURE_BRANCHES });
    expect(screen.getByTestId("branch-card-guam-hq")).toBeTruthy();
    expect(screen.getByTestId("branch-card-saipan-marpac")).toBeTruthy();
    expect(screen.getByTestId("branch-card-palau-shimbros")).toBeTruthy();
    expect(screen.getByTestId("branch-card-american-samoa-sopac")).toBeTruthy();
    expect(screen.getByText("Yap")).toBeTruthy();
    expect(screen.getByText("Majuro / Kwajalein")).toBeTruthy();

    // Guam HQ crest & hero media rendering
    cleanup();
    renderAtRoute("/oceania/guam-hq", { initialBranch: FIXTURE_BRANCHES[0] });
    expect(screen.getByTestId("branch-crest-media").getAttribute("src")).toBe(
      "https://cdn.example.test/guam-crest.svg",
    );
    expect(screen.getByTestId("branch-hero-media").getAttribute("src")).toBe(
      "https://cdn.example.test/guam-hero.jpg",
    );

    // American Samoa UTC-11 live local clock
    cleanup();
    renderAtRoute("/oceania/american-samoa-sopac", { initialBranch: FIXTURE_BRANCHES[3] });
    const samoaClock = screen.getByTestId("branch-live-clock");
    expect(samoaClock.textContent).toContain("Pacific/Pago_Pago");
    expect(samoaClock.textContent).toMatch(/GMT-11|UTC-11|SST/i);

    // Saipan neutral external consumer card link to currentcnmi.com
    cleanup();
    renderAtRoute("/oceania/saipan-marpac", { initialBranch: FIXTURE_BRANCHES[1] });
    const consumerCard = screen.getByTestId("branch-external-consumer-card");
    const cnmiLink = within(consumerCard).getByRole("link", { name: /Visit Current CNMI/i });
    expect(cnmiLink.getAttribute("href")).toBe("https://currentcnmi.com");
    expect(cnmiLink.getAttribute("target")).toBe("_blank");
    expect(consumerCard.textContent).not.toMatch(/our partner consumer website/i);

    // Unknown branch 404 recovery state includes links to all 4 active island hubs
    cleanup();
    renderAtRoute("/oceania/nonexistent-island", { initialBranch: null });
    expect(screen.getByTestId("branch-not-found-state")).toBeTruthy();
    const hubLinks = within(screen.getByTestId("not-found-hub-links")).getAllByRole("link");
    expect(hubLinks.map((a) => a.getAttribute("href"))).toEqual([
      "/oceania/guam-hq",
      "/oceania/saipan-marpac",
      "/oceania/palau-shimbros",
      "/oceania/american-samoa-sopac",
    ]);
  });

  it("shows plain-English error state with Retry (never fake placeholder hours) when Oceania API fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("API unavailable")));

    render(
      <MemoryRouter initialEntries={["/oceania"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("oceania-error-state")).toBeTruthy();
    });
    expect(screen.getByText("Branch hours are unavailable right now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("000-1949");
    expect(document.body.textContent).not.toContain("example.test");

    cleanup();
    render(
      <MemoryRouter initialEntries={["/oceania/guam-hq"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("branch-error-state")).toBeTruthy();
    });
    expect(screen.getByText("Branch hours are unavailable right now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("suppresses unsafe CTA URLs in AnnouncementBanner (open-redirect and XSS defense)", () => {
    const badUrls = [
      "//evil.com",
      "/\\evil.com",
      "/\t/evil.com",
      "javascript:alert(1)",
      "data:text/html,hi",
      "http://example.com",
    ];

    for (const ctaUrl of badUrls) {
      cleanup();
      render(
        <MemoryRouter>
          <AnnouncementBanner
            skipRemoteFetch
            initialAnnouncements={[
              {
                id: 500,
                title: "Safety Check",
                body: "Body copy",
                cta_label: "Click Me",
                cta_url: ctaUrl,
                branch_id: null,
                branch_slug: null,
                branch_name: null,
                timezone: "Pacific/Guam",
                starts_at: new Date(Date.now() - 60_000).toISOString(),
                ends_at: new Date(Date.now() + 60_000).toISOString(),
              },
            ]}
          />
        </MemoryRouter>,
      );

      const banner = screen.getByTestId("live-announcement-banner");
      expect(within(banner).queryByRole("link")).toBeNull();
    }
  });
});
