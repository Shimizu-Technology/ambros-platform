// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { PublicBrandDetailResponse } from "../lib/brands";
import type { PublicContactDesk } from "../lib/contactDesks";
import { brandInitials, islandCoverage, joinList } from "../lib/brandDetail";
import { BrandDetailPage } from "./BrandDetailPage";

// Synthetic fixtures only: the three brand cases the page must handle (everything, no logo,
// no description) plus the tobacco listing that must not change.

const MEDIA = "https://media.example.test";

const DESK: PublicContactDesk = {
  id: 1,
  slug: "synthetic-beer-desk",
  name: "Synthetic Beer Desk",
  description: null,
  hours_text: null,
  branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
  brand_category_slugs: ["beer"],
  phone: "+1 671 000 0101",
  whatsapp_e164: null,
  email: null,
  main_line_phone: null,
  display_contact_name: null,
  is_demo_placeholder: true,
  position: 1,
};

const TERRITORIES = [
  { id: 1, slug: "guam-hq", name: "Synthetic Guam HQ — Guam", territory_code: "GU" },
  {
    id: 2,
    slug: "saipan-marpac",
    name: "Synthetic Saipan Co. — Saipan (CNMI)",
    territory_code: "MP",
  },
];

function detail(overrides: {
  brand?: Partial<PublicBrandDetailResponse["brand"]>;
  rest?: Partial<PublicBrandDetailResponse>;
}): PublicBrandDetailResponse {
  return {
    brand: {
      id: 10,
      slug: "synthetic-reef-lager",
      name: "Synthetic Reef Lager",
      supplier_name: "Synthetic Brewing Co.",
      category_slug: "beer",
      category_name: "Beer & Seltzers",
      summary: "A crisp synthetic lager brewed for long island afternoons.",
      tasting_notes: "Light body, citrus finish.",
      is_tobacco_corporate_only: false,
      logo_media: {
        id: 1,
        object_key: "brands/reef-logo.png",
        url: `${MEDIA}/brands/reef-logo.png`,
        alt_text: "Synthetic Reef Lager logo",
        license_status: "licensed",
        usage_scope: "gated_alcohol",
      },
      hero_media: null,
      is_new_arrival: false,
      territory_slugs: ["guam-hq", "saipan-marpac"],
      service_market_ids: [1],
      external_url: "https://brand.example.test",
      featured: false,
      sort_order: 1,
      ...overrides.brand,
    },
    og: {
      title: "Synthetic Reef Lager · Ambros Inc.",
      description: "Synthetic",
      image_url: null,
      og_title: "Synthetic Reef Lager · Ambros Inc.",
      og_description: "Synthetic",
      og_image: null,
      age_restricted: false,
    },
    territories: TERRITORIES,
    service_markets: [{ id: 1, slug: "fsm-yap", name: "Yap (FSM)", region_group: "fsm" }],
    division: {
      slug: "beer",
      name: "Beer & Seltzers",
      description: "Synthetic domestic, craft and import beers.",
      brand_count: 12,
    },
    related_brands: [
      {
        id: 11,
        slug: "synthetic-reef-lime",
        name: "Synthetic Reef Lime",
        supplier_name: "Synthetic Brewing Co.",
        category_slug: "beer",
        category_name: "Beer & Seltzers",
        logo_media: null,
        is_new_arrival: false,
      },
      {
        id: 12,
        slug: "synthetic-harbor-ale",
        name: "Synthetic Harbor Ale",
        supplier_name: "Synthetic Ales",
        category_slug: "beer",
        category_name: "Beer & Seltzers",
        logo_media: {
          id: 2,
          object_key: "brands/harbor.png",
          url: `${MEDIA}/brands/harbor.png`,
          alt_text: "Synthetic Harbor Ale logo",
          license_status: "licensed",
          usage_scope: "gated_alcohol",
        },
        is_new_arrival: false,
      },
    ],
    ...overrides.rest,
  };
}

function renderDetail(data: PublicBrandDetailResponse, search = "") {
  return render(
    <MemoryRouter initialEntries={[`/brands/${data.brand.slug}${search}`]}>
      <BrandDetailPage
        slugOverride={data.brand.slug ?? ""}
        skipRemoteFetch
        initialBrandDetail={data}
        initialContactDesks={[DESK]}
      />
    </MemoryRouter>,
  );
}

