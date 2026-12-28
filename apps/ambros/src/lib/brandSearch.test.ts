import { describe, expect, it } from "vitest";
import type { PublicBrandItem } from "./brands";
import heldout from "./brandSearch.heldout.json";
import { brandProduct } from "./brandProducts";
import { searchBrands } from "./brandSearch";

function brandMatchesQuery(item: PublicBrandItem, query: string) {
  return searchBrands([item], query).matches.length > 0;
}

function brand(name: string, overrides: Partial<PublicBrandItem> = {}): PublicBrandItem {
  return {
    id: 1,
    name,
    slug: name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/&/g, "and")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/-$/, ""),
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

// Public directory slugs, independent of the product map. Include every division
// in each query so a hit on a different brand can't count as a success.
function division(category_slug: PublicBrandItem["category_slug"], slugs: string) {
  return slugs
    .trim()
    .split(/\s+/)
    .map((slug) =>
      brand(slug.replaceAll("-", " "), { slug, category_slug, category_name: category_slug }),
    );
}

const directory = [
  ...division(
    "beer",
    `
    bud-light budweiser kona-brewing-co michelob-ultra nutrl stella-artois arizona-hard
    bud-ice bud-light-lime bud-light-orange bud-light-platinum bud-light-seltzer
    budweiser-zero busch busch-ice busch-light golden-road goose-island
    kona-big-wave-hibiscus michelob-amberbock michelob-ultra-pure-gold
    michelob-ultra-seltzer natural-ice natural-light oriental-brewery ritas rolling-rock
  `,
  ),
  ...division(
    "wine",
    `
    bread-and-butter justin michael-david-winery wente-family-vineyards angels-ink calvet
    cupcake-vineyards franzia grandial hayes-ranch ironstone jp-chenet
    leaping-horse-vineyards martini-and-rossi mogen-david osmosis rutherford-wine-company
    stone-valley zolo
  `,
  ),
  ...division(
    "liquor",
    `
    angels-envy bacardi bombay-sapphire cutwater grey-goose patron bacardi-spiced
    black-velvet conciere deep-eddy dewars elijah-craig evan-williams larceny
  `,
  ),
  ...division(
    "non-alcoholic",
    `
    aloha-maid arizona-beverage-company fiji-water ito-en lucky-energy aloha-wai pokka
    qure royal-mills
  `,
  ),
  ...division(
    "sweets-snacks",
    `
    cottonelle enfamil huggies kleenex windex ziploc depend drano enfagrow fantastik glade
    off pledge pull-ups raid scott scrubbing-bubbles shout u-by-kotex werner-gourmet
  `,
  ),
  ...division(
    "specialty-other",
    `
    diversey kimberly-clark-professional heritage-bag taski
  `,
  ),
];

