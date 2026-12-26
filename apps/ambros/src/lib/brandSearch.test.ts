import { describe, expect, it } from "vitest";
import type { PublicBrandItem } from "./brands";
import { searchBrands } from "./brandSearch";

function brandMatchesQuery(item: PublicBrandItem, query: string) {
  return searchBrands([item], query).matches.length > 0;
}

function brand(name: string, overrides: Partial<PublicBrandItem> = {}): PublicBrandItem {
  return {
    id: 1,
    name,
    slug: "sample",
    category_slug: "specialty-other",
    category_name: "Household",
    is_tobacco_corporate_only: false,
    is_new_arrival: false,
    territory_slugs: [],
    service_market_ids: [],
    featured: false,
    sort_order: 0,
    ...overrides,
  };
}

describe("brand search", () => {
  it.each(["Ale", "case", "sales", "trade", "pack"])("ignores placeholder text for %s", (query) => {
    const item = brand("Island Tea", {
      summary:
        "Distributed across Ambros Inc.'s Pacific network by Example. Contact our island sales desk for trade availability and case pack options.",
    });
    expect(brandMatchesQuery(item, query)).toBe(false);
  });
  it("does not find ice inside Spiced", () => {
    expect(brandMatchesQuery(brand("Bacardi Spiced"), "ice")).toBe(false);
  });
  it("matches the division even when the name omits it", () => {
    expect(
      brandMatchesQuery(brand("Example", { category_slug: "wine", category_name: "Wine" }), "wine"),
    ).toBe(true);
  });
});