afterEach(() => cleanup());

describe("brand detail page", () => {
  it.each([true, false])("shows the arrival badge only when is_new_arrival is %s", (arrival) => {
    renderDetail(detail({ brand: { is_new_arrival: arrival } }));
    expect(Boolean(screen.queryByText("New arrival"))).toBe(arrival);
  });

  it("shows a brand with everything: logo, description, facts, islands, desk and related brands", () => {
    renderDetail(detail({}));
    const content = screen.getByTestId("brand-detail-content");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Synthetic Reef Lager.");
    const plate = screen.getByTestId("brand-detail-plate");
    expect(plate.dataset.plate).toBe("logo");
    const logo = within(plate).getByRole("img");
    expect(logo.getAttribute("alt")).toBe("Synthetic Reef Lager logo");
    expect(logo.getAttribute("fetchpriority")).toBe("high");

    expect(screen.getByTestId("brand-detail-lede").textContent).toBe(
      "A crisp synthetic lager brewed for long island afternoons.",
    );
    // The summary shows once, as the lede; the notes and the division follow in the body.
    expect(
      content.textContent?.split("A crisp synthetic lager brewed for long island afternoons.")
        .length,
    ).toBe(2);
    expect(screen.getByRole("heading", { level: 2, name: "Profile & notes" })).toBeTruthy();
    expect(content.textContent).toContain("Light body, citrus finish.");
    expect(
      screen.getByRole("heading", { level: 2, name: "The Beer & Seltzers division" }),
    ).toBeTruthy();

    const facts = screen.getByTestId("brand-detail-facts");
    expect(facts.textContent).toContain("Beer & Seltzers");
    expect(facts.textContent).toContain("12 brands");
    expect(facts.textContent).toContain("Synthetic Brewing Co.");
    expect(content.textContent).not.toMatch(/2 of 4|Carried|Not listed|Yap/);
    expect(
      screen.getByRole("heading", { name: "Ask about availability on your island" }),
    ).toBeTruthy();

    const hubs = screen.getByTestId("brand-availability-hubs");
    const rows = within(hubs).getAllByRole("listitem");
    expect(within(rows[0]!).getByRole("link", { name: "Guam" }).getAttribute("href")).toBe(
      "/oceania/guam-hq",
    );
    expect(
      within(rows[2]!)
        .getByRole("link", { name: /Ask about this brand on Palau/ })
        .getAttribute("href"),
    ).toBe("/contact?door=general&brand=Synthetic+Reef+Lager&branch=palau-shimbros#inquiry-form");
    expect(hubs.querySelector('a[href^="tel:"]')).toBeNull();
    // Badges carry the real territory codes, not the first letters of the island's name.
    expect(rows.map((row) => row.querySelector(".bd-island-code")?.textContent)).toEqual([
      "GU",
      "MP",
      "PW",
      "AS",
    ]);

    expect(screen.getByTestId("brand-detail-desk").textContent).toContain("Synthetic Beer Desk");
    expect(screen.getByRole("link", { name: /How to order/ }).getAttribute("href")).toBe(
      "/brands/synthetic-reef-lager#how-to-order",
    );
    // A section, so the desk directory's own <aside> isn't nested inside another aside.
    expect(document.getElementById("how-to-order")?.tagName).toBe("SECTION");
    expect(screen.getByRole("link", { name: /Official brand website/ }).getAttribute("rel")).toBe(
      "noopener noreferrer",
    );

    const related = screen.getByTestId("brand-related");
    expect(within(related).getByRole("heading", { level: 2 }).textContent).toBe(
      "More from Beer & Seltzers",
    );
    expect(screen.getByTestId("brand-related-synthetic-reef-lime").getAttribute("href")).toBe(
      "/brands/synthetic-reef-lime",
    );
    // A related brand without a logo shows its name once.
    const limeCard = screen.getByTestId("brand-related-synthetic-reef-lime");
    expect(limeCard.querySelector("img")).toBeNull();
    expect(limeCard.textContent?.match(/Synthetic Reef Lime/g)).toHaveLength(1);
    expect(limeCard.querySelector('[data-plate="name"]')?.textContent).toBe("Synthetic Reef Lime");
    // The card's link text names the brand, so its logo is decorative (empty alt), and lazy.
    const harborLogo = screen
      .getByTestId("brand-related-synthetic-harbor-ale")
      .querySelector("img");
    expect(harborLogo?.getAttribute("loading")).toBe("lazy");
    expect(harborLogo?.getAttribute("alt")).toBe("");
    expect(within(related).getByRole("link", { name: /^Synthetic Harbor Ale/ })).toBeTruthy();
    expect(
      within(related)
        .getByRole("link", { name: /All 12/ })
        .getAttribute("href"),
    ).toBe("/brands/beer");
  });

  it.each([
    ["angels-ink", "Wine"],
    ["qure", "Bottled water"],
  ])("shows a product caption for %s without a logo or supplier", (slug, product) => {
    const data = detail({});
    const item = data.related_brands![0]!;
    renderDetail({
      ...data,
      related_brands: [{ ...item, slug, supplier_name: null, logo_media: null }],
    });
    const card = screen.getByTestId(`brand-related-${slug}`);
    expect(card.querySelector(".logo-wordmark")?.textContent).toBe(item.name);
    expect(card.querySelector(".logo-name")?.textContent).toBe(product);
  });

  it("uses a single paper title when a related logo fails", () => {
    renderDetail(detail({}));
    const card = screen.getByTestId("brand-related-synthetic-harbor-ale");
    fireEvent.error(card.querySelector("img")!);
    expect(card.querySelector(".logo-wordmark")?.textContent).toBe("Synthetic Harbor Ale");
    expect(card.textContent?.match(/Synthetic Harbor Ale/g)).toHaveLength(1);
    expect(card.textContent).toContain("Synthetic Ales");
  });

  it.each(["bread-and-butter.jpg", "bombay-sapphire.png", "stella-artois.jpg"])(
    "fits the wide logo in %s and preserves the published label",
    (file) => {
      const logo = detail({}).brand.logo_media!;
      renderDetail(
        detail({ brand: { logo_media: { ...logo, object_key: `poc-v1/ambros-brands/${file}` } } }),
      );
      expect(screen.getByRole("img", { name: logo.alt_text }).className).toBe("bp-wide");
    },
  );

  it("uses the full heading alone when there is no logo", () => {
    renderDetail(detail({ brand: { logo_media: null, name: "Synthetic Bay Ice" } }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Synthetic Bay Ice");
    expect(screen.queryByTestId("brand-detail-plate")).toBeNull();
  });

  it("removes a failed logo without adding initials or repeating the name", () => {
    renderDetail(detail({}));
    fireEvent.error(within(screen.getByTestId("brand-detail-plate")).getByRole("img"));
    expect(screen.queryByTestId("brand-detail-plate")).toBeNull();
  });

  it("gives ordering advice and shows the division when the brand has no description", () => {
    renderDetail(
      detail({
        brand: {
          summary:
            "Distributed across Ambros Inc.'s Pacific network by Synthetic Brewing Co. Contact our island sales desk for trade availability and case pack options.",
          tasting_notes: null,
        },
      }),
    );
    const lede = screen.getByTestId("brand-detail-lede").textContent ?? "";
    expect(lede).toBe(
      "Ask the Synthetic Beer Desk in Guam about case sizes and pricing. Include the quantity you need.",
    );
    expect(lede).not.toMatch(/lorem|sample|placeholder/i);
    expect(screen.queryByRole("heading", { name: "Profile & notes" })).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "The Beer & Seltzers division" }),
    ).toBeTruthy();
    expect(screen.getByTestId("brand-detail-content").textContent).toContain(
      "Synthetic domestic, craft and import beers.",
    );
    expect(screen.getByRole("link", { name: /See all 12 brands/ }).getAttribute("href")).toBe(
      "/brands/beer",
    );
  });

  it("treats the seed sentence as no description even when the supplier name has a full stop", () => {
    renderDetail(
      detail({
        brand: {
          supplier_name: "Synthetic Tea Co. (Hawaii)",
          summary:
            "Distributed across Ambros Inc.'s Pacific network by Synthetic Tea Co. (Hawaii). Contact our island sales desk for trade availability and case pack options.",
        },
      }),
    );
    expect(screen.getByTestId("brand-detail-lede").textContent).not.toContain("Synthetic Tea Co.");
    expect(screen.getByTestId("brand-detail-content").textContent).not.toContain("Pacific network");
  });

  it("still reads well against an older API without division or related brands", () => {
    renderDetail(
      detail({
        brand: { summary: null, tasting_notes: null, logo_media: null, supplier_name: null },
        rest: {
          division: undefined,
          related_brands: undefined,
          territories: [],
          service_markets: [],
        },
      }),
    );
    expect(screen.getByTestId("brand-detail-lede").textContent).toBe(
      "Ask the Synthetic Beer Desk in Guam about case sizes and pricing. Include the quantity you need.",
    );
    expect(screen.queryByTestId("brand-related")).toBeNull();
    expect(screen.getByRole("link", { name: "Ask about this brand" }).getAttribute("href")).toBe(
      "/contact?door=general&brand=Synthetic+Reef+Lager&branch=guam-hq&desk=synthetic-beer-desk#inquiry-form",
    );
  });

  it("names the selected office when it has no assigned desk", () => {
    renderDetail(detail({ brand: { summary: null } }), "?territory=palau-shimbros");
    expect(screen.getByTestId("brand-detail-lede").textContent).toContain("Ask the Palau office");
    expect(screen.queryByTestId("brand-detail-desk")).toBeNull();
  });

  it("keeps tobacco plain text with the statutory notice: no plate, facts or related brands", () => {
    renderDetail(
      detail({
        brand: {
          slug: "synthetic-leaf-corp",
          name: "Synthetic Leaf Group",
          corporate_name: "Synthetic Leaf Group",
          category_slug: "tobacco",
          category_name: "Tobacco (Corporate)",
          is_tobacco_corporate_only: true,
          logo_media: null,
          summary: null,
        },
      }),
    );
    expect(screen.getByTestId("brand-detail-tobacco-corporate")).toBeTruthy();
    expect(screen.queryByTestId("brand-detail-plate")).toBeNull();
    expect(screen.queryByTestId("brand-related")).toBeNull();
    expect(screen.queryByTestId("brand-detail-facts")).toBeNull();
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(screen.getByRole("note").textContent).toContain("11 GCA Ch. 6");
  });
});

