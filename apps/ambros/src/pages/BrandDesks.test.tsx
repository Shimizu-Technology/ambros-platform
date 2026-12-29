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
  sessionStorage.clear();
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

  function renderDirectory(description: string | null = null) {
    render(
      <MemoryRouter>
        <BrandsDirectoryPage
          skipRemoteFetch
          initialContactDesks={[shared, { ...paper, description }]}
          initialCategories={[
            ...CATEGORIES,
            { ...CATEGORIES[0]!, id: 5, slug: "sweets-snacks", name: "Household & Family" },
          ]}
          initialBrands={[
            OPEN_BRAND,
            {
              ...OPEN_BRAND,
              id: 2,
              slug: "huggies",
              name: "Huggies",
              category_slug: "sweets-snacks",
            },
            {
              ...OPEN_BRAND,
              id: 3,
              slug: "jerky",
              name: "Werner Gourmet",
              category_slug: "sweets-snacks",
            },
            {
              ...OPEN_BRAND,
              id: 4,
              slug: "enfamil",
              name: "Enfamil",
              category_slug: "sweets-snacks",
            },
          ]}
        />
      </MemoryRouter>,
    );
  }

  it("lists a shared desk once with the first populated division and on standalone filters", () => {
    const categories = (["beer", "wine", "liquor"] as const).map((slug, id) => ({
      ...CATEGORIES[0]!,
      slug,
      id,
      name: slug,
    }));
    render(
      <MemoryRouter>
        <BrandsDirectoryPage
          skipRemoteFetch
          initialContactDesks={[
            { ...shared, name: "Beer & Wine", brand_category_slugs: ["beer", "wine", "liquor"] },
          ]}
          initialCategories={categories}
          initialBrands={categories
            .slice(1)
            .map(({ slug, id }) => ({ ...OPEN_BRAND, id, slug, category_slug: slug }))}
        />
      </MemoryRouter>,
    );
    const text = "Ask for the Beer & Wine desk.";
    expect(within(screen.getByTestId("division-desk-wine")).getByText(text)).toBeTruthy();
    expect(screen.getAllByText(text)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /liquor/ }));
    expect(within(screen.getByTestId("division-desk-liquor")).getByText(text)).toBeTruthy();
  });

  it("shows one main line with the published desk names and a route for unassigned products", () => {
    renderDirectory();
    expect(document.querySelectorAll('a[href="tel:+16710000102"]')).toHaveLength(1);
    expect(screen.getByText("Ask for the Juice & Non-Alcoholic desk.")).toBeTruthy();
    expect(screen.getByText("Ask for the Paper, Cleaning & Hygiene desk.")).toBeTruthy();
    const note = /For infant formula or jerky/;
    const household = screen.getByRole("region", { name: "Household & Family" });
    expect(household.contains(screen.getByText(note))).toBe(true);
    expect(screen.getByRole("link", { name: "Synthetic Tea" })).toBeTruthy();

    const search = screen.getByRole("searchbox");
    for (const value of ["infant formula", "Milk", "jerky"]) {
      fireEvent.change(search, { target: { value } });
      const product = value === "jerky" ? "jerky" : "infant formula";
      expect(screen.getByText(`For ${product}, ask the operator to connect you.`)).toBeTruthy();
      expect(screen.queryByText(note)).toBeNull();
      expect(document.querySelectorAll('a[href="tel:+16710000102"]')).toHaveLength(1);
    }
    fireEvent.change(search, { target: { value: "tea" } });
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Guam/ }));
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Household & Family/ }));
    expect(screen.getByText(/For infant formula or jerky/)).toBeTruthy();
    expect(screen.getByText("Ask for the Paper, Cleaning & Hygiene desk.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "jerky" } });
    expect(screen.queryByTestId("division-desk-sweets-snacks")).toBeNull();
    expect(screen.getByText(/For jerky, ask the operator/)).toBeTruthy();
    expect(document.querySelectorAll('a[href="tel:+16710000102"]')).toHaveLength(1);
  });

  it.each([
    null,
    "Paper goods, cleaning supplies and hygiene products for stores, offices and restaurants. For infant formula or jerky, call the main line and ask the operator to connect you.",
  ])("shows operator guidance once for mixed results with desk description %s", (description) => {
    renderDirectory(description);
    const guidance = /For infant formula or jerky/;
    const desk = () => screen.getByTestId("division-desk-sweets-snacks");
    expect(desk().contains(screen.getByText(guidance))).toBe(Boolean(description));

    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "baby" } });
    expect(screen.queryByText(guidance)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Household & Family/ }));
    expect(screen.getByTestId("brand-card-enfamil")).toBeTruthy();
    expect(screen.getByTestId("brand-card-huggies")).toBeTruthy();
    expect(desk().contains(screen.getByText(guidance))).toBe(Boolean(description));

    fireEvent.change(search, { target: { value: "formula" } });
    expect(screen.queryByTestId("division-desk-sweets-snacks")).toBeNull();
    expect(screen.getByText(/For infant formula, ask the operator/)).toBeTruthy();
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

