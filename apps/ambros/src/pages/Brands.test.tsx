// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AMBROS_AGE_GATE_CONFIG, clearAgeGateCookie } from "@ambros/age-gate";
import { AmbrosAppRoutes } from "../App";
import type { PublicBrandCategory, PublicBrandItem } from "../lib/brands";
import type { PublicBranch } from "../lib/oceania";

const SAMPLE_CATEGORIES: PublicBrandCategory[] = [
  {
    id: 1,
    slug: "beer",
    name: "Beer & Malt Beverages",
    description: "Regulated 21+ malt portfolio.",
    regulated_category: true,
    sort_order: 10,
    brand_count: 1,
  },
  {
    id: 2,
    slug: "wine",
    name: "Wine & Champagne",
    description: "Regulated 21+ wine portfolio.",
    regulated_category: true,
    sort_order: 20,
    brand_count: 0,
  },
  {
    id: 3,
    slug: "liquor",
    name: "Spirits & Liquor",
    description: "Regulated 21+ spirits portfolio.",
    regulated_category: true,
    sort_order: 30,
    brand_count: 0,
  },
  {
    id: 4,
    slug: "non-alcoholic",
    name: "Non-Alcoholic Beverages",
    description: "Refreshment and 21+-gated NA extensions.",
    regulated_category: false,
    sort_order: 40,
    brand_count: 2,
  },
  {
    id: 5,
    slug: "sweets-snacks",
    name: "Sweets & Snacks",
    description: "Snacks and pantry items.",
    regulated_category: false,
    sort_order: 50,
    brand_count: 1,
  },
  {
    id: 6,
    slug: "tobacco",
    name: "Tobacco (Corporate 21+)",
    description: "Text-only corporate directory.",
    regulated_category: true,
    sort_order: 60,
    brand_count: 1,
  },
  {
    id: 7,
    slug: "specialty-other",
    name: "Specialty, Household & Industrial",
    description: "Household and commercial goods.",
    regulated_category: false,
    sort_order: 70,
    brand_count: 0,
  },
];

const SAMPLE_BRANDS: PublicBrandItem[] = [
  {
    id: 101,
    slug: "synthetic-beer-01",
    name: "Synthetic Island Lager",
    category_slug: "beer",
    category_name: "Beer & Malt Beverages",
    age_gate_21: true,
    is_tobacco_corporate_only: false,
    is_new_arrival: true,
    territory_slugs: ["guam-hq", "saipan-marpac"],
    service_market_ids: [],
    featured: true,
    sort_order: 10,
  },
  {
    id: 102,
    slug: "synthetic-na-open-01",
    name: "Synthetic Island Tea",
    supplier_name: "Synthetic Refreshment Co.",
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    summary: "Open refreshment tea for all ages.",
    age_gate_21: false,
    is_tobacco_corporate_only: false,
    logo_media: {
      id: 10,
      object_key: "brands/open-tea.jpg",
      url: "https://media.shimizu-technology.com/brands/open-tea.jpg",
      alt_text: "Synthetic Island Tea mark",
      license_status: "ambros_official",
      usage_scope: "open_corporate",
    },
    is_new_arrival: true,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    featured: true,
    sort_order: 20,
  },
  {
    id: 103,
    slug: "synthetic-na-beer-01",
    name: "Synthetic Lager Zero",
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    age_gate_21: true,
    is_tobacco_corporate_only: false,
    is_new_arrival: false,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    featured: false,
    sort_order: 30,
  },
  {
    id: 104,
    slug: null,
    name: "Synthetic Tobacco Manufacturer Group",
    corporate_name: "Synthetic Tobacco Manufacturer Group",
    supplier_name: "Synthetic Tobacco Manufacturer Group",
    category_slug: "tobacco",
    category_name: "Tobacco (Corporate 21+)",
    age_gate_21: true,
    is_tobacco_corporate_only: true,
    statutory_notice:
      "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).",
    is_new_arrival: false,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    featured: false,
    sort_order: 40,
  },
];

