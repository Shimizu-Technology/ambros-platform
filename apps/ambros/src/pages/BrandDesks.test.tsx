// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SITE_SETTINGS } from "../lib/siteSettings";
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
  age_restricted: false,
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
    age_gate_21: false,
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

describe("Division desks on brand pages when the desk request fails", () => {
  it("brand detail shows a retry, then the desk once the directory loads", async () => {
    render(
      <MemoryRouter initialEntries={["/brands/synthetic-tea"]}>
        <BrandDetailPage
          siteSettings={DEFAULT_SITE_SETTINGS}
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

  it("the brands directory shows one retry notice instead of silently dropping desks", async () => {
    render(
      <MemoryRouter initialEntries={["/brands"]}>
        <BrandsDirectoryPage
          siteSettings={DEFAULT_SITE_SETTINGS}
          apiBaseUrl="https://api.example.test"
          initialCategories={CATEGORIES}
          initialBrands={[]}
        />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByTestId("desk-directory-error")).toHaveLength(1));
  });
});