describe("buyer routing", () => {
  it.each(["Chuuk", "Majuro"])(
    "replaces a territory with %s and uses Guam through inquiry",
    async (name) => {
      const market = {
        id: 17,
        name,
        slug: "export",
        region_group: name === "Majuro" ? ("marshall_islands" as const) : ("fsm" as const),
      };
      const branches = [
        { slug: "guam-hq", phone: "(671) 000-0102", service_markets: [market] },
        { slug: "american-samoa-sopac", phone: "(684) 000-0103", service_markets: [] },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ branches })),
      );
      const directory = render(
        <MemoryRouter initialEntries={["/brands"]}>
          <BrandsDirectoryPage
            apiBaseUrl="https://api.example.test"
            initialContactDesks={[DESK]}
            initialCategories={[
              ...CATEGORIES,
              { ...CATEGORIES[0]!, slug: "wine", name: "Wine", brand_count: 19 },
            ]}
            initialBrands={[{ ...OPEN_BRAND, service_market_ids: [17] }]}
          />
        </MemoryRouter>,
      );
      const territory = screen.getByRole("button", { name: "American Samoa" });
      const chip = await screen.findByRole("button", { name });
      fireEvent.click(territory);
      expect(screen.getByRole("button", { name: /Wine/ }).textContent).toBe("Wine");
      fireEvent.click(chip);
      expect(territory.getAttribute("aria-pressed")).toBe("false");
      expect(chip.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("button", { name: /Wine/ }).textContent).toBe("Wine");
      expect(
        screen
          .getByRole("link", { name: "Ask what we carry for your island" })
          .getAttribute("href"),
      ).toBe(`/contact?door=general&market=${name}&branch=guam-hq#inquiry-form`);
      const card = screen.getByTestId("brand-card-synthetic-tea");
      expect(card.textContent?.match(/Synthetic Tea/g)).toHaveLength(1);
      const href = card.querySelector("a")!.getAttribute("href")!;
      expect(href).toBe("/brands/synthetic-tea?market=17");
      fireEvent.click(territory);
      expect(chip.getAttribute("aria-pressed")).toBe("false");
      directory.unmount();
      const detail = render(
        <MemoryRouter initialEntries={[href]}>
          <BrandDetailPage
            apiBaseUrl="https://api.example.test"
            initialContactDesks={[DESK]}
            initialBrandDetail={{ ...DETAIL, service_markets: [market] }}
          />
        </MemoryRouter>,
      );
      await waitFor(() =>
        expect(document.querySelector('a[href="tel:+16710000102"]')).toBeTruthy(),
      );
      expect(document.querySelector('a[href="tel:+16840000103"]')).toBeNull();
      expect(screen.getByTestId("brand-detail-content").textContent).toContain(name);
      const ask = screen.getByRole("link", { name: "Ask about this brand" }).getAttribute("href")!;
      detail.unmount();
      render(
        <MemoryRouter initialEntries={[ask]}>
          <ContactPage skipRemoteFetch initialContactDesks={[DESK]} />
        </MemoryRouter>,
      );
      expect((screen.getByLabelText(/^Island company/) as HTMLSelectElement).value).toBe("guam-hq");
      expect((screen.getByLabelText(/How can we help/) as HTMLTextAreaElement).value).toContain(
        name,
      );
      expect(screen.getByText("Requested desk or office: Synthetic Juice Desk")).toBeTruthy();
    },
  );

  it("offers a different brand's draft only in its original context", () => {
    const show = (brand: string) =>
      render(
        <MemoryRouter initialEntries={["/contact?door=general&brand=" + brand]}>
          <ContactPage skipRemoteFetch />
        </MemoryRouter>,
      );
    const first = show("Budweiser");
    const message = () => screen.getByLabelText(/How can we help/) as HTMLTextAreaElement;
    fireEvent.change(message(), { target: { value: "Budweiser by the case?" } });
    first.unmount();
    show("Huggies");
    expect(message().value).toBe("Can you tell me if Huggies is available on Guam?");
    fireEvent.change(message(), { target: { value: "What sizes do you carry?" } });
    fireEvent.click(
      screen.getByRole("button", { name: /Restore your earlier message about Budweiser/ }),
    );
    expect(message().value).toBe("Budweiser by the case?");
    fireEvent.click(
      screen.getByRole("button", { name: /Restore your earlier message about Huggies/ }),
    );
    expect(message().value).toBe("What sizes do you carry?");
  });
});