const SAMPLE_GUAM_BRANCH: PublicBranch = {
  id: 1,
  slug: "guam-hq",
  name: "Guam Headquarters",
  territory_code: "GU",
  timezone: "Pacific/Guam",
  address: "100 Synthetic Industrial Way, Harmon, GU",
  map_url: "https://maps.google.com/?q=Guam",
  phone: "+1-671-000-0000",
  contact_email: "guam-desk@example.test",
  hours_json: { warehouse: [{ days: "Mon-Fri", hours: "8:00 AM - 5:00 PM" }] },
  external_consumer_url: null,
  external_consumer_label: null,
  crest_media: null,
  hero_media: null,
  description: "Guam headquarters fixture.",
  sort_order: 1,
  service_markets: [],
  announcements: [],
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-probe">{`${location.pathname}${location.search}`}</output>;
}

function setupAppRoot(): HTMLDivElement {
  const existing = document.getElementById("app");
  if (existing) existing.remove();
  const root = document.createElement("div");
  root.id = "app";
  document.body.appendChild(root);
  return root;
}

describe("Ambros Brand Portfolio, 21+ Gating, Tobacco Compliance & Territory Brands", () => {
  beforeEach(() => {
    clearAgeGateCookie({ cookieName: AMBROS_AGE_GATE_CONFIG.cookieName });
    delete document.documentElement.dataset.age;
    document.getElementById("age-gate")?.remove();
    setupAppRoot();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    clearAgeGateCookie({ cookieName: AMBROS_AGE_GATE_CONFIG.cookieName });
    delete document.documentElement.dataset.age;
    document.getElementById("age-gate")?.remove();
    document.getElementById("app")?.remove();
  });

  it("renders single-row scroll chips (UI-01), persists URL params (UX-05), excludes tobacco from search, never pops gate mid-keystroke, and opens #age-gate in place on gated brand tap", async () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;

    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <LocationProbe />
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrandCategories={SAMPLE_CATEGORIES}
          initialBrands={SAMPLE_BRANDS}
        />
      </MemoryRouter>,
      { container: appRoot },
    );

    // Single-row horizontal scroll filter bars (UI-01)
    const scrollRows = document.querySelectorAll("[data-scroll-row]");
    expect(scrollRows.length).toBeGreaterThanOrEqual(2);
    for (const row of scrollRows) {
      expect(row.className).toContain("flex-nowrap");
    }

    // Tobacco is excluded from open directory & search
    expect(screen.queryByText("Synthetic Tobacco Manufacturer Group")).toBeNull();

    // Typing "Synthetic" updates URL search param `q`, never opens #age-gate mid-keystroke
    const searchInput = screen.getByLabelText(/Search brands/i);
    fireEvent.change(searchInput, { target: { value: "Synthetic" } });
    expect(document.getElementById("age-gate")).toBeNull();
    expect(screen.getByTestId("location-probe").textContent).toContain("q=Synthetic");
    expect(screen.queryByText("Synthetic Tobacco Manufacturer Group")).toBeNull();

    // Toggle New Arrivals + Territory filter persists in URL (UX-05)
    fireEvent.click(screen.getByRole("button", { name: "New arrivals" }));
    fireEvent.click(screen.getByRole("button", { name: "Saipan" }));
    expect(screen.getByTestId("location-probe").textContent).toContain("new=1");
    expect(screen.getByTestId("location-probe").textContent).toContain("territory=saipan-marpac");

    // Gated beer row renders text-only "21+ — Verify age to view" with ZERO <img> tags
    const gatedCard = screen.getByTestId("brand-card-gated-synthetic-beer-01");
    expect(gatedCard.querySelectorAll("img").length).toBe(0);
    expect(gatedCard.textContent).toContain("21+ — Verify age to view");

    // Clear territory to inspect open brand card too
    fireEvent.click(screen.getByRole("button", { name: "All islands" }));
    const openCard = screen.getByTestId("brand-card-synthetic-na-open-01");
    expect(openCard.querySelectorAll("img").length).toBe(1);
    expect(openCard.textContent).toContain("Open refreshment tea for all ages.");

    // Explicit tap on gated brand opens #age-gate in place and marks #app inert
    fireEvent.click(gatedCard.querySelector("button") as HTMLButtonElement);
    await waitFor(() => {
      expect(document.getElementById("age-gate")).not.toBeNull();
      expect(appRoot.hasAttribute("inert")).toBe(true);
    });
  });

  it("shows the empty state when unfiltered browsing has no divisions or brands", () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <AmbrosAppRoutes skipRemoteFetch initialBrandCategories={[]} initialBrands={[]} />
      </MemoryRouter>,
      { container: appRoot },
    );
    expect(screen.getByTestId("brands-empty-state")).toBeTruthy();
  });

  it("shows calm error state + Retry when API fails (zero hardcoded fallback arrays)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network offline"));

    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("brands-error-state")).toBeTruthy();
    });
    expect(screen.getAllByRole("button", { name: "Retry" }).length).toBeGreaterThanOrEqual(1);
  });

  it("gates /brands/tobacco until verified, then renders plain-text corporate names + Guam 11 GCA Ch. 6 notice with zero images and zero og:image", async () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;

    render(
      <MemoryRouter initialEntries={["/brands/tobacco"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrands={SAMPLE_BRANDS.filter((b) => b.is_tobacco_corporate_only)}
        />
      </MemoryRouter>,
      { container: appRoot },
    );

    // Starts gated behind #age-gate with #app inert
    await waitFor(() => {
      expect(document.getElementById("age-gate")).not.toBeNull();
      expect(appRoot.hasAttribute("inert")).toBe(true);
    });
    expect(screen.queryByTestId("tobacco-corporate-page")).toBeNull();

    // Pass age gate with valid 21+ DOB
    const month = document.getElementById("ag-month") as HTMLInputElement;
    const day = document.getElementById("ag-day") as HTMLInputElement;
    const year = document.getElementById("ag-year") as HTMLInputElement;
    const form = document.getElementById("ag-form") as HTMLFormElement;

    month.value = "01";
    day.value = "15";
    year.value = "1985";
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByTestId("tobacco-corporate-page")).toBeTruthy();
    });

    const tobaccoPage = screen.getByTestId("tobacco-corporate-page");
    expect(tobaccoPage.querySelectorAll("img").length).toBe(0);
    expect(screen.getByTestId("tobacco-statutory-notice").textContent).toContain("11 GCA Ch. 6");
    expect(screen.getByTestId("tobacco-manufacturers-list").textContent).toContain(
      "Synthetic Tobacco Manufacturer Group",
    );
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
    expect(
      document.head.querySelector('meta[property="og:description"]')?.getAttribute("content"),
    ).toMatch(/21\+ only\.$/);
  });

  it("starts un-prerendered /brands/:slug gated while loading, unlocks automatically for open brands, and stays gated + restores OG tags for 21+ brands", async () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;
    const originalTitle = "Ambros Initial Title";
    document.title = originalTitle;

    let resolveOpenFetch: (value: Response) => void = () => {};
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/api/v1/public/brands/brand-open-new")) {
        return new Promise<Response>((resolve) => {
          resolveOpenFetch = resolve;
        });
      }
      if (url.includes("/api/v1/public/brands/brand-gated-new")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              brand: {
                id: 501,
                slug: "brand-gated-new",
                name: "Newly Added Gated Lager",
                category_slug: "beer",
                category_name: "Beer & Malt Beverages",
                summary: "Gated lager detail copy.",
                age_gate_21: true,
                is_tobacco_corporate_only: false,
                is_new_arrival: true,
                territory_slugs: ["guam-hq"],
                service_market_ids: [],
                featured: false,
                sort_order: 10,
              },
              og: {
                title: "Newly Added Gated Lager · Ambros Inc.",
                description: "21+ · Enjoy responsibly. Brand details intended for adults 21+ only.",
                image_url: null,
                og_title: "Newly Added Gated Lager · Ambros Inc.",
                og_description:
                  "21+ · Enjoy responsibly. Brand details intended for adults 21+ only.",
                og_image: null,
                age_restricted: true,
              },
              territories: [
                { id: 1, slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU" },
              ],
              service_markets: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    // 1. Open brand starts gated while loading, then unlocks cleanly once API confirms age_gate_21: false
    const { unmount: unmountOpen } = render(
      <MemoryRouter initialEntries={["/brands/brand-open-new"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
      { container: appRoot },
    );

    await waitFor(() => {
      expect(document.getElementById("age-gate")).not.toBeNull();
      expect(appRoot.hasAttribute("inert")).toBe(true);
    });

    resolveOpenFetch(
      new Response(
        JSON.stringify({
          brand: {
            id: 500,
            slug: "brand-open-new",
            name: "Newly Added Open Tea",
            category_slug: "non-alcoholic",
            category_name: "Non-Alcoholic Beverages",
            summary: "Open tea copy.",
            age_gate_21: false,
            is_tobacco_corporate_only: false,
            is_new_arrival: true,
            territory_slugs: ["guam-hq"],
            service_market_ids: [],
            featured: false,
            sort_order: 10,
          },
          og: {
            title: "Newly Added Open Tea · Ambros Inc.",
            description: "Open tea copy.",
            image_url: null,
            og_title: "Newly Added Open Tea · Ambros Inc.",
            og_description: "Open tea copy.",
            og_image: null,
            age_restricted: false,
          },
          territories: [],
          service_markets: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await waitFor(() => {
      expect(screen.getByTestId("brand-detail-content")).toBeTruthy();
      expect(document.getElementById("age-gate")).toBeNull();
      expect(appRoot.hasAttribute("inert")).toBe(false);
    });
    expect(document.title).toBe("Newly Added Open Tea · Ambros Inc.");

    unmountOpen();
    expect(document.title).toBe(originalTitle);

    // 2. Gated brand stays gated until DOB verified, and sets compliant "21+ · Enjoy responsibly" OG copy
    const appRootGated = setupAppRoot();
    const { unmount: unmountGated } = render(
      <MemoryRouter initialEntries={["/brands/brand-gated-new"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
      { container: appRootGated },
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
      expect(
        document.head.querySelector('meta[property="og:description"]')?.getAttribute("content"),
      ).toContain("21+ · Enjoy responsibly");
      expect(
        document.head.querySelector('meta[property="og:image"]')?.getAttribute("content"),
      ).toMatch(/\/og-21-plus\.png$/);
    });
    expect(document.getElementById("age-gate")).not.toBeNull();
    expect(screen.queryByTestId("brand-detail-content")).toBeNull();

    unmountGated();
    expect(document.title).toBe(originalTitle);
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
  });

  it("renders territory-tagged brands cleanly on /oceania/:slug branch hubs (gated text-only vs open cards)", () => {
    render(
      <MemoryRouter initialEntries={["/oceania/guam-hq"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBranch={SAMPLE_GUAM_BRANCH}
          initialBrands={SAMPLE_BRANDS.filter((b) => !b.is_tobacco_corporate_only)}
        />
      </MemoryRouter>,
    );

    const section = screen.getByTestId("branch-territory-brands-section");
    expect(section).toBeTruthy();

    const gatedRow = screen.getByTestId("branch-brand-gated-synthetic-beer-01");
    expect(gatedRow.querySelectorAll("img").length).toBe(0);
    expect(gatedRow.textContent).toContain("21+ — Verify age to view");

    const openCard = screen.getByTestId("branch-brand-open-synthetic-na-open-01");
    expect(openCard.textContent).toContain("Synthetic Island Tea");
  });
});
