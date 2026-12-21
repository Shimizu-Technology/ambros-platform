import type {
  PublicBrandDetailResponse,
  PublicBrandServiceMarketRef,
  PublicBrandTerritoryRef,
} from "./brands";
import { OCEANIA_HUB_LINKS } from "./oceania";

/**
 * One tone per division for the typographic mark a brand gets when it has no logo. Each is a
 * muted Heritage Mosaic colour that keeps paper text (#F4EFE6) at 5.7:1 or better.
 */
export const DIVISION_TONES: Record<string, string> = {
  beer: "#8A4512",
  wine: "#6B1E2C",
  liquor: "#3F2A1E",
  "non-alcoholic": "#1F5C57",
  "sweets-snacks": "#B71D20",
  "specialty-other": "#37424A",
};
const FALLBACK_TONE = "#1C1916";

export function divisionTone(categorySlug: string | null | undefined): string {
  return DIVISION_TONES[(categorySlug ?? "").trim().toLowerCase()] ?? FALLBACK_TONE;
}

const MINOR_WORDS = new Set(["a", "an", "and", "by", "de", "du", "la", "le", "of", "the", "&"]);

/** One or two initials for a brand's mark: "Bud Light Lime" → "BL", "U by Kotex" → "UK". */
export function brandInitials(name: string): string {
  const words = name
    .split(/[\s\-–—/]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const major = words.filter((word) => !MINOR_WORDS.has(word.toLowerCase()));
  const picked = (major.length > 0 ? major : words).slice(0, 2);
  const initials = picked.map((word) => Array.from(word)[0] ?? "").join("");
  return initials.toLocaleUpperCase() || "A";
}

/** "Guam", "Guam and Saipan", "Guam, Saipan and Palau". */
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Each island company's territory code, for the hubs the API didn't send (not carried). */
const HUB_TERRITORY_CODES: Record<string, string> = {
  "guam-hq": "GU",
  "saipan-marpac": "MP",
  "palau-shimbros": "PW",
  "american-samoa-sopac": "AS",
};

export interface IslandCoverage {
  slug: string;
  island: string;
  /** The territory code (GU, MP, PW, AS) shown in the island's badge. */
  code: string;
  /** The island company's name, from the API when it carries the brand. */
  company: string | null;
  carried: boolean;
}

/**
 * The four island companies in their usual order, each marked carried or not, from the brand's
 * territories. A territory outside the four (none exist today) is still listed, after them.
 */
export function islandCoverage(territories: readonly PublicBrandTerritoryRef[]): IslandCoverage[] {
  const bySlug = new Map(territories.map((t) => [t.slug, t]));
  const hubs: IslandCoverage[] = OCEANIA_HUB_LINKS.map((hub) => {
    const territory = bySlug.get(hub.slug);
    return {
      slug: hub.slug,
      island: hub.label,
      code: territoryCode(territory?.territory_code, HUB_TERRITORY_CODES[hub.slug], hub.label),
      company: territory ? companyName(territory.name) : null,
      carried: Boolean(territory),
    };
  });
  const known = new Set<string>(OCEANIA_HUB_LINKS.map((hub) => hub.slug));
  const extra = territories
    .filter((t) => !known.has(t.slug))
    .map((t) => ({
      slug: t.slug,
      island: t.name,
      code: territoryCode(t.territory_code, undefined, t.name),
      company: null,
      carried: true,
    }));
  return [...hubs, ...extra];
}

/** The API's code, else the hub's known code, else the name's first two letters. */
function territoryCode(
  fromApi: string | null | undefined,
  known: string | undefined,
  name: string,
) {
  const code = (fromApi ?? "").trim() || known || name.slice(0, 2);
  return code.toUpperCase();
}

/** "MarPac — Saipan (CNMI)" → "MarPac": the branch name without its island suffix. */
function companyName(branchName: string): string {
  const [company] = branchName.split(/\s+[—–-]\s+/);
  return (company ?? branchName).trim();
}

/** Market names without the region tag the chips used to carry: "Chuuk (FSM)" → "Chuuk". */
export function marketNames(markets: readonly PublicBrandServiceMarketRef[]): string[] {
  return markets.map((m) => m.name.replace(/\s*\((?:FSM|Marshall Islands)\)\s*$/i, "").trim());
}

/**
 * Plain facts for a brand with no description of its own: who supplies it, which division it
 * sits in, and where Ambros sells it. Only data the API sends; never invented copy.
 */
export function brandFactLede(detail: PublicBrandDetailResponse): string {
  const { brand, territories, service_markets: markets } = detail;
  const division = detail.division?.name ?? brand.category_name;
  const supplier = (brand.supplier_name ?? "").trim();
  const fromSupplier =
    supplier && supplier.toLowerCase() !== brand.name.trim().toLowerCase()
      ? `, from ${supplier},`
      : "";
  const sentences = [
    `Ambros Inc. distributes ${brand.name}${fromSupplier} in its ${division} division.`,
  ];

  const islands = islandCoverage(territories)
    .filter((row) => row.carried)
    .map((row) => row.island);
  if (islands.length > 0) {
    sentences.push(`Wholesale accounts can order it on ${joinList(islands)}.`);
  }
  const exports = marketNames(markets);
  if (exports.length > 0) sentences.push(`Ambros also exports it to ${joinList(exports)}.`);
  return sentences.join(" ");
}
