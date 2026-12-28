// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AmbrosAppRoutes } from "../App";
import { preloadAllPages } from "./index";
import type { PublicBrandCategory, PublicBrandItem } from "../lib/brands";
import type { PublicBranch } from "../lib/oceania";

const SAMPLE_CATEGORIES: PublicBrandCategory[] = [
  {
    id: 1,
    slug: "beer",
    name: "Beer & Malt Beverages",
    description: "Malt beverage portfolio.",
    regulated_category: true,
    sort_order: 10,
    brand_count: 1,
  },
  {
    id: 2,
    slug: "wine",
    name: "Wine & Champagne",
    description: "Wine portfolio.",
    regulated_category: true,
    sort_order: 20,
    brand_count: 0,
  },
  {
    id: 3,
    slug: "liquor",
    name: "Spirits & Liquor",
    description: "Spirits portfolio.",
    regulated_category: true,
    sort_order: 30,
    brand_count: 0,
  },
  {
    id: 4,
    slug: "non-alcoholic",
    name: "Non-Alcoholic Beverages",
    description: "Refreshments and NA extensions.",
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
    name: "Tobacco (Corporate)",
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
    summary: "Crisp synthetic island lager.",
    is_tobacco_corporate_only: false,
    logo_media: {
      id: 11,
      object_key: "brands/synthetic-lager.jpg",
      url: "https://media.shimizu-technology.com/brands/synthetic-lager.jpg",
      alt_text: "Synthetic Island Lager mark",
      license_status: "licensed",
      usage_scope: "gated_alcohol",
    },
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
    category_name: "Tobacco (Corporate)",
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

/** Spec v8 §4.0: no age gate anywhere on Ambros. */
function expectNoGate(appRoot: HTMLElement) {
  expect(document.getElementById("age-gate")).toBeNull();
  expect(appRoot.hasAttribute("inert")).toBe(false);
  expect(document.cookie).not.toContain("ambros_age");
  expect(document.querySelector(".tag21, .card-badge-21")).toBeNull();
  expect(document.body.textContent).not.toMatch(/Verify age|Reset age gate/i);
}

// Pages load as chunks; with them in memory a route renders at once.
beforeAll(preloadAllPages);

describe("Ambros Brand Portfolio (open, no age gate), Tobacco Compliance & Territory Brands", () => {
  beforeEach(() => {
    setupAppRoot();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.getElementById("app")?.remove();
  });

  it("renders single-row scroll chips (UI-01), persists URL params (UX-05), excludes tobacco from search, and shows beer brands as open logo cards with no gate", () => {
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

    // Category totals stay independent of the search and exclude the corporate listings.
    expect(screen.getByText("Our brands · 4 total")).toBeTruthy();
    expect(screen.getByText(/^Brands in six divisions, plus tobacco/)).toBeTruthy();
    // Single-row horizontal scroll filter bars (UI-01)
    const scrollRows = document.querySelectorAll("[data-scroll-row]");
    expect(scrollRows.length).toBeGreaterThanOrEqual(2);
    for (const row of scrollRows) {
      expect(row.className).toContain("flex-nowrap");
    }

    // Browse-all: the beer division is an ordinary section with the brand's logo and link.
    const beerCard = screen.getByTestId("brand-card-synthetic-beer-01");
    const beerLogo = beerCard.querySelector("img");
    expect(beerLogo?.getAttribute("src")).toBe(
      "https://media.shimizu-technology.com/brands/synthetic-lager.jpg",
    );
    expect(beerCard.querySelector("a")?.getAttribute("href")).toBe("/brands/synthetic-beer-01");
    expect(beerCard.textContent).toContain("Crisp synthetic island lager.");
    expect(screen.getByRole("link", { name: "Beer & Malt Beverages" })).toBeTruthy();
    // Tobacco is a text-only door to /brands/tobacco, never a logo grid.
    const tobaccoDoor = screen.getByTestId("division-tile-tobacco");
    expect(tobaccoDoor.getAttribute("href")).toBe("/brands/tobacco");
    expect(tobaccoDoor.querySelectorAll("img").length).toBe(0);
    expectNoGate(appRoot);

    // Tobacco is excluded from open directory & search
    expect(screen.queryByText("Synthetic Tobacco Manufacturer Group")).toBeNull();

    const searchInput = screen.getByLabelText(/Search brands/i);
    fireEvent.change(searchInput, { target: { value: "Synthetic" } });
    expect(screen.getByTestId("location-probe").textContent).toContain("q=Synthetic");
    expect(screen.queryByText("Synthetic Tobacco Manufacturer Group")).toBeNull();
    expect(screen.getByTestId("brand-card-synthetic-beer-01").querySelectorAll("img").length).toBe(
      1,
    );

    // A beer brand's summary is searchable like any other brand's.
    fireEvent.change(searchInput, { target: { value: "crisp synthetic" } });
    expect(screen.getByTestId("brand-card-synthetic-beer-01")).toBeTruthy();
    expect(screen.queryByTestId("brand-card-synthetic-na-open-01")).toBeNull();
    fireEvent.change(searchInput, { target: { value: "Synthetic" } });

    // Toggle New Arrivals + Territory filter persists in URL (UX-05)
    fireEvent.click(screen.getByRole("button", { name: "New arrivals" }));
    fireEvent.click(screen.getByRole("button", { name: "Saipan" }));
    expect(screen.getByTestId("location-probe").textContent).toContain("new=1");
    expect(screen.getByTestId("location-probe").textContent).toContain("territory=saipan-marpac");
    expect(screen.getByTestId("brand-card-synthetic-beer-01").querySelectorAll("img").length).toBe(
      1,
    );

    // Clear territory to inspect open brand card too
    fireEvent.click(screen.getByRole("button", { name: "All islands" }));
    const openCard = screen.getByTestId("brand-card-synthetic-na-open-01");
    expect(openCard.querySelectorAll("img").length).toBe(1);
    expect(openCard.textContent).toContain("Open refreshment tea for all ages.");

    // The division chips show counts for every division, never a 21+ tag.
    const chips = screen.getByTestId("brands-division-filters");
    expect(chips.textContent).not.toContain("21+");
    expectNoGate(appRoot);
  });

  it("replaces island counts with an inquiry that follows the current search", () => {
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrandCategories={SAMPLE_CATEGORIES}
          initialBrands={SAMPLE_BRANDS}
        />
      </MemoryRouter>,
    );
    const directory = screen.getByTestId("brands-directory-page");
    expect(screen.getByText("Our brands · 4 total")).toBeTruthy();
    const intro = screen.getByText(/^Brands in six divisions, plus tobacco/).textContent;
    fireEvent.click(screen.getByRole("button", { name: "Saipan" }));
    expect(screen.getByText("Our brands")).toBeTruthy();
    expect(screen.getByText(/^Brands in six divisions, plus tobacco/).textContent).toBe(intro);
    expect(screen.getByTestId("brand-card-synthetic-beer-01")).toBeTruthy();
    expect(directory.textContent).not.toMatch(/\d+ brands?\b/i);
    const filters = screen.getByTestId("brands-division-filters");
    expect(filters.textContent).not.toMatch(/\d/);
    const ask = () => screen.getByRole("link", { name: "Ask what we carry for your island" });
    expect(ask().getAttribute("href")).toBe(
      "/contact?door=general&branch=saipan-marpac#inquiry-form",
    );
    fireEvent.click(screen.getByRole("button", { name: "Beer & Malt Beverages" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lager" } });
    expect(screen.getByTestId("brand-card-synthetic-beer-01")).toBeTruthy();
    expect(directory.textContent).not.toMatch(/\d+ brands?\b/i);
    expect(ask().getAttribute("href")).toBe(
      "/contact?door=general&q=lager&branch=saipan-marpac#inquiry-form",
    );
    fireEvent.click(screen.getByRole("button", { name: "All islands" }));
    expect(screen.getByText("Our brands · 4 total")).toBeTruthy();
    expect(filters.textContent).toMatch(/Beer & Malt Beverages1/);
    expect(directory.textContent).not.toContain("Ask what we carry");
  });

  it.each(["rosé", "cabernet", "pinot noir", "red wine", "white wine"])(
    "offers the wine division for %s without attributing a style to a brand",
    (term) => {
      const wine: PublicBrandItem = {
        ...SAMPLE_BRANDS[0]!,
        id: 105,
        slug: "synthetic-wine",
        name: "Synthetic Vineyard",
        category_slug: "wine",
        category_name: "Wine",
        territory_slugs: ["saipan-marpac"],
        logo_media: null,
        summary: null,
      };
      render(
        <MemoryRouter
          initialEntries={["/brands?territory=saipan-marpac&q=" + encodeURIComponent(term)]}
        >
          <AmbrosAppRoutes
            skipRemoteFetch
            initialBrandCategories={SAMPLE_CATEGORIES}
            initialBrands={[...SAMPLE_BRANDS, wine]}
          />
        </MemoryRouter>,
      );
      expect(screen.queryAllByTestId(/^brand-card-/)).toHaveLength(0);
      expect(
        screen.getByRole("link", { name: "Browse all wine brands" }).getAttribute("href"),
      ).toBe("/brands/wine?territory=saipan-marpac");
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "wine" } });
      expect(screen.getByTestId("brand-card-synthetic-wine")).toBeTruthy();
    },
  );

  it.each(["craft beer", "ipa", "IPA beer"])("offers the beer division for %s", (term) => {
    render(
      <MemoryRouter initialEntries={["/brands?q=" + encodeURIComponent(term)]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrandCategories={SAMPLE_CATEGORIES}
          initialBrands={SAMPLE_BRANDS}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Browse all beer brands" }).getAttribute("href")).toBe(
      "/brands/beer",
    );
    expect(screen.queryByTestId("brand-card-synthetic-beer-01")).toBeNull();
  });

  it("opens the /brands/beer division directly with logos", () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;
    render(
      <MemoryRouter initialEntries={["/brands/beer"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrandCategories={SAMPLE_CATEGORIES}
          initialBrands={SAMPLE_BRANDS}
        />
      </MemoryRouter>,
      { container: appRoot },
    );
    expect(screen.getByTestId("brands-directory-page")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Beer & Malt Beverages");
    expect(screen.getByTestId("brand-card-synthetic-beer-01").querySelectorAll("img").length).toBe(
      1,
    );
    expectNoGate(appRoot);
  });

  it("replaces a failed directory logo with the name and product type", () => {
    const brand = {
      ...SAMPLE_BRANDS[0]!,
      slug: "budweiser",
      summary: null,
      is_new_arrival: false,
    };
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrandCategories={SAMPLE_CATEGORIES}
          initialBrands={[brand]}
        />
      </MemoryRouter>,
    );
    const card = screen.getByTestId(`brand-card-${brand.slug}`);
    expect(card.querySelector(".logo-name")?.textContent).toBe(brand.name);
    fireEvent.error(card.querySelector("img")!);
    expect(card.querySelector(".logo-wordmark")?.textContent).toBe(brand.name);
    expect(card.querySelector(".logo-name")?.textContent).toBe("Lager beer");
  });

  it("ignores accents and punctuation in search, and offers Contact when nothing matches", () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;
    const base = SAMPLE_BRANDS.find((b) => b.category_slug === "liquor") ?? SAMPLE_BRANDS[0]!;
    const named = (id: number, slug: string, name: string): PublicBrandItem => ({
      ...base,
      id,
      slug,
      name,
      supplier_name: null,
      brand_family_id: null,
      summary: null,
    });
    const brands = [
      named(9001, "synthetic-patron", "Patrón"),
      named(9002, "synthetic-nutrl", "NÜTRL"),
      named(9003, "synthetic-angels-envy", "Angel\u2019s Envy"),
      named(9004, "synthetic-jp-chenet", "JP. Chenet"),
    ];
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialBrandCategories={SAMPLE_CATEGORIES}
          initialBrands={brands}
        />
      </MemoryRouter>,
      { container: appRoot },
    );
    const searchInput = screen.getByLabelText(/Search brands/i);
    for (const [typed, slug] of [
      ["patron", "synthetic-patron"],
      ["nutrl", "synthetic-nutrl"],
      ["angels envy", "synthetic-angels-envy"],
      ["jp chenet", "synthetic-jp-chenet"],
    ] as const) {
      fireEvent.change(searchInput, { target: { value: typed } });
      expect(screen.getByTestId(`brand-card-${slug}`)).toBeTruthy();
      expect(screen.getAllByTestId(/^brand-card-synthetic-/)).toHaveLength(1);
    }

    const status = document.querySelector(
      '[role="status"][aria-live="polite"][aria-atomic="true"]',
    )!;
    expect(status.textContent).toContain("1 brand for");
    fireEvent.change(searchInput, { target: { value: "zzz unknown" } });
    expect(status.textContent).toContain("No brands match");
    const empty = screen.getByTestId("brands-empty-state");
    expect(empty.textContent).toContain("No brands match \u201czzz unknown\u201d");
    expect(screen.getByTestId("brands-empty-contact").getAttribute("href")).toBe(
      "/contact?door=general&q=zzz+unknown#inquiry-form",
    );
    fireEvent.change(searchInput, { target: { value: "Patronn" } });
    expect(status.textContent).not.toContain("Did you mean");
    fireEvent.change(searchInput, { target: { value: "Angels Envyy" } });
    expect(status.textContent).toContain("Did you mean Angel’s Envy?");
    fireEvent.click(screen.getByRole("button", { name: "Did you mean Angel’s Envy?" }));
    expect(document.activeElement).toBe(searchInput);
    expect((searchInput as HTMLInputElement).value).toBe("Angel’s Envy");
    expect(screen.getByTestId("brand-card-synthetic-angels-envy")).toBeTruthy();
    const clear = screen.getByRole("button", { name: "Clear search" });
    clear.focus();
    fireEvent.click(clear);
    expect(document.activeElement).toBe(searchInput);
    expect(status.textContent).toBe("4 brands.");
    fireEvent.change(searchInput, { target: { value: "chardonnay" } });
    expect(screen.getByRole("link", { name: "Browse all wine brands" }).getAttribute("href")).toBe(
      "/brands/wine",
    );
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

  it("opens /brands/tobacco without a gate as plain-text corporate names + Guam 11 GCA Ch. 6 notice with zero images and zero og:image", () => {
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

    const tobaccoPage = screen.getByTestId("tobacco-corporate-page");
    expect(tobaccoPage.querySelectorAll("img").length).toBe(0);
    expect(tobaccoPage.querySelector('a[href="tel:+16714771826"]')?.textContent).toBe(
      "(671) 477-1826",
    );
    expect(tobaccoPage.querySelector('a[href="/contact#who-to-contact"]')?.textContent).toBe(
      "ask the operator for tobacco trade inquiries",
    );
    expect(tobaccoPage.textContent).toContain("Licensed accounts can call");
    expect(screen.getByTestId("tobacco-statutory-notice").textContent).toContain("11 GCA Ch. 6");
    expect(screen.getByTestId("tobacco-manufacturers-list").textContent).toContain(
      "Synthetic Tobacco Manufacturer Group",
    );
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
    expect(
      document.head.querySelector('meta[property="og:description"]')?.getAttribute("content"),
    ).toMatch(/21\+ only\.$/);
    expectNoGate(appRoot);
  });

  it("keeps the tobacco trade contact when no manufacturers are published", () => {
    render(
      <MemoryRouter initialEntries={["/brands/tobacco"]}>
        <AmbrosAppRoutes skipRemoteFetch initialBrands={[]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("tobacco-empty")).toBeTruthy();
    const contact = screen.getByTestId("tobacco-trade-contact");
    expect(contact.querySelector('a[href="tel:+16714771826"]')).toBeTruthy();
    expect(contact.querySelector('a[href="/contact#who-to-contact"]')).toBeTruthy();
  });

  it("opens an un-prerendered beer brand detail page directly with its logo and hero, and restores document metadata on unmount", async () => {
    const appRoot = document.getElementById("app") as HTMLDivElement;
    const originalTitle = "Ambros Initial Title";
    document.title = originalTitle;

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/api/v1/public/brands/brand-lager-new")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              brand: {
                id: 501,
                slug: "brand-lager-new",
                name: "Newly Added Lager",
                category_slug: "beer",
                category_name: "Beer & Malt Beverages",
                summary: "Lager detail copy.",
                is_tobacco_corporate_only: false,
                logo_media: {
                  id: 21,
                  object_key: "brands/new-lager-logo.jpg",
                  url: "https://media.shimizu-technology.com/brands/new-lager-logo.jpg",
                  alt_text: "Newly Added Lager logo",
                  license_status: "licensed",
                  usage_scope: "gated_alcohol",
                },
                hero_media: {
                  id: 22,
                  object_key: "brands/new-lager-hero.jpg",
                  url: "https://media.shimizu-technology.com/brands/new-lager-hero.jpg",
                  alt_text: "Newly Added Lager bottles",
                  license_status: "licensed",
                  usage_scope: "gated_alcohol",
                },
                is_new_arrival: true,
                territory_slugs: ["guam-hq"],
                service_market_ids: [],
                featured: false,
                sort_order: 10,
              },
              og: {
                title: "Newly Added Lager · Ambros Inc.",
                description: "Lager detail copy.",
                image_url: null,
                og_title: "Newly Added Lager · Ambros Inc.",
                og_description: "Lager detail copy.",
                og_image: null,
                age_restricted: false,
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

    const { unmount } = render(
      <MemoryRouter initialEntries={["/brands/brand-lager-new"]}>
        <AmbrosAppRoutes apiBaseUrl="https://api.example.test" />
      </MemoryRouter>,
      { container: appRoot },
    );

    // While loading: a skeleton, never a gate.
    expect(screen.getByTestId("brand-detail-loading")).toBeTruthy();
    expectNoGate(appRoot);

    await waitFor(() => {
      expect(screen.getByTestId("brand-detail-content")).toBeTruthy();
    });
    const content = screen.getByTestId("brand-detail-content");
    const srcs = Array.from(content.querySelectorAll("img")).map((img) => img.getAttribute("src"));
    // The logo leads the header band; the hero photo opens the body below it.
    expect(srcs).toEqual([
      "https://media.shimizu-technology.com/brands/new-lager-logo.jpg",
      "https://media.shimizu-technology.com/brands/new-lager-hero.jpg",
    ]);
    expect(content.textContent).toContain("Lager detail copy.");
    expect(content.textContent).not.toMatch(/21\+|All ages/);
    // The fetch resolves outside act(), so React commits the content first and runs the
    // metadata useEffect in a later task. Under CPU load waitFor can see the content before
    // that effect has run, so wait for the title instead of reading it once.
    await waitFor(() => {
      expect(document.title).toBe("Newly Added Lager · Ambros Inc.");
    });
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
    expectNoGate(appRoot);

    unmount();
    expect(document.title).toBe(originalTitle);
  });

  it("renders territory-tagged brands on /oceania/:slug branch hubs as open cards, beer included", () => {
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

    const beerCard = screen.getByTestId("branch-brand-open-synthetic-beer-01");
    expect(beerCard.getAttribute("href")).toBe("/brands/synthetic-beer-01?territory=guam-hq");
    expect(screen.queryByTestId("branch-brand-gated-synthetic-beer-01")).toBeNull();
    expect(section.textContent).not.toMatch(/Verify age|21\+/);

    const openCard = screen.getByTestId("branch-brand-open-synthetic-na-open-01");
    expect(openCard.textContent).toContain("Synthetic Island Tea");
  });
});
