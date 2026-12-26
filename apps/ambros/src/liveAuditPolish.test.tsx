// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "./App";
import { preloadAllPages } from "./pages";
import { isPlaceholderBrandSummary, type PublicBrandCategory } from "./lib/brands";
import { formatEventSchedule } from "./lib/communityEvents";
import { formatBranchLocalClock, friendlyTimeZoneName } from "./lib/oceania";
import { formatPageTitle, SITE_TITLE } from "./lib/pageTitle";
import { DEFAULT_SITE_SETTINGS } from "./lib/siteSettings";

// p1.15: fixes from the Phase 1 live audit (issue #42).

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

// Pages load as chunks; with them in memory a route renders at once.
beforeAll(preloadAllPages);

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Not Found page", () => {
  it("keeps the address intact with break opportunities after punctuation", () => {
    const path = "/unknown/does-not-exist.html";
    renderAtRoute(path);
    const code = screen.getByTestId("not-found-page").querySelector("code")!;
    expect(code.textContent).toBe(path);
    expect([...code.querySelectorAll("wbr")].map((br) => br.previousSibling?.textContent)).toEqual([
      "/",
      "-",
      "-",
      ".",
    ]);
  });

  it("renders a real Not Found page for unknown URLs instead of the homepage", () => {
    renderAtRoute("/this-page-does-not-exist");
    expect(screen.getByTestId("not-found-page")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/couldn.t find/i);
    expect(screen.queryByText("Generations serving Micronesia.", { selector: "h1" })).toBeNull();
    expect(document.title).toBe("Page not found · Ambros Inc.");
    expect(document.head.querySelector('meta[name="robots"][data-not-found]')).not.toBeNull();
    const links = within(screen.getByRole("navigation", { name: "Pages you can visit" }))
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/", "/about", "/brands", "/careers", "/contact"]);
  });
});

describe("Unique page titles", () => {
  it("gives every route its own tab title", () => {
    const seen = new Map<string, string>();
    for (const route of [
      "/",
      "/about",
      "/brands",
      "/oceania",
      "/careers",
      "/community",
      "/events",
      "/contact",
      "/privacy",
      "/terms",
    ]) {
      cleanup();
      renderAtRoute(route);
      seen.set(route, document.title);
    }
    expect(seen.get("/")).toBe(SITE_TITLE);
    expect(seen.get("/careers")).toBe("Careers · Ambros Inc.");
    expect(new Set(seen.values()).size).toBe(seen.size);
  });

  it("formats page titles with the company name", () => {
    expect(formatPageTitle("Contact")).toBe("Contact · Ambros Inc.");
    expect(formatPageTitle("")).toBe(SITE_TITLE);
  });
});

describe("Plain-language labels", () => {
  const now = new Date("2026-12-09T04:15:00Z");

  it("names island time zones the way people say them", () => {
    expect(friendlyTimeZoneName("Pacific/Guam").short).toBe("ChST");
    expect(friendlyTimeZoneName("Pacific/Saipan").long).toBe("Chamorro Standard Time");
    expect(friendlyTimeZoneName("Pacific/Palau").short).toBe("Palau Time");
    expect(friendlyTimeZoneName("Pacific/Pago_Pago").short).toBe("SST");

    const clock = formatBranchLocalClock("Pacific/Saipan", now);
    expect(clock.timeText).toBe("2:15 PM ChST");
    expect(`${clock.timeText} ${clock.dateText} ${clock.zoneLong}`).not.toMatch(/GMT|Pacific\//);
  });

  it("shows event times with the friendly zone, never an IANA ID", () => {
    const text = formatEventSchedule("2027-01-23T20:00:00Z", null, "Pacific/Guam");
    expect(text).toMatch(/ChST$/);
    expect(text).not.toMatch(/Pacific/);
    // Multi-day ranges keep the zone too.
    const range = formatEventSchedule(
      "2027-01-23T20:00:00Z",
      "2027-01-25T20:00:00Z",
      "Pacific/Pago_Pago",
    );
    expect(range).toMatch(/ – .* SST$/);
  });

  it("drops the routed-desk jargon and the Oceania label on /contact", () => {
    renderAtRoute("/contact");
    const main = document.getElementById("main-content")!;
    expect(main.textContent).not.toMatch(/5-door|routed inquiry desk|Oceania/i);
  });

  it("gives About its own heading and keeps the brand line in the footer", () => {
    renderAtRoute("/about");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "From a tin shack in 1949 to four island companies.",
    );
    expect(document.querySelector(".foot-base")?.textContent).toContain(
      "Generations serving Micronesia.",
    );
  });

  // Slice W2: the footer's headquarters address and phone come from the Guam island record.
  it("shows the headquarters address and phone from the Guam island data, and nothing made up without it", () => {
    renderAtRoute("/about", {
      initialSettings: {
        ...DEFAULT_SITE_SETTINGS,
        headquarters: {
          name: "Synthetic Guam HQ",
          address: "Sample address, Harmon\nTamuning, Guam 96913",
          phone: "(671) 000-0100",
          map_url: null,
        },
      },
    });
    const hq = screen.getByTestId("footer-headquarters");
    expect(hq.textContent).toContain("Sample address, Harmon\nTamuning, Guam 96913");
    expect(within(hq).getByRole("link", { name: "(671) 000-0100" }).getAttribute("href")).toBe(
      "tel:+16710000100",
    );
    cleanup();

    renderAtRoute("/about");
    expect(screen.queryByTestId("footer-headquarters")).toBeNull();
  });
});

