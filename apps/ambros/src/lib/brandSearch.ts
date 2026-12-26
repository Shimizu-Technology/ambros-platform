import { brandProduct } from "./brandProducts";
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
    budweisr: "Budweiser",
    budwieser: "Budweiser",
    budlightplatnum: "Bud Light Platinum",
    michultra: "Michelob Ultra",
    michelobulta: "Michelob Ultra",
    michelobe: "Michelob",
    micheb: "Michelob",
    micelob: "Michelob",
    michlob: "Michelob",
    stela: "Stella",
    stelaartois: "Stella Artois",
    stellaartoys: "Stella Artois",
    petron: "Patrón",
    baccardi: "Bacardi",
    bacradi: "Bacardi",
    saphire: "Sapphire",
    fransia: "Franzia",
    bacardy: "Bacardi",
    baccadi: "Bacardi",
    graygoose: "Grey Goose",
    alohamade: "Aloha Maid",
    hugies: "Huggies",
    huggeis: "Huggies",
    cottonellee: "Cottonelle",
    huggys: "Huggies",
    kleenx: "Kleenex",
    windez: "Windex",
    kleeneks: "Kleenex",
    kleenix: "Kleenex",
    ziplok: "Ziploc",
    ziplock: "Ziploc",
  }),
);

// Fold only known product nouns, never an arbitrary brand ending in s.
const pluralProducts = new Set([
  "bags",
  "beers",
  "beverages",
  "briefs",
  "cleaners",
  "cocktails",
  "diapers",
  "drinks",
  "fresheners",
  "gloves",
  "lagers",
  "liners",
  "napkins",
  "pads",
  "seltzers",
  "snacks",
  "tissues",
  "towels",
  "wines",
]);

function productTerm(term: string) {
  if (term === "wisky") return "whisky";
  return pluralProducts.has(term) ? term.slice(0, -1) : term;
}

function matchesWords(terms: string[], fields: string[]) {
  return terms.every((term) => fields.some((word) => word.startsWith(term)));
}

function rank(brand: PublicBrandItem, terms: string[], query: string, literal: string) {
  const name = words(brand.name);
  const compact = name.join("");
  // A new listing may share a spelling with an alias. The actual name wins.
  if (compact === literal) return -2;
  if (compact.startsWith(literal)) return -1;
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
  const product = brandProduct(brand.slug);
  const fields = [...name, brand.category_slug];
  if (product) fields.push(...words(product.type), ...words(product.terms));
  if (brand.category_slug === "liquor") fields.push("spirits");
  if (brand.category_slug === "non-alcoholic") fields.push("beverages");
  if (brand.category_slug === "sweets-snacks") fields.push("household");
  if (brand.category_slug === "specialty-other") fields.push("industrial");
  if (matchesWords(terms, fields)) return 3;

  const summary = isPlaceholderBrandSummary(brand.summary, brand.supplier_name)
    ? ""
    : brand.summary;
  for (const field of [brand.supplier_name, brand.brand_family_id, summary, brand.tasting_notes]) {
    if (!field) continue;
    const tokens = words(field);
    if (tokens.join("").startsWith(query) || matchesWords(terms, tokens)) return 4;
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
  const beerFormat = /^(?:draft|draught|kegs?)(?: beer)?$/.test(input.join(" "));
  const literal = input.join("");
  const variant = beerFormat ? "beer" : variants.get(literal);
  const terms = variant
    ? words(variant)
    : input.flatMap((term) => words(variants.get(term) ?? term));
  const query = terms.join("");
  // Allow connectors inside a phrase, while keeping a standalone word searchable.
  const foldedTerms = terms
    .filter((term, i) => term !== "from" || i === 0 || i === terms.length - 1)
    .map(productTerm);
  const matches = eligible
    .map((brand) => ({ brand, score: rank(brand, foldedTerms, query, literal) }))
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => a.score - b.score)
    .map((item) => item.brand);
  return { matches, beerFormat, suggestion: matches.length ? null : closestName(eligible, query) };
}