describe("buyer searches", () => {
  it.each([
    ["baccardi rum", ["bacardi", "bacardi-spiced"]],
    ["ziplock bags", ["ziploc"]],
    ["zip lock bags", ["ziploc"]],
    ["hugies diapers", ["huggies"]],
    ["kleenx tissue", ["kleenex"]],
    ["budwiser beer", ["budweiser", "budweiser-zero"]],
    ["stela beer", ["stella-artois"]],
    ["diap hugies", ["huggies"]],
    ["stela bee", ["stella-artois"]],
  ] as const)(
    "matches a misspelled name with its product or division for %s",
    (query, expected) => {
      expect(searchBrands(directory, query).matches.map((item) => item.slug)).toEqual(expected);
    },
  );

  it.each(["hugies wine", "ziplock diapers", "hugies diapres", "stela beeer", "facial tisssue"])(
    "requires literal product and division words on the same brand for %s",
    (query) => {
      expect(searchBrands(directory, query).matches).toEqual([]);
    },
  );

  it.each(["stout", "glaze", "patriot", "rapid", "braid", "rabid"])(
    "never suggests an ordinary or short name for %s",
    (query) => {
      expect(searchBrands(directory, query)).toMatchObject({ matches: [], suggestion: null });
    },
  );

  it("still finds the same product after an admin changes its slug", () => {
    const renamed = brand("Werner Gourmet", { slug: "jerky" });
    expect(searchBrands([renamed], "jerky").matches).toEqual([renamed]);
  });

  it("uses normalized names only when the original slug is missing", () => {
    expect(brandProduct(brand("PATRÓN", { slug: null }))?.type).toBe("Tequila");
    expect(brandProduct(brand("Martini & Rossi", { slug: "renamed" }))?.type).toBe(
      "Vermouth and sparkling wine",
    );
    expect(brandProduct(brand("Pokka", { slug: "windex" }))?.type).toBe("Glass cleaner");
  });

  it.each([
    ["pokka", "Canned coffee and tea", ["coffee", "tea"]],
    ["martini-and-rossi", "Vermouth and sparkling wine", ["asti", "prosecco"]],
    ["u-by-kotex", "Period care", ["pads", "tampons", "liners"]],
    [
      "kimberly-clark-professional",
      "Workplace paper, hygiene and safety products",
      ["workplace hygiene", "safety products"],
    ],
  ] as const)("keeps the product line broad and search specific for %s", (slug, type, queries) => {
    const item = brand(slug);
    expect(brandProduct(item)?.type).toBe(type);
    for (const query of queries) expect(brandMatchesQuery(item, query)).toBe(true);
  });

  it.each(["sweet", "special", "sweet wine", "sweets-snacks", "specialty-other"])(
    "doesn't match internal division identifiers for %s",
    (query) => {
      expect(searchBrands(directory, query).matches).toEqual([]);
    },
  );

  it.each([
    ["cleaner for glass", "windex"],
    ["bags for trash", "heritage-bag"],
    ["diapers for adults", "depend"],
    ["wine in a box", "franzia"],
    ["a bottle of water", "fiji-water"],
    ["the tea with ice", "arizona-beverage-company"],
    ["zip lock", "ziploc"],
    ["cotton ele", "cottonelle"],
    ["budweizr", "budweiser"],
    ["depends", "depend"],
    ["stella artios", "stella-artois"],
    ["barcadi", "bacardi"],
    ["cottonele", "cottonelle"],
    ["kleneex", "kleenex"],
    ["dranno", "drano"],
    ["enfaml", "enfamil"],
    ["ziplco", "ziploc"],
    ["michelob ultar", "michelob-ultra"],
  ])("matches buyer phrase or misspelling %s", (query, slug) => {
    expect(searchBrands(directory, query).matches.map((item) => item.slug)).toContain(slug);
  });

  it.each(["non-alcoholic", "non alcoholic", "nonalcoholic", "zero alcohol", "alcohol free"])(
    "treats %s as one product qualifier",
    (qualifier) => {
      expect(searchBrands(directory, qualifier + " beer").matches.map((item) => item.slug)).toEqual(
        ["budweiser-zero"],
      );
      expect(searchBrands(directory, qualifier + " drinks").matches).toEqual(
        directory.filter((item) => item.category_slug === "non-alcoholic"),
      );
    },
  );

  it("finds beverages when buyers ask for drinks", () => {
    expect(brandMatchesQuery(brand("Example", { summary: "Fruit beverages" }), "drinks")).toBe(
      true,
    );
  });

  it("doesn't add a fuzzy alternative when a buyer typed an exact name", () => {
    const exact = brand("Stela");
    expect(searchBrands([brand("Stella Artois"), exact], "stela").matches).toEqual([exact]);
  });

  it("keeps non-alcoholic products out of alcoholic results", () => {
    const results = searchBrands(directory, "alcoholic").matches;
    expect(results.some((item) => item.slug === "nutrl")).toBe(true);
    expect(
      results.some(
        (item) => item.slug === "budweiser-zero" || item.category_slug === "non-alcoholic",
      ),
    ).toBe(false);
  });

  it.each([
    "patrol",
    "hugging",
    "grade",
    "glare",
    "lightly",
    "brush",
    "bunch",
    "wineskin",
    "windowpane",
    "winder",
    "beech",
    "cooler",
    "lagger",
    "tequlia",
  ])("doesn't fuzzy-match common words or product terms for %s", (query) => {
    expect(searchBrands(directory, query).matches).toEqual([]);
  });

  it.each([
    "rose",
    "rosé",
    "cabernet",
    "cabernet sauvignon",
    "merlot",
    "chardonnay",
    "pinot",
    "pinot noir",
    "pinot grigio",
    "sauvignon",
    "sauvignon blanc",
    "red wine",
    "white wine",
    "sweet wine",
    "riesling",
    "champagne",
    "moscato",
    "malbec",
  ])("offers only the wine division for an unlisted style like %s", (query) => {
    expect(searchBrands(directory, query)).toMatchObject({
      browse: "wine",
      suggestion: null,
      matches: [],
    });
  });

  it.each([
    ["prosecco", "martini-and-rossi"],
    ["vermouth", "martini-and-rossi"],
    ["asti", "martini-and-rossi"],
    ["sparkling wine", "martini-and-rossi"],
    ["boxed wine", "franzia"],
  ])("keeps the exact match and wine division for %s", (query, slug) => {
    const result = searchBrands(directory, query);
    expect(result.browse).toBe("wine");
    expect(result.suggestion).toBeNull();
    expect(result.matches.map((item) => item.slug)).toEqual([slug]);
  });

  it.each(["craft beer", "ipa", "IPA beer"])("offers only the beer division for %s", (query) => {
    expect(searchBrands(directory, query)).toMatchObject({
      browse: "beer",
      suggestion: null,
      matches: [],
    });
  });

  it.each([
    ["hard seltzer", ["bud-light-seltzer", "michelob-ultra-seltzer", "nutrl"]],
    ["non alcoholic beer", ["budweiser-zero"]],
    ["korean beer", ["oriental-brewery"]],
    ["vermouth", ["martini-and-rossi"]],
    ["glass cleaner", ["windex"]],
    ["drain cleaner", ["drano"]],
    ["air freshener", ["glade"]],
    ["adult diapers", ["depend"]],
    ["beef jerky", ["werner-gourmet"]],
    ["pads", ["u-by-kotex"]],
    ["garbage bags", ["heritage-bag"]],
    ["laundry", ["shout"]],
    [
      "wisky",
      ["angels-envy", "black-velvet", "dewars", "elijah-craig", "evan-williams", "larceny"],
    ],
    ["stela", ["stella-artois"]],
    [
      "micheb",
      [
        "michelob-ultra",
        "michelob-amberbock",
        "michelob-ultra-pure-gold",
        "michelob-ultra-seltzer",
      ],
    ],
    ["tequi", ["patron"]],
    ["diap", ["depend", "huggies", "pull-ups"]],
  ] as const)("matches only the relevant brands for %s", (query, expected) => {
    expect(
      searchBrands(directory, query)
        .matches.map((item) => item.slug)
        .sort(),
    ).toEqual([...expected].sort());
  });

  it("finds lagers without treating every beer or seltzer as one", () => {
    const slugs = searchBrands(directory, "lager").matches.map((item) => item.slug);
    expect(slugs).toEqual(expect.arrayContaining(["budweiser", "stella-artois"]));
    expect(slugs).not.toContain("nutrl");
  });

  it.each(["draft", "draught", "keg", "draft beer"])(
    "preserves the availability notice for %s",
    (query) => {
      const { matches, beerFormat } = searchBrands(directory, query);
      expect(beerFormat).toBe(true);
      expect(matches).toEqual(directory.filter((item) => item.category_slug === "beer"));
    },
  );

  it("keeps literal name matches ahead of product matches and suppliers", () => {
    const items = [
      brand("Other", { supplier_name: "Glass Supply" }),
      brand("Windex"),
      brand("Glassworks"),
      brand("Glass"),
    ];
    expect(searchBrands(items, "glas").matches.map((item) => item.name)).toEqual([
      "Glassworks",
      "Glass",
      "Windex",
      "Other",
    ]);
    expect(searchBrands(items, "glass").matches.map((item) => item.name)).toEqual([
      "Glass",
      "Glassworks",
      "Windex",
      "Other",
    ]);
  });

  it("keeps a literal name ahead of a spelling variant", () => {
    const exact = brand("Bud Lite");
    const variant = brand("Bud Light");
    expect(searchBrands([variant, exact], "bud lite").matches).toEqual([exact, variant]);
  });

  it("never adds absent, unlisted or corporate brands for a product search", () => {
    expect(
      searchBrands(
        [
          brand("Example"),
          brand("Depend", { category_slug: "tobacco" }),
          brand("Huggies", { is_tobacco_corporate_only: true }),
        ],
        "diap",
      ).matches,
    ).toEqual([]);
    expect(brandProduct(brand("Sample", { slug: null }))).toBeUndefined();
    expect(brandProduct(brand("Unknown"))).toBeUndefined();
  });

  it("covers all 93 listed brands with a searchable product line", () => {
    expect(new Set(directory.map((item) => item.slug)).size).toBe(93);
    for (const item of directory) {
      const product = brandProduct(item);
      expect(product?.type, item.slug ?? "").toBeTruthy();
      expect(searchBrands([item], product!.type).matches).toEqual([item]);
    }
  });

  it.each(Object.entries(heldout))("held out: %s", (query, expected) => {
    const slugs = searchBrands(directory, query).matches.map((item) => item.slug);
    expect(slugs).toEqual(expect.arrayContaining(expected));
  });
});