describe("Placeholder brand copy", () => {
  it("recognizes the seed bundle's stand-in summaries", () => {
    expect(
      isPlaceholderBrandSummary(
        "Distributed across Ambros Inc.'s Pacific network by The Wonderful Company. Contact our island sales desk for trade availability and case pack options.",
      ),
    ).toBe(true);
    expect(
      isPlaceholderBrandSummary(
        "Distributed across Ambros Inc.'s Pacific network by Synthetic Co.",
      ),
    ).toBe(true);
    expect(
      isPlaceholderBrandSummary("Huggies distributed by Ambros Inc. across Guam and Oceania."),
    ).toBe(true);
    expect(
      isPlaceholderBrandSummary(
        "Huggies distributed by Ambros Inc. in Guam, Saipan, Palau and American Samoa.",
      ),
    ).toBe(true);
    expect(isPlaceholderBrandSummary("Pure artesian water bottled at the source in Fiji.")).toBe(
      false,
    );
  });

  it("keeps real copy that only mentions the distribution phrase", () => {
    expect(
      isPlaceholderBrandSummary(
        "Premium artesian water distributed by Ambros Inc. in Guam. Bottled at source in Fiji.",
      ),
    ).toBe(false);
    expect(
      isPlaceholderBrandSummary(
        "Distributed across Ambros Inc.'s Pacific network by Synthetic Co. Cold-brewed in small batches.",
      ),
    ).toBe(false);
  });
});

describe("/brands chip row stability (UI-07)", () => {
  const categories: PublicBrandCategory[] = [
    {
      id: 1,
      slug: "non-alcoholic",
      name: "Non-Alcoholic Beverages",
      description: "Waters, teas and juices.",
      regulated_category: false,
      sort_order: 1,
      brand_count: 2,
    } as PublicBrandCategory,
    {
      id: 2,
      slug: "sweets-snacks",
      name: "Household & Family",
      description: "A much longer division note that would wrap onto several lines on a phone.",
      regulated_category: false,
      sort_order: 2,
      brand_count: 1,
    } as PublicBrandCategory,
  ];

  it("keeps the page heading and intro fixed when a division chip is tapped", () => {
    renderAtRoute("/brands", { initialBrandCategories: categories, initialBrands: [] });
    const intro = () => document.querySelector(".page-intro")?.textContent;
    const before = intro();
    const row = screen.getByTestId("brands-division-filters");
    fireEvent.click(within(row).getByRole("button", { name: /Household & Family/ }));
    expect(intro()).toBe(before);
    expect(screen.getByTestId("brands-division-note").textContent).toMatch(/much longer/);
  });
});

describe("Contact form errors", () => {
  it("names the fields above, marks them, and moves focus to the first one", async () => {
    renderAtRoute("/contact?door=general&branch=guam-hq");
    fireEvent.click(screen.getByTestId("inquiry-submit-btn"));

    const summary = screen.getByTestId("inquiry-form-error");
    expect(summary.textContent).toMatch(/Check these 3 fields above/);
    expect(summary.textContent).not.toMatch(/below/);
    // One live region: the alert itself, never nested inside an aria-live wrapper.
    expect(summary.getAttribute("role")).toBe("alert");
    expect(summary.closest("[aria-live]")).toBeNull();
    expect(summary.querySelector("[aria-live], [role='alert']")).toBeNull();
    const name = screen.getByLabelText(/Your Name/i);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(name.getAttribute("aria-describedby")!)).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(name));

    fireEvent.click(within(summary).getByRole("button", { name: "Your message" }));
    expect(document.activeElement).toBe(screen.getByLabelText(/How can we help/i));
  });
});