describe("brand detail helpers", () => {
  it("makes one or two initials, skipping minor words", () => {
    expect(brandInitials("Synthetic Bay Ice")).toBe("SB");
    expect(brandInitials("U by Synthetic")).toBe("US");
    expect(brandInitials("Zap!")).toBe("Z");
    expect(brandInitials("Pull-Over")).toBe("PO");
    expect(brandInitials("J.Q. Synthetic")).toBe("JS");
    expect(brandInitials("")).toBe("A");
  });

  it("joins lists in plain English", () => {
    expect(joinList([])).toBe("");
    expect(joinList(["Guam"])).toBe("Guam");
    expect(joinList(["Guam", "Saipan", "Palau"])).toBe("Guam, Saipan and Palau");
  });

  it("lists all four island companies in order, carried ones first by hub order", () => {
    const rows = islandCoverage(TERRITORIES);
    expect(rows.map((r) => [r.island, r.code, r.carried, r.company])).toEqual([
      ["Guam", "GU", true, "Synthetic Guam HQ"],
      ["Saipan", "MP", true, "Synthetic Saipan Co."],
      ["Palau", "PW", false, null],
      ["American Samoa", "AS", false, null],
    ]);
  });

  it("uses the API's territory code first, and two letters only for an unknown territory", () => {
    const rows = islandCoverage([
      { id: 1, slug: "guam-hq", name: "Synthetic Guam HQ — Guam", territory_code: "gu" },
      { id: 9, slug: "synthetic-atoll", name: "Synthetic Atoll", territory_code: "" },
    ]);
    expect(rows.map((r) => r.code)).toEqual(["GU", "MP", "PW", "AS", "SY"]);
    expect(rows[4]).toMatchObject({ island: "Synthetic Atoll", carried: true });
  });
});
