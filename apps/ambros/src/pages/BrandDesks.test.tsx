// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ContactPage } from "./ContactPage";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicBrandCategory, PublicBrandDetailResponse } from "../lib/brands";
import type { PublicContactDesk } from "../lib/contactDesks";
import { BrandDetailPage } from "./BrandDetailPage";
import { BrandsDirectoryPage } from "./BrandsDirectoryPage";

const DESK: PublicContactDesk = {
  id: 1,
  slug: "synthetic-juice",
  name: "Synthetic Juice Desk",
  description: null,
  hours_text: null,
  branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
  brand_category_slugs: ["non-alcoholic"],
  phone: "+1 671 000 0102",
  whatsapp_e164: null,
  email: null,
  main_line_phone: null,
  display_contact_name: null,
  is_demo_placeholder: true,
  position: 1,
};

const DETAIL: PublicBrandDetailResponse = {
  brand: {
    id: 9,
    slug: "synthetic-tea",
    name: "Synthetic Tea",
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    is_tobacco_corporate_only: false,
    is_new_arrival: false,
    territory_slugs: [],
    service_market_ids: [],
    featured: false,
    sort_order: 1,
  },
  og: {
    title: "Synthetic Tea",
    description: "Synthetic",
    image_url: null,
    og_title: "Synthetic Tea",
    og_description: "Synthetic",
    og_image: null,
    age_restricted: false,
  },
  territories: [],
  service_markets: [],
};

const CATEGORIES: PublicBrandCategory[] = [
  {
    id: 4,
    slug: "non-alcoholic",
    name: "Non-Alcoholic Beverages",
    description: null,
    regulated_category: false,
    sort_order: 40,
    brand_count: 1,
  },
];

const OPEN_BRAND = { ...DETAIL.brand, territory_slugs: ["guam-hq"] };

let deskRequests = 0;
let failDesks = true;

beforeEach(() => {
  deskRequests = 0;
  failDesks = true;
  const app = document.createElement("div");
  app.id = "app";
  document.body.appendChild(app);
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/contact_desks")) {
        deskRequests += 1;
        return Promise.resolve(
          failDesks
            ? new Response("{}", { status: 500 })
            : new Response(JSON.stringify({ contact_desks: [DESK] }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ branches: [] }), { status: 200 }));
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.getElementById("app")?.remove();
});

it("shows the general empty state when every division has zero listings", async () => {
  failDesks = false;
  const category = { ...CATEGORIES[0]!, brand_count: 0 };
  render(
    <MemoryRouter initialEntries={["/brands"]}>
      <BrandsDirectoryPage
        apiBaseUrl="https://api.example.test"
        initialCategories={[category, { ...category, id: 5, slug: "tobacco", name: "Tobacco" }]}
        initialBrands={[]}
      />
    </MemoryRouter>,
  );
  await screen.findByTestId("brands-empty-state");
  expect(screen.queryByTestId("tobacco-division-door")).toBeNull();
});

describe("Division desks on brand pages when the desk request fails", () => {
  it("brand detail shows a retry, then the desk once the directory loads", async () => {
    render(
      <MemoryRouter initialEntries={["/brands/synthetic-tea"]}>
        <BrandDetailPage
          slugOverride="synthetic-tea"
          apiBaseUrl="https://api.example.test"
          initialBrandDetail={DETAIL}
        />
      </MemoryRouter>,
    );
    const notice = await screen.findByTestId("desk-directory-error");
    expect(notice.textContent).toMatch(/did not load/);
    expect(screen.queryByTestId("brand-detail-desk")).toBeNull();

    failDesks = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByTestId("brand-detail-desk");
    expect(screen.queryByTestId("desk-directory-error")).toBeNull();
    expect(deskRequests).toBe(2);
  });

  it("the brands directory shows loading, then one retry notice, then the desk after Retry", async () => {
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <BrandsDirectoryPage
          apiBaseUrl="https://api.example.test"
          initialCategories={CATEGORIES}
          initialBrands={[OPEN_BRAND]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("desk-directory-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByTestId("desk-directory-error")).toHaveLength(1));
    expect(screen.queryByTestId("division-desk-non-alcoholic")).toBeNull();

    failDesks = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByTestId("division-desk-non-alcoholic");
    expect(screen.queryByTestId("desk-directory-error")).toBeNull();
    expect(deskRequests).toBe(2);
  });

  it("the island row scrolls to the control that changed, including New Arrivals", async () => {
    failDesks = false;
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <BrandsDirectoryPage
          apiBaseUrl="https://api.example.test"
          initialCategories={CATEGORIES}
          initialBrands={[OPEN_BRAND]}
        />
      </MemoryRouter>,
    );
    const row = screen.getByTestId("brands-island-filters");
    const active = () =>
      Array.from(row.querySelectorAll('[data-chip-active="true"]')).map((el) => el.textContent);
    fireEvent.click(within(row).getByRole("button", { name: "American Samoa" }));
    expect(active()).toEqual(["American Samoa"]);
    fireEvent.click(within(row).getByRole("button", { name: "New arrivals" }));
    expect(active()).toEqual(["New arrivals"]);
    fireEvent.click(within(row).getByRole("button", { name: "All islands" }));
    expect(active()).toEqual(["All islands"]);
  });

  it("card badges and territories are one line of middle-dot text, not wrapping chips", () => {
    failDesks = false;
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <BrandsDirectoryPage
          apiBaseUrl="https://api.example.test"
          initialCategories={CATEGORIES}
          initialBrands={[
            { ...OPEN_BRAND, is_new_arrival: true, territory_slugs: ["guam-hq", "saipan-marpac"] },
          ]}
        />
      </MemoryRouter>,
    );
    const badges = screen.getByTestId("brand-card-badges");
    expect(badges.textContent).toBe("New arrival");
    expect(badges.className).toBe("card-badges");
    expect(document.querySelector(".logo-tags, .chip--new")).toBeNull();
  });
});

