// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "./App";
import { preloadAllPages } from "./pages";
import { AnnouncementBanner } from "./components/AnnouncementBanner";
import { CommunityImpactSection } from "./components/CommunityImpactSection";
import { GuamVillageRouteMap } from "./components/GuamVillageRouteMap";
import { HeritageRoadTimeline } from "./components/HeritageRoadTimeline";
import type { PublicJobDetail, PublicJobSummary } from "./lib/careers";
import type { PublicEventDetail, PublicEventDetailResponse } from "./lib/communityEvents";
import type { PublicBranch } from "./lib/oceania";
import { DEFAULT_SITE_SETTINGS, resolveCurrentGuamTarget } from "./lib/siteSettings";
import {
  forgetTurnstileScript,
  TURNSTILE_SCRIPT_URL,
  type TurnstileRenderOptions,
} from "./lib/turnstile";
import { ThenNowSplit } from "./components/ThenNowSplit";
import ogMetaHandler, {
  injectOgMetaIntoHtml,
  resolveOgMetaForPath,
} from "../netlify/edge-functions/og-meta";

const FIXTURE_EVENTS: PublicEventDetail[] = [
  {
    id: 1,
    slug: "synthetic-open-derby",
    title: "Synthetic Island Derby",
    site_scope: "ambros",
    timezone: "Pacific/Guam",
    starts_at: "2027-07-18T20:00:00Z",
    ends_at: "2027-07-19T08:00:00Z",
    venue: "Synthetic Harbor Basin, Guam",
    summary: "Synthetic open community derby fixture for unit tests.",
    rules_pdf_url: "https://media.shimizu-technology.com/docs/synthetic-open-derby-rules.pdf",
    partner_link_url: null,
    source_kind: "curated",
    age_gate_21: false,
    is_sample: true,
    branch: {
      id: 1,
      slug: "guam-hq",
      name: "Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
    },
    media: null,
  },
  {
    id: 2,
    slug: "synthetic-gated-tasting",
    title: "Synthetic 21+ Evening Tasting",
    site_scope: "ambros",
    timezone: "Pacific/Guam",
    starts_at: "2027-09-12T08:00:00Z",
    ends_at: "2027-09-12T12:00:00Z",
    venue: "Synthetic Ballroom, Guam",
    summary: "Synthetic beverage tasting for adults 21 and over.",
    rules_pdf_url: null,
    partner_link_url: "https://media.shimizu-technology.com/events/synthetic-gated-tasting",
    source_kind: "curated",
    age_gate_21: true,
    is_sample: true,
    branch: {
      id: 1,
      slug: "guam-hq",
      name: "Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
    },
    media: null,
  },
];

const FIXTURE_OPEN_EVENT_DETAIL: PublicEventDetailResponse = {
  event: FIXTURE_EVENTS[0]!,
  og: {
    title: "Synthetic Island Derby · Ambros Inc.",
    description: "Synthetic open community derby fixture for unit tests.",
    image_url: null,
    age_restricted: false,
  },
};

const FIXTURE_GATED_EVENT_DETAIL: PublicEventDetailResponse = {
  event: FIXTURE_EVENTS[1]!,
  og: {
    title: "Synthetic 21+ Evening Tasting · Ambros Inc.",
    description: "21+ · Enjoy responsibly. Event details intended for adults 21+ only.",
    image_url: null,
    age_restricted: true,
  },
};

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