it("uses the published Palau desk for all topics and confirmation, ignoring other offices", async () => {
  const palau = {
    ...DESK,
    slug: "palau-general",
    name: "Palau general desk",
    branch: { slug: "palau-shimbros", name: "Palau office", territory_code: "PW" },
    brand_category_slugs: [],
  };
  const request = vi.fn(async () =>
    Response.json({
      public_reference: "INQ-TEST",
      branch_slug: "palau-shimbros",
      preview_mode: false,
      assigned_team_label: "New Accounts",
      confirmation_message: "Routed to New Accounts",
    }),
  );
  vi.stubGlobal("fetch", request);
  render(
    <MemoryRouter initialEntries={["/contact?branch=palau-shimbros&desk=synthetic-juice"]}>
      <ContactPage
        skipRemoteFetch
        apiBaseUrl="https://api.example.test"
        initialContactDesks={[DESK, palau]}
      />
    </MemoryRouter>,
  );
  for (const kind of ["general", "brand_partner", "sponsorship", "bulk_event", "new_account"]) {
    fireEvent.click(screen.getByTestId("door-chip-" + kind));
    expect(screen.getByText("Requested desk or office: Palau general desk")).toBeTruthy();
  }
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Synthetic Buyer" } });
  fireEvent.change(screen.getByLabelText(/Email address/), {
    target: { value: "buyer@example.test" },
  });
  fireEvent.change(screen.getByLabelText(/How can we help/), {
    target: { value: "Opening a store." },
  });
  fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
  const confirmation = await screen.findByTestId("inquiry-confirmation");
  expect(confirmation.textContent).toContain(palau.name);
  expect(confirmation.textContent).not.toContain("New Accounts");
  expect(request).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ body: expect.stringContaining(palau.name) }),
  );
});

it("shows the right desk and phone per result while keeping search order", () => {
  const paper = {
    ...DESK,
    slug: "paper",
    name: "Paper desk",
    brand_category_slugs: ["sweets-snacks"],
    phone: "(671) 000-0111",
  };
  render(
    <MemoryRouter initialEntries={["/brands?q=synthetic"]}>
      <BrandsDirectoryPage
        skipRemoteFetch
        initialContactDesks={[DESK, paper]}
        initialCategories={CATEGORIES}
        initialBrands={[
          OPEN_BRAND,
          {
            ...OPEN_BRAND,
            id: 10,
            slug: "paper",
            name: "Synthetic Paper",
            category_slug: "sweets-snacks",
          },
        ]}
      />
    </MemoryRouter>,
  );
  const links = screen.getAllByRole("link", { name: /desk · Guam/i });
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "tel:+16710000102",
    "tel:+16710000111",
  ]);
  expect(links[0]?.textContent).toContain(DESK.name);
  expect(links[1]?.textContent).toContain(paper.name);
});

it("keeps the requested desk and export destination in an edited message and clears only that draft", async () => {
  const request = vi.fn(async () =>
    Response.json({
      public_reference: "INQ-TEST",
      branch_slug: "guam-hq",
      preview_mode: true,
      confirmation_message: "Preview only",
    }),
  );
  vi.stubGlobal("fetch", request);
  const show = (params: string) =>
    render(
      <MemoryRouter
        initialEntries={["/contact?door=general&brand=Tea&desk=synthetic-juice" + params]}
      >
        <ContactPage
          skipRemoteFetch
          apiBaseUrl="https://api.example.test"
          initialContactDesks={[DESK]}
        />
      </MemoryRouter>,
    );
  const message = () => screen.getByLabelText(/How can we help/) as HTMLTextAreaElement;
  const guam = show("");
  fireEvent.change(message(), { target: { value: "Saving my local question." } });
  guam.unmount();
  const market = show("&market=Majuro&branch=american-samoa-sopac");
  expect(message().value).toContain("on Majuro?");
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Synthetic Buyer" } });
  fireEvent.change(screen.getByLabelText(/Email address/), {
    target: { value: "buyer@example.test" },
  });
  fireEvent.change(message(), { target: { value: "x".repeat(4000) } });
  fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
  expect(screen.getByText(/Please shorten your message/)).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(message(), { target: { value: "Can I order by the case?" } });
  fireEvent.click(screen.getByTestId("inquiry-submit-btn"));
  expect((await screen.findByTestId("inquiry-confirmation")).textContent).toContain(DESK.name);
  expect(request).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      body: expect.stringContaining(
        JSON.stringify("Synthetic Juice Desk · Majuro\n\nCan I order by the case?"),
      ),
    }),
  );
  market.unmount();
  show("");
  expect(message().value).toBe("Saving my local question.");
  expect(screen.queryByText(/Restore your earlier message/)).toBeNull();
});