describe("shared island lines", () => {
  const shared = {
    ...DESK,
    name: "Juice & Non-Alcoholic",
    phone: null,
    main_line_phone: "(671) 000-0102",
    is_demo_placeholder: false,
  };
  const paper = {
    ...shared,
    id: 2,
    slug: "paper",
    name: "Paper, Cleaning & Hygiene",
    brand_category_slugs: ["sweets-snacks"],
    main_line_phone: "+1 671 000 0102",
  };

  it("shows one main line with the published desk names and a route for unassigned products", () => {
    render(
      <MemoryRouter>
        <BrandsDirectoryPage
          skipRemoteFetch
          initialContactDesks={[shared, paper]}
          initialCategories={[
            ...CATEGORIES,
            { ...CATEGORIES[0]!, id: 5, slug: "sweets-snacks", name: "Household & Family" },
          ]}
          initialBrands={[
            OPEN_BRAND,
            {
              ...OPEN_BRAND,
              id: 2,
              slug: "sample",
              name: "Sample",
              category_slug: "sweets-snacks",
            },
            {
              ...OPEN_BRAND,
              id: 3,
              slug: "jerky",
              name: "Werner Gourmet",
              category_slug: "sweets-snacks",
            },
          ]}
        />
      </MemoryRouter>,
    );
    expect(document.querySelectorAll('a[href="tel:+16710000102"]')).toHaveLength(1);
    expect(screen.getByText("Ask for the Juice & Non-Alcoholic desk.")).toBeTruthy();
    expect(screen.getByText("Ask for the Paper, Cleaning & Hygiene desk.")).toBeTruthy();
    expect(screen.getByText(/For infant formula or jerky/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Household & Family/ }));
    expect(screen.getByText(/For infant formula or jerky/)).toBeTruthy();
    expect(screen.getByText("Ask for the Paper, Cleaning & Hygiene desk.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "jerky" } });
    expect(screen.queryByTestId("division-desk-sweets-snacks")).toBeNull();
    expect(screen.getByText(/For infant formula or jerky/)).toBeTruthy();
    expect(document.querySelectorAll('a[href="tel:+16710000102"]')).toHaveLength(1);
  });

  it.each(["Werner Gourmet", "Enfamil", "Enfagrow"])(
    "routes %s to the operator instead of the paper desk",
    (name) => {
      render(
        <MemoryRouter>
          <BrandDetailPage
            skipRemoteFetch
            initialContactDesks={[paper]}
            initialBrandDetail={{
              ...DETAIL,
              brand: {
                ...DETAIL.brand,
                name,
                category_slug: "sweets-snacks",
                category_name: "Household & Family",
              },
            }}
          />
        </MemoryRouter>,
      );
      expect(screen.queryByTestId("brand-detail-desk")).toBeNull();
      expect(screen.getByText(/ask the operator/)).toBeTruthy();
      expect(screen.getByRole("link", { name: /Call Guam/ }).getAttribute("href")).toBe(
        "tel:+16710000102",
      );
      expect(
        screen.getByRole("link", { name: "Ask about this brand" }).getAttribute("href"),
      ).not.toContain("desk=");
    },
  );

  it("keeps the same desk from a normalized territory link into Contact", () => {
    const view = render(
      <MemoryRouter initialEntries={["/brands/synthetic-tea?territory=%20GUAM-HQ%20"]}>
        <BrandDetailPage
          skipRemoteFetch
          initialContactDesks={[shared]}
          initialBrandDetail={DETAIL}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "How to order" }).getAttribute("href")).toContain(
      "?territory=guam-hq#",
    );
    expect(document.querySelectorAll('a[href="tel:+16710000102"]')).toHaveLength(1);
    expect(screen.getByText("Ask for the Juice & Non-Alcoholic desk.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Ask about this brand" }).getAttribute("href")!;
    view.unmount();
    render(
      <MemoryRouter initialEntries={[link]}>
        <ContactPage skipRemoteFetch initialContactDesks={[shared]} />
      </MemoryRouter>,
    );
    const form = within(screen.getByTestId("inquiry-form"));
    expect(form.getByText(/Ask for the Juice & Non-Alcoholic desk/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Island company/i), {
      target: { value: "saipan-marpac" },
    });
    expect(form.queryByText(/Ask for the Juice & Non-Alcoholic desk/)).toBeNull();
    expect(form.getByText(/ask the operator/)).toBeTruthy();
  });
});