describe("directory vocabulary", () => {
  it.each([
    ["budwiser", "Budweiser"],
    ["budwieser", "Budweiser"],
    ["bud lite", "Bud Light"],
    ["bud zero", "Budweiser Zero"],
    ["bud light platnum", "Bud Light Platinum"],
    ["mich ultra", "Michelob Ultra"],
    ["michelob ulta", "Michelob Ultra"],
    ["michelobe", "Michelob Ultra"],
    ["stela artois", "Stella Artois"],
    ["OB", "Oriental Brewery"],
    ["ob beer", "Oriental Brewery"],
    ["bread and butter", "Bread & Butter"],
    ["gray goose", "Grey Goose"],
    ["bacardy", "Bacardi"],
    ["baccadi", "Bacardi"],
    ["aloha made", "Aloha Maid"],
    ["hugies", "Huggies"],
    ["huggys", "Huggies"],
    ["kleenx", "Kleenex"],
    ["kleenix", "Kleenex"],
    ["ziplock", "Ziploc"],
    ["NUTRL", "NÜTRL"],
    ["NÜTRL", "NÜTRL"],
    ["wind-ex", "Windex"],
    ["pull ups", "Pull-Ups"],
    ["Ale", "Kona Brewing Co."],
    ["lite beer", "Bud Light"],
    ["boxed wine", "Franzia"],
    ["bacardi rum", "Bacardi"],
    ["rum", "Bacardi Spiced"],
    ["vodka", "Grey Goose"],
    ["whiskey", "Angel’s Envy"],
    ["bourbon", "Angel’s Envy"],
    ["tequila", "Patrón"],
    ["gin", "Bombay Sapphire"],
    ["bottled water", "Fiji Water"],
    ["green tea", "ITO EN"],
    ["oi ocha", "ITO EN"],
    ["arizona iced tea", "Arizona Beverage Company"],
    ["aloha juice", "Aloha Maid"],
    ["juice", "Aloha Maid"],
    ["coffee", "Royal Mills"],
    ["energy drink", "Lucky Energy"],
    ["diapers", "Huggies"],
    ["baby formula", "Enfamil"],
    ["infant formula", "Enfamil"],
    ["toilet paper", "Cottonelle"],
    ["tissue", "Kleenex"],
    ["paper towels", "Scott"],
    ["ziploc bags", "Ziploc"],
    ["bug spray", "Off!"],
    ["raid roach", "Raid"],
    ["jerky", "Werner Gourmet"],
    ["trash bags", "Heritage Bag"],
    ["gloves", "Kimberly-Clark Professional"],
    ["floor cleaner", "Diversey"],
    ["seltzer", "NÜTRL"],
  ])("finds %s under %s", (query, name) => {
    const item = brand(name);
    expect(searchBrands([brand("Example"), item], query).matches).toEqual([item]);
  });

  it("keeps infant formula and toddler drinks apart", () => {
    const infant = brand("Enfamil");
    const toddler = brand("Enfagrow");
    expect(searchBrands([infant, toddler], "infant formula").matches).toEqual([infant]);
    expect(searchBrands([infant, toddler], "toddler drink").matches).toEqual([toddler]);
  });

  it.each([
    ["diaper", "Huggies"],
    ["paper towel", "Scott"],
    ["ziploc bag", "Ziploc"],
    ["glove", "Kimberly-Clark Professional"],
    ["energy drink", "Lucky Energy"],
    ["floor cleaner", "TASKI"],
    ["seltzer", "Bud Light Seltzer"],
    ["seltzer", "NÜTRL"],
  ])("matches singular and plural forms of %s for %s", (term, name) => {
    const item = brand(name);
    for (const query of [term, term + "s"])
      expect(searchBrands([item], query).matches).toEqual([item]);
  });

  it.each(["beer", "wine"] as const)("matches singular and plural %s division queries", (slug) => {
    const item = brand("Sample", { category_slug: slug });
    for (const query of [slug, slug + "s"])
      expect(searchBrands([item], query).matches).toEqual([item]);
  });

  it("distinguishes whiskey from bourbon within the same supplier", () => {
    const items = ["Elijah Craig", "Larceny", "Evan Williams", "Black Velvet", "Deep Eddy"].map(
      (name) =>
        brand(name, {
          category_slug: "liquor",
          category_name: "Spirits & Liquor",
          supplier_name: "Heaven Hill",
        }),
    );
    expect(searchBrands(items, "whiskey").matches).toEqual(items.slice(0, 4));
    expect(searchBrands(items, "bourbon").matches).toEqual(items.slice(0, 3));
  });

  it.each(["red wine", "chardonnay"])("requires explicit product text for %s", (term) => {
    const plain = brand("Cupcake Vineyards", {
      category_slug: "wine",
      category_name: "Wine",
      supplier_name: "The Wine Group",
    });
    const specific = { ...plain, name: "Sample", summary: `A California ${term}.` };
    expect(searchBrands([plain, specific], "wines").matches).toEqual([plain, specific]);
    expect(searchBrands([plain, specific], term).matches).toEqual([specific]);
    expect(searchBrands([plain], term).matches).toEqual([]);
  });

  it.each(["beer", "draft beer", "keg"])("shows the beer division for %s", (query) => {
    const lager = brand("Sample Lager", {
      category_slug: "beer",
      category_name: "Beer & Seltzers",
    });
    expect(searchBrands([brand("Example"), lager], query).matches).toEqual([lager]);
  });

  it.each([
    "case",
    "sales",
    "pack",
    "trade",
    "cash",
    "much",
    "brush",
    "bunch",
    "push",
    "bush",
    "patrol",
    "hugging",
    "cass",
    "chips",
    "cooler",
    "frozen margarita",
    "Corona",
    "Heineken",
    "tobacco",
  ])("doesn't guess a brand for %s", (query) => {
    const items = ["Busch", "Patrón", "Huggies", "Michelob Ultra", "NÜTRL", "Cutwater"].map(
      (name) => brand(name),
    );
    expect(searchBrands(items, query).matches).toEqual([]);
  });

  it("ranks exact names and prefixes above suppliers, with stable ties", () => {
    const other = brand("Other", { supplier_name: "Anheuser-Busch" });
    const exact = brand("Busch"),
      first = brand("Busch Light"),
      second = brand("Busch Ice");
    expect(searchBrands([other, first, second, exact], "busch").matches).toEqual([
      exact,
      first,
      second,
      other,
    ]);
    expect(searchBrands([other], "Anheuser Busch").matches).toEqual([other]);
  });
  it("lists drinking water before compound names", () => {
    const cocktail = brand("Cutwater"),
      water = brand("Fiji Water"),
      bottled = brand("Qure");
    expect(searchBrands([cocktail, bottled, water], "water").matches).toEqual([
      water,
      bottled,
      cocktail,
    ]);
  });
  it("doesn't match OB as a suffix or seltzer to the entire beer division", () => {
    const items = ["Michelob Ultra", "Oriental Brewery", "NÜTRL"].map((name) =>
      brand(name, { category_slug: "beer", category_name: "Beer & Seltzers" }),
    );
    expect(searchBrands(items, "ob").matches).toEqual([items[1]]);
    expect(searchBrands(items, "seltzer").matches).toEqual([items[2]]);
    expect(searchBrands(items, "seltzers").matches).toEqual([items[2]]);
  });
  it("only suggests an eligible name when there are no matches", () => {
    const items = [
      brand("Sample Tea"),
      brand("Sample Tree", { category_slug: "tobacco" }),
      brand("Sample Trees", { is_tobacco_corporate_only: true }),
    ];
    expect(searchBrands(items, "Sample Teaa").suggestion).toBe("Sample Tea");
    expect(searchBrands(items, "Sample Tea").suggestion).toBeNull();
    expect(searchBrands(items, "Sample Trees")).toMatchObject({ matches: [], suggestion: null });
    expect(searchBrands(items, "").matches).toEqual([items[0]]);
  });
});
