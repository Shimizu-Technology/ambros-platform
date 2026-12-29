import { brandProduct, brandWords, isProductWord } from "./brandProducts";
import { isPlaceholderBrandSummary, type PublicBrandItem } from "./brands";

// Normalize the full qualifier before splitting phrases. Otherwise the word
// "alcoholic" also matches a product explicitly described as non-alcoholic.
function words(text: string) {
  return brandWords(
    text.replace(
      /\b(?:non[\s-]*alcoholic|zero[\s-]+alcohol|alcohol[\s-]+free)\b/gi,
      "nonalcoholic",
    ),
  );
}

const connectors = new Set(["for", "from", "in", "a", "of", "the", "with"]);

// A public division can group different products. For example, a beer
// doesn't become a seltzer just because they share a division.
const divisions: Record<PublicBrandItem["category_slug"], string[]> = {
  beer: ["beer"],
  wine: ["wine"],
  liquor: ["liquor", "spirits"],
  "non-alcoholic": ["nonalcoholic", "beverages"],
  "sweets-snacks": ["household", "family"],
  "specialty-other": ["industrial", "solutions"],
  tobacco: [],
};

// Abbreviations, phonetic spellings and short forms outside the typo rules.
const variants = new Map(
  Object.entries({
    beefjerky: "jerky",
    ob: "Oriental Brewery",
    obbeer: "Oriental Brewery",
    budlite: "Bud Light",
    budzero: "Budweiser Zero",
    budlightplatnum: "Bud Light Platinum",
    michultra: "Michelob Ultra",
    michelobulta: "Michelob Ultra",
    micheb: "Michelob",
    petron: "Patrón",
    baccadi: "Bacardi",
    graygoose: "Grey Goose",
    alohamade: "Aloha Maid",
    huggys: "Huggies",
  }),
);

// Fold only known product nouns, never an arbitrary brand ending in s.
const pluralProducts = new Set([
  "adults",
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

function matchesWord(term: string, fields: string[]) {
  return fields.some(
    (word) => word.startsWith(term) || (term === "drink" && word.startsWith("beverage")),
  );
}

function productFields(brand: PublicBrandItem) {
  const product = brandProduct(brand);
  const division = divisions[brand.category_slug] ?? [];
  return product ? [...division, ...words(product.type), ...words(product.terms)] : division;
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

  if (words(brand.category_name).join("") === query && brand.category_name !== brand.category_slug)
    return 3;
  const fields = [...name, ...productFields(brand)];
  if (terms.every((term) => matchesWord(term, fields))) return 3;

  const summary = isPlaceholderBrandSummary(brand.summary, brand.supplier_name)
    ? ""
    : brand.summary;
  for (const field of [brand.supplier_name, brand.brand_family_id, summary, brand.tasting_notes]) {
    if (!field) continue;
    const tokens = words(field);
    if (tokens.join("").startsWith(query) || terms.every((term) => matchesWord(term, tokens)))
      return 4;
  }
  // A compound name such as Cutwater follows actual water brands.
  if (query.length >= 5 && compact.endsWith(query)) return 5;
  return Infinity;
}

// Bounded edit distance, counting an adjacent letter swap as one typo.
function distance(a: string, b: string) {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++) {
      let cost = Math.min(
        row[j]! + 1,
        previous[j + 1]! + 1,
        previous[j]! + (a[i] === b[j] ? 0 : 1),
      );
      if (i && j && a[i] === b[j - 1] && a[i - 1] === b[j]) {
        cost = Math.min(cost, beforePrevious[j - 1]! + 1);
      }
      row.push(cost);
    }
    beforePrevious = previous;
    previous = row;
  }
  return previous[b.length]!;
}

// Ordinary words that occur in or close to directory names need literal
// matching. In particular "patrol" is one edit from a tequila brand.
const ordinaryWords = new Set(
  `
  alpha angels black bread brewery brewing bunch butter butch calves company
  concierge cupcake depend diverse diversely drank energy family fantastic
  glade golden goose gourmet grade glare heritage horse hugging island larceny
  leaping light lucky natural orange patron patrol pledge polka ranch rolling
  royal scout shout spiced stone valley velvet water winded winder winery
`
    .trim()
    .split(/\s+/),
);

function nameTypo(term: string, word: string) {
  if (term.length < 5 || word.length < 5 || !word.startsWith(term.slice(0, 2))) return false;
  if (
    ordinaryWords.has(term) ||
    ordinaryWords.has(word) ||
    isProductWord(term) ||
    isProductWord(word)
  )
    return false;
  // Allow two edits in longer words, or a displaced middle letter when
  // both ends of a seven-letter name are intact.
  const limit =
    Math.max(term.length, word.length) >= 8 || (word.length >= 7 && term.endsWith(word.slice(-2)))
      ? 2
      : 1;
  return Math.abs(term.length - word.length) <= limit && distance(term, word) <= limit;
}

function matchesMisspelledName(brand: PublicBrandItem, terms: string[]) {
  // Remove only literal product or division prefixes for this brand. At
  // least one term must still identify the name, even if it was split.
  const fields = productFields(brand);
  const nameTerms = terms.filter((term) => !matchesWord(term, fields));
  if (!nameTerms.length) return false;

  const name = words(brand.name);
  if (nameTerms.length > 1 && name.some((word) => nameTypo(nameTerms.join(""), word))) return true;
  return nameTerms.every((term) =>
    name.some((word) => word.startsWith(term) || term === word + "s" || nameTypo(term, word)),
  );
}

function closestName(brands: PublicBrandItem[], query: string) {
  if (query.length < 5 || query.length > 64 || ordinaryWords.has(query) || isProductWord(query))
    return null;
  let best = query.length >= 7 ? 2 : 1;
  let suggestion: string | null = null;
  for (const brand of brands) {
    const name = words(brand.name).join("");
    if (name.length < 5 || ordinaryWords.has(name) || Math.abs(name.length - query.length) > best)
      continue;
    const edits = distance(query, name);
    if (edits <= best) {
      best = edits - 1;
      suggestion = brand.name;
    }
  }
  return suggestion;
}

// Offer a route to the division without treating a style as a product
// of every brand in it. Keep the link even when a specific listing matches.
const wineTerms = new Set(
  `wine wines rose cabernet merlot chardonnay pinot sauvignon riesling malbec
   moscato syrah shiraz zinfandel prosecco champagne vermouth asti bordeaux
   burgundy chianti sangiovese gewurztraminer tempranillo grenache sherry
   port sangria cava viognier chenin gamay muscat lambrusco`.split(/\s+/),
);

function browseDivision(input: string[]) {
  if (/^(?:craft beers?|ipas?(?: beer)?|india pale ale)$/.test(input.join(" "))) return "beer";
  if (input.some((term) => wineTerms.has(term))) return "wine";
  return null;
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
  const meaningful = terms.filter((term) => !connectors.has(term));
  const foldedTerms = (meaningful.length ? meaningful : terms).map(productTerm);
  const matches = eligible
    .map((brand) => ({ brand, score: rank(brand, foldedTerms, query, literal) }))
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => a.score - b.score)
    .map((item) => item.brand);
  // Only recover typos after literal, product and supplier matching fails.
  // Never edit a product description, supplier, division or free text.
  if (!matches.length && query.length <= 64) {
    matches.push(...eligible.filter((brand) => matchesMisspelledName(brand, foldedTerms)));
  }
  return {
    matches,
    beerFormat,
    browse: browseDivision(input),
    suggestion: matches.length ? null : closestName(eligible, query),
  };
}
