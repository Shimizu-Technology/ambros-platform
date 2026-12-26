import { isPlaceholderBrandSummary, type PublicBrandItem } from "./brands";

// Keep word boundaries for "ice" vs "spiced", but also compare closed-up names
// so that e.g. "itoen", "pull ups" and "wind-ex" work.
function words(text: string): string[] {
  return (
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/\band\b/g, " ")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

// Only explicit variants can return cards automatically. A close spelling of
// any other name can offer a correction, never silently change the search.
const variants = new Map(
  Object.entries({
    ob: "Oriental Brewery",
    obbeer: "Oriental Brewery",
    budlite: "Bud Light",
    budzero: "Budweiser Zero",
    budwiser: "Budweiser",
    budwieser: "Budweiser",
    budlightplatnum: "Bud Light Platinum",
    michultra: "Michelob Ultra",
    michelobulta: "Michelob Ultra",
    michelobe: "Michelob",
    stelaartois: "Stella Artois",
    bacardy: "Bacardi",
    baccadi: "Bacardi",
    graygoose: "Grey Goose",
    alohamade: "Aloha Maid",
    hugies: "Huggies",
    huggys: "Huggies",
    kleenx: "Kleenex",
    kleenix: "Kleenex",
    ziplock: "Ziploc",
  }),
);

// Product vocabulary only enriches names in the filtered API response. It
// doesn't add brands or establish which items an island has in stock.
const products = new Map(
  Object.entries({
    "bud light": "light lite beer",
    "busch light": "light lite beer",
    "natural light": "light lite beer",
    "michelob ultra": "light lite beer",
    "kona brewing co": "ale",
    "kona big wave hibiscus": "ale",
    "golden road": "ale",
    "goose island": "ale",
    nutrl: "vodka seltzer",
    "grey goose": "vodka",
    "deep eddy": "vodka",
    patron: "tequila",
    bacardi: "rum",
    "bacardi spiced": "rum",
    "bombay sapphire": "gin",
    "angels envy": "whiskey bourbon",
    dewars: "whiskey whisky scotch",
    "elijah craig": "whiskey bourbon",
    larceny: "whiskey bourbon",
    "evan williams": "whiskey bourbon",
    "black velvet": "whiskey whisky",
    franzia: "boxed wine",
    "fiji water": "bottled water",
    qure: "bottled water",
    "aloha wai": "bottled water",
    "ito en": "green tea oi ocha",
    pokka: "green tea",
    "arizona beverage company": "iced tea",
    "aloha maid": "juice",
    "royal mills": "coffee",
    "lucky energy": "energy drink",
    huggies: "diapers",
    "pull ups": "diapers",
    enfamil: "baby infant formula",
    enfagrow: "baby infant formula",
    cottonelle: "toilet paper tissue",
    scott: "toilet paper tissue towels",
    kleenex: "tissue",
    ziploc: "bags",
    off: "bug spray",
    raid: "bug spray roach",
    "werner gourmet": "jerky snacks",
    "heritage bag": "trash bags",
    "kimberly clark professional": "gloves paper towels",
    diversey: "floor cleaner",
    taski: "floor cleaner",
  }),
);

// Fold only known product nouns, never an arbitrary brand ending in s.
const pluralProducts = new Set([
  "bags",
  "beers",
  "cleaners",
  "diapers",
  "drinks",
  "gloves",
  "seltzers",
  "snacks",
  "tissues",
  "towels",
  "wines",
]);

function singular(term: string) {
  return pluralProducts.has(term) ? term.slice(0, -1) : term;
}

function rank(brand: PublicBrandItem, terms: string[], query: string) {
  const name = words(brand.name);
  const compact = name.join("");
  if (compact === query) return 0;
  if (compact.startsWith(query)) return 1;
  if (name.some((_, i) => name.slice(i).join("").startsWith(query))) return 2;

  // A division label can group different products. "Beer & Seltzers"
  // identifies the division, but doesn't make every beer a seltzer.
  if (
    words(brand.category_name).join("") === query ||
    words(brand.category_slug).join("") === query
  )
    return 3;
  const product = words(products.get(name.join(" ")) ?? "");
  const fields = [...name, ...product, brand.category_slug].map(singular);
  if (brand.category_slug === "liquor") fields.push("spirits");
  if (brand.category_slug === "non-alcoholic") fields.push("beverages");
  if (brand.category_slug === "sweets-snacks") fields.push("household");
  if (brand.category_slug === "specialty-other") fields.push("industrial");
  if (terms.every((term) => fields.includes(term))) return 3;

  const summary = isPlaceholderBrandSummary(brand.summary, brand.supplier_name)
    ? ""
    : brand.summary;
  for (const field of [brand.supplier_name, brand.brand_family_id, summary, brand.tasting_notes]) {
    if (!field) continue;
    const tokens = words(field).map(singular);
    if (tokens.join("").startsWith(query) || terms.every((term) => tokens.includes(term))) return 4;
  }
  // A compound name such as Cutwater follows actual water brands.
  if (query.length >= 5 && compact.endsWith(query)) return 5;
  return Infinity;
}

// Edit distance is only used on an empty result set, with bounded input.
function distance(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++) {
      row.push(Math.min(row[j]! + 1, previous[j + 1]! + 1, previous[j]! + (a[i] === b[j] ? 0 : 1)));
    }
    previous = row;
  }
  return previous[b.length]!;
}

function closestName(brands: PublicBrandItem[], query: string) {
  if (query.length < 5 || query.length > 64) return null;
  let best = query.length >= 7 ? 2 : 1;
  let suggestion: string | null = null;
  for (const brand of brands) {
    const name = words(brand.name).join("");
    if (Math.abs(name.length - query.length) > best) continue;
    const edits = distance(query, name);
    if (edits <= best) {
      best = edits - 1;
      suggestion = brand.name;
    }
  }
  return suggestion;
}

export function searchBrands(brands: PublicBrandItem[], text: string) {
  const eligible = brands.filter(
    (b) => !b.is_tobacco_corporate_only && b.category_slug !== "tobacco",
  );
  const input = words(text);
  if (!input.length) return { matches: text.trim() ? [] : eligible, suggestion: null };
  const beerFormat = /^(?:draft beer|draught beer|kegs?|keg beer)$/.test(input.join(" "));
  const variant = beerFormat ? "beer" : variants.get(input.join(""));
  const terms = variant ? words(variant) : input;
  const query = terms.join("");
  const foldedTerms = terms.map(singular);
  const matches = eligible
    .map((brand) => ({ brand, score: rank(brand, foldedTerms, query) }))
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => a.score - b.score)
    .map((item) => item.brand);
  return { matches, beerFormat, suggestion: matches.length ? null : closestName(eligible, query) };
}
