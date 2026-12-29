import type { PublicBrandItem } from "./brands";

// Enrich the public API's slugs only. These are product categories, never stock
// or format guarantees. Keep search synonyms out of the visible product line.
function product(type: string, terms = "") {
  return { type, terms };
}

const lager = product("Lager beer");
const light = product("Light lager beer", "lite");
const ale = product("Beer", "ale brewing brewery");
const seltzer = product("Hard seltzer", "alcoholic seltzer");
const wine = product("Wine", "winery vineyard");
const bourbon = product("Bourbon whiskey", "whisky");
const water = product("Bottled water", "drinking water");

const bySlug = new Map(
  Object.entries({
    "bud-light": light,
    budweiser: lager,
    "kona-brewing-co": ale,
    "michelob-ultra": light,
    nutrl: product("Hard seltzer with vodka", "alcoholic seltzer"),
    "stella-artois": lager,
    "arizona-hard": product("Hard tea", "alcoholic tea"),
    "bud-ice": lager,
    "bud-light-lime": light,
    "bud-light-orange": light,
    "bud-light-platinum": light,
    "bud-light-seltzer": seltzer,
    "budweiser-zero": product("Non-alcoholic beer"),
    busch: lager,
    "busch-ice": lager,
    "busch-light": light,
    "golden-road": ale,
    "goose-island": ale,
    "kona-big-wave-hibiscus": ale,
    "michelob-amberbock": product("Bock beer", "lager"),
    "michelob-ultra-pure-gold": light,
    "michelob-ultra-seltzer": seltzer,
    "natural-ice": lager,
    "natural-light": light,
    "oriental-brewery": product("Korean beer", "korea ob"),
    ritas: product("Malt beverages", "malt drink"),
    "rolling-rock": lager,

    "bread-and-butter": wine,
    justin: wine,
    "michael-david-winery": wine,
    "wente-family-vineyards": wine,
    "angels-ink": wine,
    calvet: wine,
    "cupcake-vineyards": wine,
    franzia: product("Boxed wine", "box wine"),
    grandial: wine,
    "hayes-ranch": wine,
    ironstone: wine,
    "jp-chenet": wine,
    "leaping-horse-vineyards": wine,
    "martini-and-rossi": product("Vermouth and sparkling wine", "fortified wine asti prosecco"),
    "mogen-david": wine,
    osmosis: wine,
    "rutherford-wine-company": wine,
    "stone-valley": wine,
    zolo: wine,

    "angels-envy": bourbon,
    bacardi: product("Rum"),
    "bombay-sapphire": product("Gin"),
    cutwater: product("Canned cocktails", "ready to drink mixed drinks"),
    "grey-goose": product("Vodka"),
    patron: product("Tequila"),
    "bacardi-spiced": product("Spiced rum"),
    "black-velvet": product("Whisky", "whiskey"),
    conciere: product("Spirits", "liquor"),
    "deep-eddy": product("Vodka"),
    dewars: product("Scotch whisky", "whiskey"),
    "elijah-craig": bourbon,
    "evan-williams": bourbon,
    larceny: bourbon,

    "aloha-maid": product("Juice drinks", "fruit juice"),
    "arizona-beverage-company": product("Iced tea", "ice tea"),
    "fiji-water": water,
    "ito-en": product("Green tea", "oi ocha"),
    "lucky-energy": product("Energy drinks", "energy beverages"),
    "aloha-wai": water,
    pokka: product("Canned coffee and tea", "green tea ready to drink coffee"),
    qure: water,
    "royal-mills": product("Coffee"),

    cottonelle: product("Toilet paper", "bathroom bath tissue"),
    enfamil: product("Infant formula", "baby milk formula"),
    huggies: product("Baby diapers", "nappies nappy"),
    kleenex: product("Facial tissues", "face tissue"),
    windex: product("Glass cleaner", "window cleaner spray"),
    ziploc: product("Food storage bags", "plastic resealable bags"),
    depend: product("Adult incontinence underwear", "adult diapers briefs"),
    drano: product("Drain cleaner", "clog remover drain opener"),
    enfagrow: product("Toddler drinks", "toddler milk"),
    fantastik: product("All-purpose cleaner", "multipurpose cleaner"),
    glade: product("Air fresheners", "room fragrance"),
    off: product("Insect repellent", "bug spray mosquito repellent"),
    pledge: product("Furniture polish", "dusting furniture cleaner"),
    "pull-ups": product("Training pants", "diapers potty training"),
    raid: product("Insect spray", "bug spray roach cockroach insecticide"),
    scott: product("Toilet paper and paper towels", "bath tissue"),
    "scrubbing-bubbles": product("Bathroom cleaner", "bath shower cleaner"),
    shout: product("Laundry stain remover", "clothes stain treatment"),
    "u-by-kotex": product(
      "Period care",
      "menstrual sanitary pads napkins tampons liners feminine hygiene",
    ),
    "werner-gourmet": product("Jerky", "snacks"),

    diversey: product("Commercial cleaning supplies", "floor cleaner sanitation janitorial"),
    "kimberly-clark-professional": product(
      "Workplace paper, hygiene and safety products",
      "protective gloves paper towels",
    ),
    "heritage-bag": product("Trash bags", "garbage bags bin liners can liners refuse sacks"),
    taski: product("Floor cleaning equipment", "floor cleaner janitorial"),
  }),
);

// Keep word boundaries for "ice" vs "spiced", but also compare closed-up names
// so that e.g. "itoen", "pull ups" and "wind-ex" work.
export function brandWords(text: string): string[] {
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

// Index the same keys without punctuation, accents or the optional "and".
// A stable slug wins when staff edit a display name, and vice versa.
const byName = new Map([...bySlug].map(([slug, item]) => [brandWords(slug).join(""), item]));

export function brandProduct(brand: Pick<PublicBrandItem, "slug" | "name">) {
  return bySlug.get(brand.slug ?? "") ?? byName.get(brandWords(brand.name).join(""));
}

const productWords = new Set(
  [...bySlug.values()].flatMap(({ type, terms }) => brandWords(type + " " + terms)),
);

export function isProductWord(word: string) {
  return productWords.has(word);
}