// Pages load as chunks; with them in memory a route renders at once.
beforeAll(preloadAllPages);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  delete window.turnstile;
  // A test's script request, loaded or not, never carries over to the next test.
  forgetTurnstileScript();
  document.head.querySelector('meta[property="og:description"]')?.remove();
  document.head.querySelector('meta[property="og:title"]')?.remove();
  document.head.querySelector('meta[property="og:image"]')?.remove();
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
  it("renders the v4 mosaic hero, founder story, careers and contact, near-black Håfa adai footer, and settles the hero when the API fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Generations serving Micronesia.");

    // The founder portrait stays on Home.
    expect(screen.getByRole("heading", { name: /It started with Ambrosio\./i })).toBeTruthy();

    const doorsNav = screen.getByRole("navigation", { name: "Start here" });
    const doorLinks = within(doorsNav).getAllByRole("link");
    expect(doorLinks).toHaveLength(2);
    expect(doorLinks[0]?.getAttribute("href")).toBe("/contact?door=new_account#inquiry-form");
    expect(document.querySelectorAll('main a[href="/careers"]')).toHaveLength(1);
    expect(doorLinks[1]?.getAttribute("href")).toBe("/contact?door=brand_partner#inquiry-form");

    // Near-black footer greeting
    expect(screen.getByText(/Håfa adai\./i, { selector: "p" })).toBeTruthy();

    // Even after rejected fetch, hero fallback stays intact and timeline shows plain-English error with Retry
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Generations serving Micronesia.",
      );
      expect(screen.getByTestId("heritage-error-state")).toBeTruthy();
      // No mosaic data: the hero settles on the full photo (the real page).
      expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("settled");
    });
    // Fail closed: an unreachable API never brings back a hardcoded photo.
    expect(screen.queryByTestId("mosaic-hero-photo")).toBeNull();
    expect(screen.getByTestId("mosaic-hero-frame").className).toContain("hero-frame--empty");
    expect(screen.getByTestId("mosaic-hero").className).toContain("is-settled");
    // No brands-door or team photo without an API-served (open-page safe) media slot.
    expect(screen.getByTestId("brands-door").querySelector("img")).toBeNull();
    // Brand logos never appear on the homepage: the only marks are the four company crests.
    await waitFor(() => {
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
        if (url.includes("/announcements")) {
          return { ok: true, json: async () => ({ announcements: [] }) };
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
    expect(
      screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "Håfa Adai Guam!"),
    ).toBeTruthy();
  });

  it("supports keyboard slider control on ThenNowSplit and degrades to static side-by-side under reduced motion", () => {
    const { rerender } = render(
      <ThenNowSplit
        thenLabel="Tamuning · 1960s"
        nowLabel="Harmon · Today"
        thenMedia={{ url: "https://media.example.test/then.jpg", alt_text: "Synthetic then" }}
        nowMedia={{ url: "https://media.example.test/now.jpg", alt_text: "Synthetic now" }}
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
        thenMedia={{ url: "https://media.example.test/then.jpg", alt_text: "Synthetic then" }}
        nowMedia={{ url: "https://media.example.test/now.jpg", alt_text: "Synthetic now" }}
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

  it("links directly out to the standalone Current Guam preview site with zero internal bridge card on the homepage", () => {
    renderAtRoute("/");

    // Oversized Current Guam promotional pre-footer card is removed from Ambros homepage
    expect(screen.queryByTestId("current-guam-prefooter-card")).toBeNull();

    // Desktop header and footer both link directly out to the standalone preview site
    const desktopLink = screen.getByTestId("desktop-header-current-guam");
    expect(desktopLink.getAttribute("href")).toBe("https://current.shimizu-technology.com");
    expect(desktopLink.getAttribute("target")).toBe("_blank");
    expect(desktopLink.getAttribute("rel")).toBe("noopener noreferrer");

    const footerLink = screen.getByTestId("footer-current-guam-link");
    expect(footerLink.getAttribute("href")).toBe("https://current.shimizu-technology.com");
    expect(footerLink.getAttribute("target")).toBe("_blank");

    // Ensure no link points to un-gated live currentguam.com in preview
    const allLinks = screen.getAllByRole("link");
    for (const link of allLinks) {
      expect(link.getAttribute("href") ?? "").not.toContain("currentguam.com");
    }
  });

  it("links staff to the separate admin app from the footer", () => {
    renderAtRoute("/");
    const staff = screen.getByTestId("footer-staff-signin");
    expect(staff.textContent).toBe("Staff sign-in");
    expect(staff.getAttribute("href")).toMatch(/^https:\/\/admin/);
    expect(staff.getAttribute("rel")).toBe("nofollow");
  });

  it("credits Shimizu Technology in the footer with a link to its site", () => {
    renderAtRoute("/");
    const credit = screen.getByTestId("footer-shimizu-credit");
    expect(credit.textContent).toBe("Shimizu Technology");
    expect(credit.getAttribute("href")).toBe(
      "https://shimizu-technology.com/?utm_source=ambros&utm_medium=referral&utm_campaign=site-credit",
    );
    expect(credit.getAttribute("target")).toBe("_blank");
  });

  it("keeps the footer responsibility notice linked to responsibility.org and has no age-gate reset control", () => {
    renderAtRoute("/");
    const notice = screen.getByTestId("footer-responsibility-notice");
    expect(notice.textContent).toBe(DEFAULT_SITE_SETTINGS.responsible_drinking_notice);
    expect(notice.getAttribute("href")).toBe("https://www.responsibility.org/");
    expect(notice.getAttribute("target")).toBe("_blank");
    expect(notice.getAttribute("rel")).toBe("noopener noreferrer");
    expect(document.querySelector("[data-ag-reset]")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Reset age gate|Age gate cleared/);
    expect(screen.getByTestId("footer-current-guam-link").getAttribute("href")).toBe(
      "https://current.shimizu-technology.com",
    );
  });

  it("keeps the mobile header clean (UI-04) and provides direct external Current Guam link inside the mobile drawer", () => {
    renderAtRoute("/");

    // Drawer is closed by default
    expect(screen.queryByRole("dialog", { name: "Mobile navigation" })).toBeNull();

    const header = screen.getByRole("banner");
    // Strictly ONE mobile navigation toggle button (UI-04) and no competing consumer pill in mobile header
    const openButtons = within(header).getAllByRole("button", { name: "Open navigation menu" });
    expect(openButtons).toHaveLength(1);

    fireEvent.click(openButtons[0]!);
    const drawer = screen.getByRole("dialog", { name: "Mobile navigation" });
    const drawerCurrentGuamLink = within(drawer).getByTestId("mobile-drawer-current-guam");
    expect(drawerCurrentGuamLink.getAttribute("href")).toBe(
      "https://current.shimizu-technology.com",
    );
    expect(drawerCurrentGuamLink.getAttribute("target")).toBe("_blank");
    expect(drawerCurrentGuamLink.textContent).toContain("Current Guam");
    // Spec v8 §4.0: no 21+ badge anywhere on Ambros, the Current Guam link included.
    expect(drawerCurrentGuamLink.querySelector(".tag21")).toBeNull();
    expect(drawerCurrentGuamLink.textContent).not.toContain("21+");
  });

  it("refuses un-gated currentguam.com targets unless platform mode is production", () => {
    expect(resolveCurrentGuamTarget("https://currentguam.com", "preview")).toEqual({
      href: "https://current.shimizu-technology.com",
      isExternal: true,
    });
    expect(resolveCurrentGuamTarget("https://www.currentguam.com/events", "")).toEqual({
      href: "https://current.shimizu-technology.com",
      isExternal: true,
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

  it("makes the main content and footer inert only while the mobile menu is open", () => {
    renderAtRoute("/careers");
    const background = [screen.getByRole("main"), screen.getByRole("contentinfo")];
    fireEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    for (const element of background) expect(element.hasAttribute("inert")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
    for (const element of background) expect(element.hasAttribute("inert")).toBe(false);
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
      ["/about", /^From a tin shack in 1949 to four island companies\.$/],
      ["/brands", /Brand Portfolio/i],
      ["/oceania", /Four island companies/i],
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

  it("uses external target when currentGuamUrlOverride is configured", () => {
    renderAtRoute("/", { currentGuamUrlOverride: "https://current.shimizu-technology.com" });
    const footerLink = screen.getByTestId("footer-current-guam-link");
    expect(footerLink.getAttribute("href")).toBe("https://current.shimizu-technology.com");
    expect(footerLink.getAttribute("target")).toBe("_blank");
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
      if (url.includes("/api/v1/public/history_milestones")) {
        return {
          ok: true,
          json: async () => ({ history_milestones: [] }),
        };
      }
      if (url.includes("/api/v1/public/community_initiatives")) {
        return {
          ok: true,
          json: async () => ({ community_initiatives: [] }),
        };
      }
      if (url.includes("/api/v1/public/events")) {
        return {
          ok: true,
          json: async () => ({ events: [] }),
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

    // Guam HQ: the square Ambros vector crest (never an uploaded wordmark) & hero media
    cleanup();
    renderAtRoute("/oceania/guam-hq", { initialBranch: FIXTURE_BRANCHES[0] });
    expect(screen.getByTestId("branch-crest-mark").querySelector("svg")).toBeTruthy();
    expect(screen.queryByTestId("branch-crest-media")).toBeNull();
    expect(screen.getByTestId("branch-hero-media").getAttribute("src")).toBe(
      "https://cdn.example.test/guam-hero.jpg",
    );

    // American Samoa UTC-11 live local clock
    cleanup();
    renderAtRoute("/oceania/american-samoa-sopac", { initialBranch: FIXTURE_BRANCHES[3] });
    const samoaClock = screen.getByTestId("branch-live-clock");
    // Friendly zone names only: no IANA ID and no repeated GMT offset.
    expect(samoaClock.textContent).not.toContain("Pacific/Pago_Pago");
    expect(samoaClock.textContent).not.toMatch(/GMT/);
    expect(samoaClock.textContent).toContain("Samoa Standard Time");
    expect(samoaClock.textContent).toMatch(/\d (AM|PM) SST/);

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

  it("routes shipping questions from both island views to Guam with the destination", () => {
    for (const path of ["/oceania", "/oceania/guam-hq"]) {
      const { unmount } = renderAtRoute(path, {
        initialBranches: FIXTURE_BRANCHES,
        initialBranch: FIXTURE_BRANCHES[0],
      });
      const link = screen.getByRole("link", { name: "Ask about shipping to Yap" });
      expect(link.getAttribute("href")).toBe(
        "/contact?door=general&branch=guam-hq&market=Yap#inquiry-form",
      );
      unmount();
    }
  });

  it("asks visitors to call when directory and branch schedules are empty", () => {
    const branch = { ...FIXTURE_BRANCHES[0]!, hours_json: {} };
    const { unmount } = renderAtRoute("/oceania", { initialBranches: [branch] });
    expect(screen.getByText("Call for hours")).toBeTruthy();
    unmount();
    renderAtRoute("/oceania/guam-hq", { initialBranch: branch });
    expect(screen.getAllByText("Call for hours")).toHaveLength(2);
  });

  it("shows a short selection and a directory link without claiming deliveries are on time", () => {
    const initialBrands = Array.from({ length: 12 }, (_, id) => ({
      id,
      slug: "sample-" + id,
      name: "Sample " + id,
      logo_media: id < 2 ? FIXTURE_BRANCHES[0]!.crest_media : null,
      category_slug: id === 1 ? ("beer" as const) : ("sweets-snacks" as const),
      category_name: "Snacks",
      is_tobacco_corporate_only: false,
      is_new_arrival: false,
      territory_slugs: ["guam-hq"],
      service_market_ids: [],
      featured: false,
      sort_order: id,
    }));
    renderAtRoute("/oceania/guam-hq", { initialBranch: FIXTURE_BRANCHES[0], initialBrands });
    expect(screen.getByTestId("branch-announcements-section").textContent).toMatch(
      /No special alerts posted/,
    );
    const selection = screen.getAllByTestId(/^branch-brand-open-/);
    expect(selection).toHaveLength(8);
    expect(selection[0]!.querySelector("img")).toBeTruthy();
    expect(selection[1]!.querySelector("img")).toBeNull();
    expect(selection[2]!.querySelector(".logo-wordmark")?.textContent).toBe("Sample 2");
    fireEvent.error(selection[0]!.querySelector("img")!);
    expect(selection[0]!.querySelector(".logo-wordmark")?.textContent).toBe("Sample 0");
    expect(screen.getByRole("heading", { name: "Selected brands" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ask what we carry for your island" }).getAttribute("href"),
    ).toBe("/contact?door=general&branch=guam-hq#inquiry-form");
    expect(screen.queryByText(/of 12 brands/)).toBeNull();
    expect(screen.getByRole("link", { name: "See all brands" }).getAttribute("href")).toBe(
      "/brands?territory=guam-hq",
    );
    expect(screen.getByText(/delivery cutoffs/)).toBeTruthy();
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

  it("renders /community openly with zero age gate and shows Community Impact on the homepage", () => {
    const { unmount } = renderAtRoute("/community");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /Serving our islands beyond delivery/i,
    );
    expect(
      screen.getByRole("region", { name: /Serving our islands beyond delivery/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "We live here too." })).toBeNull();
    expect(screen.getByRole("heading", { name: /i\*recycle/i, level: 2 })).toBeTruthy();
    expect(screen.getByTestId("community-card-irecycle-guam")).toBeTruthy();
    expect(document.getElementById("age-gate")).toBeNull();
    unmount();

    renderAtRoute("/", { initialEvents: FIXTURE_EVENTS });
    expect(screen.getByRole("heading", { name: "We live here too.", level: 2 })).toBeTruthy();
    expect(screen.getByTestId("community-card-irecycle-guam")).toBeTruthy();
    expect(screen.getByTestId("home-event-card-synthetic-open-derby")).toBeTruthy();

    // Primary header nav: Our story · Brands · Careers · Contact, then the Current Guam link
    const primaryNav = screen.getByRole("navigation", { name: "Primary" });
    const navLinkLabels = within(primaryNav)
      .getAllByRole("link")
      .map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "");
    expect(navLinkLabels.slice(0, 5)).toEqual([
      "Our story",
      "Brands",
      "Island companies",
      "Careers",
      "Contact",
    ]);
    expect(navLinkLabels[5]).toMatch(/^Current Guam ↗$/);
    expect(navLinkLabels).not.toContain("Events");
    // Individual island pages remain in the companies row and footer.
    expect(
      screen.getByTestId("company-saipan-marpac").querySelector('a[href="/oceania/saipan-marpac"]'),
    ).toBeTruthy();

    // Events for adults 21 and over stay off the family-heritage homepage; /events lists them.
    expect(screen.queryByTestId("home-event-card-synthetic-gated-tasting")).toBeNull();
  });

  it.each([
    { feed: "empty", events: [] },
    { feed: "adults-only", events: FIXTURE_EVENTS.filter((event) => event.age_gate_21) },
  ])("hides both signature controls for an $feed feed", ({ events }) => {
    const { unmount } = renderAtRoute("/community", { initialEvents: events });
    expect(screen.queryByRole("link", { name: "Explore signature events" })).toBeNull();
    expect(screen.getByRole("link", { name: "Request sponsorship info" })).toBeTruthy();
    unmount();

    renderAtRoute("/events?filter=signature", { initialEvents: events });
    expect(screen.queryByRole("button", { name: "Signature events" })).toBeNull();
    if (!events.length) {
      expect(screen.queryByRole("group", { name: "Filter community and events" })).toBeNull();
      expect(screen.getByText("No upcoming events")).toBeTruthy();
      expect(screen.queryByTestId("events-community-card-irecycle-guam")).toBeNull();
    } else {
      expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByTestId("events-community-card-irecycle-guam")).toBeTruthy();
    }
  });

  it.each(["community", "21-plus"])("clears stale %s filters on an empty calendar", (filter) => {
    renderAtRoute("/events?filter=" + filter, { initialEvents: [] });
    expect(screen.getByText("No upcoming events")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Filter community and events" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "see our community projects" }).getAttribute("href"),
    ).toBe("/community");
  });

  it("links Community to the signature filter when an all-ages event is published", async () => {
    renderAtRoute("/community", { initialEvents: FIXTURE_EVENTS });
    const link = screen.getByRole("link", { name: "Explore signature events" });
    expect(link.getAttribute("href")).toBe("/events?filter=signature");
    fireEvent.click(link);
    const chip = await screen.findByRole("button", { name: "Signature events" });
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("event-card-synthetic-open-derby")).toBeTruthy();
    expect(screen.queryByTestId("event-card-synthetic-gated-tasting")).toBeNull();
  });

  it("keeps the Community buttons where they are while the events load, with or without a signature link", async () => {
    let answer: (events: unknown[]) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) =>
        url.includes("/events")
          ? new Promise((resolve) => {
              answer = (events) => resolve({ ok: true, json: async () => ({ events }) });
            })
          : { ok: true, json: async () => ({}) },
      ),
    );
    render(
      <MemoryRouter initialEntries={["/community"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );
    const row = await screen.findByTestId("community-ctas");
    // Loading: the sponsorship link first, then a hidden slot the size of the signature link.
    expect(row.children).toHaveLength(2);
    expect(row.children[0]!.textContent).toBe("Request sponsorship info");
    const slot = screen.getByTestId("signature-cta-slot");
    expect(slot.getAttribute("aria-hidden")).toBe("true");
    expect(slot.className).toContain("invisible");
    expect(slot.textContent).toBe("Explore signature events");

    await act(async () => answer(FIXTURE_EVENTS));
    const link = screen.getByRole("link", { name: "Explore signature events" });
    expect(row.children[1]).toBe(link);
    expect(row.children[0]!.textContent).toBe("Request sponsorship info");
    // Same box: only the visibility and the tag change.
    expect(link.className).toBe(slot.className.replace(" invisible", ""));
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows All pressed when a signature link's events fail to load, and the filter again after Retry", async () => {
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (!url.includes("/events")) return { ok: true, json: async () => ({}) };
        return fail
          ? { ok: false, json: async () => ({}) }
          : { ok: true, json: async () => ({ events: FIXTURE_EVENTS }) };
      }),
    );
    render(
      <MemoryRouter initialEntries={["/events?filter=signature"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );
    const error = await screen.findByTestId("events-fetch-error");
    const pressed = () =>
      within(screen.getByRole("group", { name: "Filter community and events" }))
        .getAllByRole("button")
        .filter((chip) => chip.getAttribute("aria-pressed") === "true")
        .map((chip) => chip.textContent);
    expect(pressed()).toEqual(["All"]);
    expect(screen.queryByRole("button", { name: "Signature events" })).toBeNull();

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Retry" }));
    await screen.findByTestId("event-card-synthetic-open-derby");
    expect(pressed()).toEqual(["Signature events"]);
    expect(screen.queryByTestId("event-card-synthetic-gated-tasting")).toBeNull();
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders /events with aria-pressed filter buttons, open 21+ event cards (no gate, no badge), independent error retry, and empty state", async () => {
    const { unmount } = renderAtRoute("/events", { initialEvents: FIXTURE_EVENTS });

    const filterGroup = screen.getByRole("group", { name: "Filter community and events" });
    expect(filterGroup.hasAttribute("data-scroll-row")).toBe(true);

    // Spec v8 §4.0: a 21+ event card lists like any other (venue, summary, plain eligibility
    // text), with no badge and no "verify" step.
    const gatedCard = screen.getByTestId("event-card-synthetic-gated-tasting");
    expect(screen.queryByTestId("event-badge-21-synthetic-gated-tasting")).toBeNull();
    expect(
      within(gatedCard).getByTestId("event-eligibility-synthetic-gated-tasting").textContent,
    ).toBe("Adults 21 and over");
    expect(gatedCard.querySelectorAll("img").length).toBe(0);
    expect(gatedCard.textContent).toContain("Synthetic Ballroom");
    expect(gatedCard.textContent).toContain("Synthetic beverage tasting for adults 21 and over.");
    expect(gatedCard.textContent).not.toMatch(/Verify/i);

    // Filter to adults-only events uses aria-pressed and hides the all-ages event and initiatives
    const gatedFilterBtn = within(filterGroup).getByRole("button", { name: "Adults 21 and over" });
    expect(gatedFilterBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(gatedFilterBtn);
    expect(gatedFilterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("event-card-synthetic-open-derby")).toBeNull();
    expect(screen.getByTestId("event-card-synthetic-gated-tasting")).toBeTruthy();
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
        if (url.includes("/announcements")) {
          return { ok: true, json: async () => ({ announcements: [] }) };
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
        if (url.includes("/announcements")) {
          return { ok: true, json: async () => ({ announcements: [] }) };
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
    renderAtRoute("/events/synthetic-open-derby", {
      initialEventDetail: FIXTURE_OPEN_EVENT_DETAIL,
    });

    await waitFor(() => {
      expect(screen.getByTestId("event-detail-content")).toBeTruthy();
    });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /Synthetic Island Derby/i,
    );
    expect(document.getElementById("age-gate")).toBeNull();
  });

  it("prioritizes the event photo at the responsive article width", async () => {
    renderAtRoute("/events/synthetic-open-derby", {
      initialEventDetail: {
        ...FIXTURE_OPEN_EVENT_DETAIL,
        event: {
          ...FIXTURE_OPEN_EVENT_DETAIL.event,
          media: {
            id: 1,
            object_key: "derby.jpg",
            url: "https://media.example.test/derby.jpg",
            alt_text: "Synthetic derby photo",
            license_status: "licensed",
            usage_scope: "open_corporate",
          },
        },
      },
    });
    const photo = await screen.findByAltText("Synthetic derby photo");
    expect(photo.getAttribute("fetchpriority")).toBe("high");
    expect(photo.getAttribute("sizes")).toContain("calc(100vw - 32px)");
  });

  it("says a past event has ended and links to the next one with the same name (slice W4)", async () => {
    renderAtRoute("/events/synthetic-open-derby", {
      initialEventDetail: {
        ...FIXTURE_OPEN_EVENT_DETAIL,
        event: {
          ...FIXTURE_OPEN_EVENT_DETAIL.event,
          ended: true,
          partner_link_url: null,
          next_event: {
            slug: "synthetic-open-derby-2027",
            title: "Synthetic Island Derby 2027",
            starts_at: "2027-06-01T08:00:00+10:00",
          },
        },
      },
    });

    const banner = await screen.findByTestId("event-ended");
    expect(banner.textContent).toContain("This event has ended.");
    expect(
      within(banner)
        .getByRole("link", { name: "Synthetic Island Derby 2027" })
        .getAttribute("href"),
    ).toBe("/events/synthetic-open-derby-2027");
  });

  it("marks a not-found event page noindex, and puts the page's robots tag back after", async () => {
    document.head.innerHTML = '<meta name="robots" content="index,follow">';
    const fetchMock = vi.fn(async () => new Response("{}", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={["/events/synthetic-missing"]}>
          <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
        </MemoryRouter>,
      );
      await screen.findByText("Event not found.");
      // The page sets noindex in an effect after it renders not found, and findByText can resolve
      // between the two: wait for the tag itself.
      await waitFor(() =>
        expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
          "noindex",
        ),
      );
      unmount();
      expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
        "index,follow",
      );
    } finally {
      vi.unstubAllGlobals();
      document.head.innerHTML = "";
    }
  });

  it("links an ended event with no next one back to upcoming events", async () => {
    renderAtRoute("/events/synthetic-open-derby", {
      initialEventDetail: {
        ...FIXTURE_OPEN_EVENT_DETAIL,
        event: { ...FIXTURE_OPEN_EVENT_DETAIL.event, ended: true, next_event: null },
      },
    });

    const banner = await screen.findByTestId("event-ended");
    expect(within(banner).getByRole("link", { name: "Upcoming events" }).getAttribute("href")).toBe(
      "/events",
    );
  });

  it("shows a clean error state with Retry (never hardcoded fallback events) when /events has no API URL", async () => {
    render(
      <MemoryRouter initialEntries={["/events"]}>
        <AmbrosAppRoutes apiBaseUrl="" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("events-fetch-error")).toBeTruthy();
    });
    expect(
      within(screen.getByTestId("events-fetch-error")).getByRole("button", { name: "Retry" }),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("Wine Soiree");
  });

  it("opens a 21+ /events/:slug directly with no gate, keeps the API OG copy with no image, and restores document metadata", async () => {
    const previousTitle = "Ambros Inc. — Generations Serving Oceania";
    document.title = previousTitle;

    const appRoot = document.createElement("div");
    appRoot.id = "app";
    document.body.appendChild(appRoot);

    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={["/events/synthetic-gated-tasting"]}>
          <AmbrosAppRoutes skipRemoteFetch initialEventDetail={FIXTURE_GATED_EVENT_DETAIL} />
        </MemoryRouter>,
        { container: appRoot },
      );

      await waitFor(() => {
        expect(screen.getByTestId("event-detail-content")).toBeTruthy();
      });
      expect(document.getElementById("age-gate")).toBeNull();
      expect(appRoot.hasAttribute("inert")).toBe(false);
      expect(screen.queryByTestId("event-detail-gated-placeholder")).toBeNull();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
        /Synthetic 21\+ Evening Tasting/i,
      );
      expect(screen.getByText("Adults 21 and over · Enjoy responsibly")).toBeTruthy();
      expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
      expect(document.title).toBe("Synthetic 21+ Evening Tasting · Ambros Inc.");

      unmount();
      expect(document.title).toBe(previousTitle);
      expect(document.head.querySelector('meta[property="og:description"]')).toBeNull();
    } finally {
      cleanup();
      appRoot.remove();
    }
  });

  it("injects neutral OG metadata in the Netlify og-meta edge function (statutory text and zero og:image on /brands/tobacco, neutral no-image cards on /events/* and /brands/*, and passes through non-2xx responses)", async () => {
    const baseHtml =
      '<!doctype html><html><head><title>Ambros</title><meta property="og:image" content="https://example.invalid/old.jpg" /></head><body><div id="app"></div></body></html>';
    const origin = "https://ambros.shimizu-technology.com";

    const tobaccoMeta = resolveOgMetaForPath("/brands/tobacco");
    expect(tobaccoMeta).not.toBeNull();
    expect(tobaccoMeta!.title).toContain("Tobacco Division");
    expect(tobaccoMeta!.description).toContain("11 GCA Ch. 6");
    expect(tobaccoMeta!.description).toMatch(/21\+ only\.$/);
    expect(tobaccoMeta!.image).toBeNull();

    const tobaccoHtml = injectOgMetaIntoHtml(baseHtml, tobaccoMeta!);
    expect(tobaccoHtml).not.toContain('property="og:image"');
    expect(tobaccoHtml).not.toContain('name="twitter:image"');
    expect(tobaccoHtml).toContain("11 GCA Ch. 6");

    const eventMeta = resolveOgMetaForPath("/events/any-event-slug");
    expect(eventMeta).not.toBeNull();
    expect(eventMeta!.title).toBe("Events · Ambros Inc.");
    expect(eventMeta!.image).toBeNull();

    const eventHtml = injectOgMetaIntoHtml(baseHtml, eventMeta!);
    expect(eventHtml).not.toContain('property="og:image"');
    expect(eventHtml).not.toContain("21+");

    const brandMeta = resolveOgMetaForPath("/brands/island-lager");
    expect(brandMeta).not.toBeNull();
    expect(brandMeta!.title).toBe("Our brands · Ambros Inc.");
    expect(brandMeta!.image).toBeNull();
    expect(brandMeta!.description).not.toContain("21+");

    expect(resolveOgMetaForPath("/careers")).toBeNull();

    // Non-2xx responses (304 Not Modified, 404 Not Found) pass through untouched without throwing
    const notModifiedResponse = new Response(null, {
      status: 304,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    const returned304 = await ogMetaHandler(new Request(`${origin}/brands/island-lager`), {
      next: async () => notModifiedResponse,
    });
    expect(returned304).toBe(notModifiedResponse);
    expect(returned304.status).toBe(304);

    const notFoundResponse = new Response("<html><body>Not found</body></html>", {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    const returned404 = await ogMetaHandler(new Request(`${origin}/events/missing`), {
      next: async () => notFoundResponse,
    });
    expect(returned404).toBe(notFoundResponse);
    expect(returned404.status).toBe(404);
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
    expect(truck.textContent).toContain("AMBROS");

    // Guam Village Route Map renders alongside the road band
    expect(screen.getByTestId("guam-village-route-map")).toBeTruthy();

    // Card heading uses h4 when timeline headingLevel="h3"
    const activeCard = screen.getByTestId("heritage-active-card");
    expect(within(activeCard).getByRole("heading", { level: 4 }).textContent).toBe(
      "Synthetic Founding Stop",
    );

    const truckTrack = screen.getByTestId("heritage-truck-track");
    expect(truckTrack.getAttribute("data-active-index")).toBe("0");

    // Roving tabIndex on single semantic tablist
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.tabIndex).toBe(0);
    expect(tabs[1]?.tabIndex).toBe(-1);
    expect(tabs[2]?.tabIndex).toBe(-1);

    // Click Next button -> advances to stop 2 (50%)
    fireEvent.click(screen.getByRole("button", { name: "Next milestone" }));
    expect(screen.getByTestId("heritage-active-card").textContent).toMatch(/Island Hub B/i);
    expect(truckTrack.getAttribute("data-active-index")).toBe("1");
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("false");

    // Keyboard navigation updates active stop, roving tabIndex, AND moves DOM focus
    tabs[1]!.focus();
    fireEvent.keyDown(tabs[1]!, { key: "End" });
    expect(truckTrack.getAttribute("data-active-index")).toBe("2");
    expect(document.activeElement).toBe(tabs[2]);
    expect(tabs[2]?.tabIndex).toBe(0);
    expect(tabs[1]?.tabIndex).toBe(-1);

    fireEvent.keyDown(tabs[2]!, { key: "ArrowLeft" });
    expect(truckTrack.getAttribute("data-active-index")).toBe("1");
    expect(document.activeElement).toBe(tabs[1]);

    fireEvent.keyDown(tabs[1]!, { key: "Home" });
    expect(truckTrack.getAttribute("data-active-index")).toBe("0");
    expect(document.activeElement).toBe(tabs[0]);

    // Stops sit on the road itself; swiping the road drives to the next stop (touch only)
    const tablist = screen.getByRole("tablist", { name: "Heritage timeline stops" });
    expect(tablist.className).toContain("stops");
    for (const tab of tabs) {
      expect(tab.className).toContain("stop");
    }
    const roadView = screen.getByTestId("heritage-road-stage");
    fireEvent.pointerDown(roadView, { pointerId: 3, pointerType: "touch", clientX: 300 });
    fireEvent.pointerUp(roadView, { pointerId: 3, pointerType: "touch", clientX: 200 });
    expect(truckTrack.getAttribute("data-active-index")).toBe("1");
    fireEvent.pointerDown(roadView, { pointerId: 4, pointerType: "touch", clientX: 200 });
    fireEvent.pointerUp(roadView, { pointerId: 4, pointerType: "touch", clientX: 300 });
    expect(truckTrack.getAttribute("data-active-index")).toBe("0");

    // One combined panel per stop: facts and the route map share one surface
    const panel = screen.getByTestId("heritage-stop-panel");
    expect(within(panel).getByTestId("heritage-active-card")).toBeTruthy();
    expect(within(panel).getByTestId("guam-village-route-map")).toBeTruthy();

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
    expect(screen.getByTestId("heritage-truck-track").style.transition).toBe("none");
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
      <HeritageRoadTimeline
        apiBaseUrl="https://api.example.test"
        reducedMotionOverride={false}
        crestMedia={{}}
      />,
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
      <HeritageRoadTimeline apiBaseUrl="" reducedMotionOverride={false} crestMedia={{}} />,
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
      <HeritageRoadTimeline
        apiBaseUrl="https://api.example.test"
        reducedMotionOverride={false}
        crestMedia={{}}
      />,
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
      <HeritageRoadTimeline
        apiBaseUrl="https://api.example.test"
        reducedMotionOverride={false}
        crestMedia={{}}
      />,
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

  it("renders /careers with horizontal branch chips, PDF & Apply links, zero-openings empty state, and API error/Retry", async () => {
    const sampleJobs: PublicJobSummary[] = [
      {
        id: 1,
        slug: "synthetic-warehouse-associate-guam",
        title: "Synthetic Warehouse Associate (Guam)",
        department: "Warehouse & Logistics",
        employment_type: "full_time",
        location_label: "Harmon Industrial Park, Guam",
        summary: "Synthetic Guam warehouse fixture.",
        compensation_note: "Competitive hourly pay",
        published_at: "2026-12-09T00:00:00Z",
        closes_at: null,
        application_pdf_url:
          "/api/v1/public/jobs/synthetic-warehouse-associate-guam/application.pdf",
        has_external_pdf: false,
        branch: {
          id: 1,
          slug: "guam-hq",
          name: "Guam Headquarters",
          territory_code: "GU",
          timezone: "Pacific/Guam",
        },
      },
      {
        id: 2,
        slug: "synthetic-delivery-helper-saipan",
        title: "Synthetic Delivery Helper (Saipan)",
        department: "Island Delivery",
        employment_type: "full_time",
        location_label: "Lower Base, Saipan",
        summary: "Synthetic Saipan delivery fixture.",
        compensation_note: null,
        published_at: "2026-12-09T00:00:00Z",
        closes_at: null,
        application_pdf_url: "/api/v1/public/jobs/synthetic-delivery-helper-saipan/application.pdf",
        has_external_pdf: false,
        branch: {
          id: 2,
          slug: "saipan-marpac",
          name: "Saipan Branch",
          territory_code: "MP",
          timezone: "Pacific/Saipan",
        },
      },
    ];

    const { unmount } = renderAtRoute("/careers", {
      initialJobs: sampleJobs,
      apiBaseUrl: "https://api.example.test",
    });

    const filterGroup = screen.getByRole("group", { name: "Filter open positions by island" });
    expect(filterGroup.hasAttribute("data-scroll-row")).toBe(true);
    expect(screen.getByTestId("job-card-synthetic-warehouse-associate-guam")).toBeTruthy();
    expect(screen.getByTestId("job-card-synthetic-delivery-helper-saipan")).toBeTruthy();

    const pdfLink = screen.getByTestId("job-pdf-link-synthetic-warehouse-associate-guam");
    expect(pdfLink.getAttribute("href")).toBe(
      "https://api.example.test/api/v1/public/jobs/synthetic-warehouse-associate-guam/application.pdf",
    );

    // Filter by division/department horizontal chip row (UI-01, UX-05)
    const divisionGroup = screen.getByRole("group", { name: "Filter open positions by division" });
    expect(divisionGroup.hasAttribute("data-scroll-row")).toBe(true);
    fireEvent.click(within(divisionGroup).getByRole("button", { name: "Warehouse & Logistics" }));
    expect(screen.getByTestId("job-card-synthetic-warehouse-associate-guam")).toBeTruthy();
    expect(screen.queryByTestId("job-card-synthetic-delivery-helper-saipan")).toBeNull();
    fireEvent.click(within(divisionGroup).getByRole("button", { name: "All divisions" }));
    expect(screen.getByTestId("job-card-synthetic-delivery-helper-saipan")).toBeTruthy();

    // Filter to Saipan
    fireEvent.click(within(filterGroup).getByRole("button", { name: "Saipan" }));
    expect(screen.queryByTestId("job-card-synthetic-warehouse-associate-guam")).toBeNull();
    expect(screen.getByTestId("job-card-synthetic-delivery-helper-saipan")).toBeTruthy();

    // Filter to Palau -> calm zero-openings empty state
    fireEvent.click(within(filterGroup).getByRole("button", { name: "Palau" }));
    expect(screen.getByTestId("careers-empty-state")).toBeTruthy();
    unmount();

    // API failure shows calm error + Retry (ZERO hardcoded fallback jobs!)
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("careers-error-state")).toBeTruthy();
    });
    expect(
      within(screen.getByTestId("careers-error-state")).getByRole("button", { name: "Retry" }),
    ).toBeTruthy();
  });

  it("renders /careers/:slug/apply, submits online application, shows preview confirmation, and renders /privacy retention details", async () => {
    const sampleJob: PublicJobDetail = {
      id: 1,
      slug: "synthetic-warehouse-associate-guam",
      title: "Synthetic Warehouse Associate (Guam)",
      department: "Warehouse & Logistics",
      employment_type: "full_time",
      location_label: "Harmon Industrial Park, Guam",
      summary: "Synthetic Guam warehouse role.",
      responsibilities: "Stage shipments safely.",
      qualifications: "Team player.",
      compensation_note: "Competitive hourly pay",
      published_at: "2026-12-09T00:00:00Z",
      closes_at: null,
      application_pdf_url: "/api/v1/public/jobs/synthetic-warehouse-associate-guam/application.pdf",
      has_external_pdf: false,
      branch: {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
      effective_fields: [
        {
          key: "work_authorized",
          label: "Are you legally authorized to work in this territory?",
          field_type: "yes_no",
          required: true,
          section: "Eligibility",
        },
        {
          key: "preferred_shift",
          label: "Preferred Shift",
          field_type: "select",
          required: true,
          options: ["Day Shift", "Swing Shift"],
          section: "Availability",
        },
      ],
    };

    const lockedPreviewNotice =
      "This test site saved your application. Only a Shimizu Technology test inbox gets an email alert.";

    const fetchMock = vi.fn().mockResolvedValue({
      status: 201,
      ok: true,
      json: async () => ({
        application: {
          public_reference: "APP-20261209-ABC123",
          job_slug: sampleJob.slug,
          job_title: sampleJob.title,
          branch_name: sampleJob.branch.name,
          submitted_at: "2026-12-09T01:00:00Z",
          retain_until: "2027-12-09T01:00:00Z",
          preview_mode: true,
          confirmation_notice: lockedPreviewNotice,
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = renderAtRoute(`/careers/${sampleJob.slug}/apply`, {
      initialJob: sampleJob,
      apiBaseUrl: "https://api.example.test",
    });

    expect(screen.getByTestId("careers-preview-notice").textContent).toBe(
      "This is a test copy of the site. It saves your application here. Only a Shimizu Technology test inbox gets an email alert.",
    );
    expect(screen.queryByText(lockedPreviewNotice)).toBeNull();
    expect(screen.getByTestId("turnstile-container")).toBeTruthy();
    // Fields are visually grouped by section
    expect(screen.getByTestId("career-section-eligibility")).toBeTruthy();
    expect(screen.getByTestId("career-section-availability")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Applicant" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "applicant@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), {
      target: { value: "+1 (671) 000-0255" },
    });

    // Draft is persisted in sessionStorage and restored on remount
    expect(window.sessionStorage.getItem(`ambros_job_apply_draft_${sampleJob.slug}`)).toContain(
      "Synthetic Applicant",
    );
    unmount();

    const remounted = renderAtRoute(`/careers/${sampleJob.slug}/apply`, {
      initialJob: sampleJob,
      apiBaseUrl: "https://api.example.test",
    });
    expect((screen.getByLabelText(/Full name/i) as HTMLInputElement).value).toBe(
      "Synthetic Applicant",
    );
    expect((screen.getByLabelText(/Email address/i) as HTMLInputElement).value).toBe(
      "applicant@example.test",
    );

    const yesNoGroup = screen.getByRole("radiogroup", {
      name: /Are you legally authorized to work in this territory/i,
    });
    fireEvent.click(within(yesNoGroup).getByLabelText("Yes"));
    fireEvent.change(screen.getByLabelText(/Preferred Shift/i), {
      target: { value: "Day Shift" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Applicant privacy notice/i }));
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    await waitFor(() => {
      expect(screen.getByTestId("application-confirmation")).toBeTruthy();
    });
    expect(screen.getByTestId("application-public-reference").textContent).toBe(
      "APP-20261209-ABC123",
    );
    expect(screen.getByTestId("application-confirmation-notice").textContent).toBe(
      lockedPreviewNotice,
    );
    expect(screen.queryByTestId("careers-preview-notice")).toBeNull();
    expect(screen.getAllByText(/test inbox/i)).toHaveLength(1);
    // Draft is cleared on successful 201 submission
    expect(window.sessionStorage.getItem(`ambros_job_apply_draft_${sampleJob.slug}`)).toBeNull();
    remounted.unmount();

    // Verify /privacy explains the 12-month minimum retention and automatic deletion
    renderAtRoute("/privacy");
    expect(screen.getByText(/12 months after the latest applicable date/i)).toBeTruthy();
    expect(screen.getByText(/29 CFR 1602\.14/i)).toBeTruthy();
  });

  it("renders Cloudflare Turnstile widget when configured and resets single-use token after a failed submit", async () => {
    const sampleJob: PublicJobDetail = {
      id: 2,
      slug: "synthetic-turnstile-role",
      title: "Synthetic Turnstile Role",
      department: "Operations",
      employment_type: "full_time",
      location_label: "Harmon, Guam",
      summary: "Turnstile reset verification fixture.",
      responsibilities: null,
      qualifications: null,
      compensation_note: null,
      published_at: "2026-12-09T00:00:00Z",
      closes_at: null,
      application_pdf_url: "/api/v1/public/jobs/synthetic-turnstile-role/application.pdf",
      has_external_pdf: false,
      branch: {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
      effective_fields: [],
    };

    let capturedCallback: ((token: string) => void) | null = null;
    const renderSpy = vi.fn().mockImplementation((_el, opts) => {
      capturedCallback = opts.callback;
      return "widget-123";
    });
    const resetSpy = vi.fn();
    const removeSpy = vi.fn();
    window.turnstile = {
      render: renderSpy,
      reset: resetSpy,
      remove: removeSpy,
    };

    const fetchMock = vi.fn().mockResolvedValue({
      status: 422,
      ok: false,
      json: async () => ({
        error: "validation_failed",
        code: "validation_failed",
        message: "Applicant email is invalid.",
        details: { applicant_email: ["is invalid"] },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = renderAtRoute(`/careers/${sampleJob.slug}/apply`, {
      initialJob: sampleJob,
      apiBaseUrl: "https://api.example.test",
      turnstileSiteKeyOverride: "0x4AAAAAAA_synthetic_site_key",
    });

    await waitFor(() => {
      expect(renderSpy).toHaveBeenCalledTimes(1);
      expect(renderSpy.mock.calls[0]?.[1].action).toBe("job_application");
    });
    expect(capturedCallback).toBeTruthy();
    capturedCallback!("single-use-turnstile-token");

    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Synthetic Applicant" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      // Valid on the client; the (mocked) API still rejects it with a 422.
      target: { value: "applicant@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Phone number/i), {
      target: { value: "+1 (671) 000-0255" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Applicant privacy notice/i }));
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));

    await waitFor(() => {
      expect(screen.getByTestId("application-submit-error")).toBeTruthy();
    });
    expect(resetSpy).toHaveBeenCalledWith("widget-123");

    // Second submit without re-solving Turnstile sends NO stale single-use token
    fireEvent.click(screen.getByRole("button", { name: /Submit Application/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}")) as Record<
      string,
      unknown
    >;
    expect(secondBody.turnstile_token).toBeUndefined();

    unmount();
    expect(removeSpy).toHaveBeenCalledWith("widget-123");
  });

  it("renders live open jobs and calm empty state on /oceania/:slug branch hubs", () => {
    const guamJob: PublicJobSummary = {
      id: 10,
      slug: "guam-hub-role",
      title: "Guam Hub Forklift Operator",
      department: "Warehouse",
      employment_type: "full_time",
      location_label: "Harmon, Guam",
      summary: "Operate warehouse forklifts safely.",
      compensation_note: null,
      published_at: "2026-12-09T00:00:00Z",
      closes_at: null,
      application_pdf_url: "/api/v1/public/jobs/guam-hub-role/application.pdf",
      has_external_pdf: false,
      branch: {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
    };

    const { unmount } = renderAtRoute("/oceania/guam-hq", {
      initialBranch: FIXTURE_BRANCHES[0],
      initialBranchJobs: [guamJob],
    });
    expect(screen.getByTestId("branch-job-card-guam-hub-role")).toBeTruthy();
    unmount();

    renderAtRoute("/oceania/palau-shimbros", {
      initialBranch: FIXTURE_BRANCHES[2],
      initialBranchJobs: [],
    });
    expect(screen.getByTestId("branch-jobs-empty")).toBeTruthy();
  });

  it("dynamically loads Cloudflare Turnstile, forwards callback token, and resets widget after failed submit and Submit another inquiry", async () => {
    const win = window as Window & {
      turnstile?: {
        render: ReturnType<typeof vi.fn>;
        reset: ReturnType<typeof vi.fn>;
        remove: ReturnType<typeof vi.fn>;
      };
    };

    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "synthetic-site-key-123");
    delete win.turnstile;
    document.querySelectorAll(`script[src="${TURNSTILE_SCRIPT_URL}"]`).forEach((el) => el.remove());

    const capturedOptionsList: TurnstileRenderOptions[] = [];
    const turnstileMock = {
      render: vi.fn((_el: HTMLElement, opts: TurnstileRenderOptions) => {
        capturedOptionsList.push(opts);
        return "widget-ambros-1";
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({
          error: "turnstile_failed",
          code: "turnstile_verification_failed",
          message: "Verification check failed. Please retry.",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          public_reference: "INQ-20261209-TRN999",
          kind: "general",
          assigned_team: "island_desk",
          assigned_team_label: "Island Desk",
          branch_slug: "guam-hq",
          branch_name: "Guam Headquarters",
          is_individual_team_request: false,
          preview_mode: true,
          confirmation_message:
            "This test site saved your message. Only a Shimizu Technology test inbox gets an email alert.",
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={["/contact?door=general&branch=guam-hq"]}>
          <AmbrosAppRoutes
            skipRemoteFetch
            apiBaseUrl="https://api.example.test"
            initialBranches={FIXTURE_BRANCHES}
          />
        </MemoryRouter>,
      );

      // Script tag injected dynamically when VITE_TURNSTILE_SITE_KEY is set and window.turnstile is absent
      const injectedScript = document.querySelector<HTMLScriptElement>(
        `script[src="${TURNSTILE_SCRIPT_URL}"]`,
      );
      expect(injectedScript).toBeTruthy();
      expect(injectedScript?.async).toBe(true);
      expect(injectedScript?.defer).toBe(true);

      // Simulate Cloudflare script finishing load
      win.turnstile = turnstileMock;
      fireEvent.load(injectedScript!);

      await waitFor(() => {
        expect(turnstileMock.render).toHaveBeenCalledTimes(1);
      });
      const capturedOptions = capturedOptionsList[0];
      expect(capturedOptions?.action).toBe("inquiry");
      expect(capturedOptions?.sitekey).toBe("synthetic-site-key-123");

      // Trigger token callback from Turnstile widget
      act(() => {
        capturedOptions!.callback("single-use-token-1");
      });

      fireEvent.change(screen.getByLabelText(/Your Name/i), {
        target: { value: "Synthetic Turnstile Caller" },
      });
      fireEvent.change(screen.getByLabelText(/Email address/i), {
        target: { value: "turnstile@example.test" },
      });
      fireEvent.change(screen.getByLabelText(/How Can We Help/i), {
        target: { value: "Testing Turnstile single-use token reset." },
      });

      // 1st submit fails (422) -> must send token, then reset widget and clear single-use token
      fireEvent.click(screen.getByTestId("inquiry-submit-btn"));

      await waitFor(() => {
        expect(screen.getByTestId("inquiry-form-error").textContent).toMatch(
          /Verification check failed/i,
        );
      });
      const firstBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
      expect(firstBody.turnstile_token).toBe("single-use-token-1");
      expect(turnstileMock.reset).toHaveBeenCalledTimes(1);
      expect(turnstileMock.reset).toHaveBeenCalledWith("widget-ambros-1");

      // Issue a fresh single-use token and submit again -> 201 confirmation
      act(() => {
        capturedOptions!.callback("single-use-token-2");
      });
      fireEvent.click(screen.getByTestId("inquiry-submit-btn"));

      await waitFor(() => {
        expect(screen.getByTestId("inquiry-confirmation")).toBeTruthy();
      });
      const secondBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
      expect(secondBody.turnstile_token).toBe("single-use-token-2");

      // Click "Submit another inquiry" -> must call reset(widgetId) again so token is never reused
      fireEvent.click(screen.getByRole("button", { name: /Submit another inquiry/i }));
      expect(turnstileMock.reset).toHaveBeenCalledTimes(2);
      expect(turnstileMock.reset).toHaveBeenLastCalledWith("widget-ambros-1");

      unmount();
      expect(turnstileMock.remove).toHaveBeenCalledWith("widget-ambros-1");
    } finally {
      delete win.turnstile;
      window.sessionStorage.clear();
      document
        .querySelectorAll(`script[src="${TURNSTILE_SCRIPT_URL}"]`)
        .forEach((el) => el.remove());
      vi.unstubAllEnvs();
    }
  });

  it("asks for a blocked check script again when a send fails, then draws the check", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "synthetic-site-key-123");
    const scripts = () => [
      ...document.querySelectorAll<HTMLScriptElement>('script[src*="challenges.cloudflare.com"]'),
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        error: "turnstile_failed",
        code: "turnstile_verification_failed",
        message: "Verification check failed. Please retry.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(
        <MemoryRouter initialEntries={["/contact?door=general&branch=guam-hq"]}>
          <AmbrosAppRoutes
            skipRemoteFetch
            apiBaseUrl="https://api.example.test"
            initialBranches={FIXTURE_BRANCHES}
          />
        </MemoryRouter>,
      );
      expect(scripts()).toHaveLength(1);
      const blocked = scripts()[0]!;
      // An ad blocker refuses it.
      await act(async () => {
        fireEvent.error(blocked);
      });

      fireEvent.change(screen.getByLabelText(/Your Name/i), {
        target: { value: "Synthetic Blocked Caller" },
      });
      fireEvent.change(screen.getByLabelText(/Email address/i), {
        target: { value: "blocked@example.test" },
      });
      fireEvent.change(screen.getByLabelText(/How Can We Help/i), {
        target: { value: "Testing a blocked check script." },
      });
      fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
      await screen.findByTestId("inquiry-form-error");

      // Trying again asks for the script afresh instead of waiting on the refused one.
      await waitFor(() => expect(scripts()).toHaveLength(1));
      const again = scripts()[0]!;
      expect(again).not.toBe(blocked);
      expect(again.src).not.toBe(blocked.src);
      const render2 = vi.fn<(el: HTMLElement, opts: TurnstileRenderOptions) => string>(
        () => "widget-after-retry",
      );
      window.turnstile = { render: render2, reset: vi.fn(), remove: vi.fn() };
      await act(async () => {
        fireEvent.load(again);
      });
      expect(render2).toHaveBeenCalledTimes(1);
      // The redrawn check is still the inquiry form's, so its token is scoped to it.
      expect(render2.mock.calls[0]![1]).toMatchObject({
        sitekey: "synthetic-site-key-123",
        action: "inquiry",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("redirects /current-guam externally via window.location.replace and provides a manual fallback link", () => {
    const replaceSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, replace: replaceSpy },
    });

    try {
      render(
        <MemoryRouter initialEntries={["/current-guam"]}>
          <AmbrosAppRoutes
            skipRemoteFetch
            currentGuamUrlOverride="https://current.shimizu-technology.com"
          />
        </MemoryRouter>,
      );

      expect(replaceSpy).toHaveBeenCalledTimes(1);
      expect(replaceSpy).toHaveBeenCalledWith("https://current.shimizu-technology.com");

      const fallbackLink = screen.getByRole("link", { name: /^Open Current Guam$/i });
      expect(fallbackLink.getAttribute("href")).toBe("https://current.shimizu-technology.com");
      expect(fallbackLink.getAttribute("target")).toBe("_blank");
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("ThenNowSplit updates slider value when dragging directly from the divider knob", () => {
    render(
      <ThenNowSplit
        thenLabel="1960s"
        nowLabel="Today"
        thenMedia={{ url: "https://media.example.test/then.jpg", alt_text: "Synthetic then" }}
        nowMedia={{ url: "https://media.example.test/now.jpg", alt_text: "Synthetic now" }}
        reducedMotionOverride={false}
      />,
    );

    const sliderKnob = screen.getByRole("slider", { name: /Compare 1960s and Today/i });
    const stage = sliderKnob.closest(".ambros-compare") as HTMLDivElement;
    expect(stage).toBeTruthy();

    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 300,
      width: 400,
      height: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    expect(sliderKnob.getAttribute("aria-valuenow")).toBe("50");

    fireEvent.pointerDown(sliderKnob, { pointerId: 7, clientX: 200 });
    fireEvent.pointerMove(stage, { pointerId: 7, clientX: 300 });
    fireEvent.pointerUp(stage, { pointerId: 7, clientX: 300 });

    expect(sliderKnob.getAttribute("aria-valuenow")).toBe("75");
  });

  it("does not use the founding year as a fallback community metric", () => {
    render(
      <MemoryRouter>
        <CommunityImpactSection
          skipRemoteFetch
          initialInitiatives={[
            {
              id: 1,
              slug: "school-project",
              title: "School project",
              metric_highlight: null,
              body: "School supplies.",
              sort_order: 1,
              media: null,
            },
          ]}
        />
      </MemoryRouter>,
    );
    const plate = screen.getByTestId("impact-plate");
    expect(plate.textContent).toContain("School project");
    expect(plate.textContent).not.toContain("1949");
  });

  it("dates the partnership total, omits the giving duration and captions the actual photo", () => {
    const { rerender } = render(
      <MemoryRouter>
        <CommunityImpactSection skipRemoteFetch />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("community-card-typhoon-emergency-relief").textContent).toContain(
      "In 2023",
    );
    expect(screen.getByTestId("community-card-irecycle-guam").textContent).toContain(
      "across the partnership by 2016",
    );
    expect(
      screen.getByTestId("community-card-veteran-community-support").textContent,
    ).not.toContain("75+");
    expect(screen.getByTestId("community-card-veteran-community-support").textContent).toContain(
      "veterans a discount on boat entry",
    );
    expect(screen.getByTestId("community-card-veteran-community-support").textContent).toContain(
      "In 2025",
    );
    rerender(
      <MemoryRouter>
        <CommunityImpactSection
          key="photo"
          skipRemoteFetch
          initialInitiatives={[
            {
              id: 1,
              slug: "water",
              title: "Water relief",
              metric_highlight: null,
              body: "Water delivery.",
              sort_order: 1,
              media: {
                id: 1,
                object_key: "synthetic.jpg",
                url: "https://example.test/synthetic.jpg",
                alt_text: "A meal delivery.",
                license_status: "licensed",
                usage_scope: "open_corporate",
              },
            },
          ]}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByTestId("community-card-water").querySelector("figcaption")?.textContent,
    ).toBe("A meal delivery.");
    expect(
      screen.getByTestId("community-card-water").querySelector("img")?.getAttribute("alt"),
    ).toBe("");
  });

  it("CommunityImpactSection derives fallback ImpactPlate metric and label from edited CMS metric_highlight", () => {
    render(
      <MemoryRouter>
        <CommunityImpactSection
          skipRemoteFetch
          initialInitiatives={[
            {
              id: 1,
              slug: "typhoon-emergency-relief",
              title: "Emergency Water Relief",
              metric_highlight: "250,000+ Water Cans Distributed",
              body: "Updated typhoon relief response.",
              sort_order: 10,
              media: null,
            },
            {
              id: 2,
              slug: "veteran-youth-heritage",
              title: "Island Heritage",
              metric_highlight: "80+ Years of Island Stewardship",
              body: "Updated community investment copy.",
              sort_order: 20,
              media: null,
            },
          ]}
        />
      </MemoryRouter>,
    );

    const waterCard = screen.getByTestId("community-card-typhoon-emergency-relief");
    expect(waterCard.textContent).toContain("250,000+");
    expect(waterCard.textContent).toContain("Water Cans Distributed");
    expect(waterCard.textContent).not.toContain("100,000+");

    const veteranCard = screen.getByTestId("community-card-veteran-youth-heritage");
    expect(veteranCard.textContent).toContain("80+");
    expect(veteranCard.textContent).toContain("Years of Island Stewardship");
    expect(veteranCard.textContent).not.toContain("75+");
  });

  it("GuamVillageRouteMap draws the export routes for a stop marked Micronesia and leaves a stop with no map place neutral", () => {
    const yapPlain = {
      id: 1,
      era_slug: "1977-yap-expansion",
      year_label: "1977",
      title: "Yap Export Lane",
      stop_location: "Yap",
      body: "Micronesia consolidation begins.",
      sort_order: 10,
      media: null,
      map_stop: "micronesia" as const,
    };
    const yapFsm = { ...yapPlain, id: 2, stop_location: "Yap, FSM" };
    // Words the old guess would have mapped to Harmon: with no place chosen, nothing lights up.
    const unknownStop = {
      id: 3,
      era_slug: "2014-harmon-outpost",
      year_label: "2028",
      title: "Unmapped Milestone",
      stop_location: "Pacific Atoll",
      body: "Custom CMS milestone.",
      sort_order: 20,
      media: null,
    };

    const { rerender } = render(
      <GuamVillageRouteMap
        milestones={[yapPlain]}
        activeMilestone={yapPlain}
        onSelectMilestone={vi.fn()}
        prefersReduced
      />,
    );

    let mapEl = screen.getByTestId("guam-village-route-map");
    expect(mapEl.getAttribute("data-active-oceania")).toBe("micronesia");
    expect(mapEl.getAttribute("data-guam-progress-index")).toBe("2");

    rerender(
      <GuamVillageRouteMap
        milestones={[yapFsm]}
        activeMilestone={yapFsm}
        onSelectMilestone={vi.fn()}
        prefersReduced
      />,
    );
    mapEl = screen.getByTestId("guam-village-route-map");
    expect(mapEl.getAttribute("data-active-oceania")).toBe("micronesia");
    expect(mapEl.getAttribute("data-guam-progress-index")).toBe("2");

    rerender(
      <GuamVillageRouteMap
        milestones={[unknownStop]}
        activeMilestone={unknownStop}
        onSelectMilestone={vi.fn()}
        prefersReduced
      />,
    );
    mapEl = screen.getByTestId("guam-village-route-map");
    expect(mapEl.getAttribute("data-active-guam-stop")).toBe("none");
    expect(mapEl.getAttribute("data-active-oceania")).toBe("none");
    expect(mapEl.getAttribute("data-guam-progress-index")).toBe("-1");
  });

  it("About page shows the founder portrait staff picked on the Homepage screen, with one milestones request and stop selection that never resets", async () => {
    let milestoneFetchCount = 0;
    const mockMilestones = [
      {
        id: 1,
        era_slug: "1949-guam-founding",
        year_label: "1949",
        title: "Founded in East Hagåtña",
        stop_location: "East Hagåtña, Guam",
        body: "First 500-case shipment.",
        sort_order: 10,
        media: {
          id: 99,
          object_key: "poc-v1/ambros-archive/ambrosio-t-shimizu.jpg",
          url: "https://media.example.test/milestone-print.jpg",
          alt_text: "Portrait of Ambrosio T. Shimizu",
          usage_scope: "open_editorial",
        },
      },
      {
        id: 2,
        era_slug: "1950-asan-home",
        year_label: "1950",
        title: "Relocated to Asan",
        stop_location: "Asan, Guam",
        body: "Second warehouse stop.",
        sort_order: 20,
        media: null,
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/site_settings")) {
          return {
            ok: true,
            json: async () => ({
              site_settings: {
                ...DEFAULT_SITE_SETTINGS,
                founder_media: {
                  id: 7,
                  object_key: "poc-v1/ambros-archive/synthetic-founder.jpg",
                  url: "https://media.example.test/ambrosio.jpg",
                  alt_text: "Synthetic founder portrait",
                  license_status: "licensed",
                  usage_scope: "archival_corporate",
                },
              },
            }),
          };
        }
        if (url.includes("/announcements")) {
          return { ok: true, json: async () => ({ announcements: [] }) };
        }
        if (url.includes("/history_milestones")) {
          milestoneFetchCount += 1;
          return { ok: true, json: async () => ({ history_milestones: mockMilestones }) };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );

    render(
      <MemoryRouter initialEntries={["/about"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" reducedMotionOverride />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /1950/i })).toBeTruthy();
    });

    // One request to /history_milestones (the road); the portrait comes from the site settings.
    expect(milestoneFetchCount).toBe(1);
    const founderImg = screen.getByAltText("Synthetic founder portrait");
    expect(document.getElementById("founder-story-heading")).toBeTruthy();
    expect(screen.getByText(/first 500 cases/)).toBeTruthy();
    expect(
      screen.getAllByTestId("award-plaque").some((node) => node.textContent?.includes("2008")),
    ).toBe(false);
    expect(screen.getAllByTestId("award-plaque").map((el) => el.textContent)).toEqual([
      expect.stringContaining("1984"),
      expect.stringContaining("1998"),
    ]);
    expect(founderImg.getAttribute("src")).toBe("https://media.example.test/ambrosio.jpg");

    // Selecting stop 2 stays on stop 2 without any secondary parent fetch resetting activeIndex
    const secondTab = screen.getByRole("tab", { name: /1950/i });
    fireEvent.click(secondTab);
    expect(secondTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("heritage-active-card").textContent).toContain("Relocated to Asan");
  });
});
