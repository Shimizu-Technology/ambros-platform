import type { MapStopKey, PublicHistoryMilestone } from "./historyMilestones";
import type { PublicBranch } from "./oceania";
import type { PublicMediaAsset } from "./siteSettings";

export type CompanyKey = "ambros" | "marpac" | "shimbros" | "sopac";

export const COMPANY_NAMES: Record<CompanyKey, string> = {
  ambros: "Ambros Inc.",
  marpac: "MarPac",
  shimbros: "Shimbros International",
  sopac: "SoPac",
};

export const COMPANY_KEYS: CompanyKey[] = ["ambros", "marpac", "shimbros", "sopac"];

/** Branch hub that owns each company's crest (`branches.crest_media_id`). */
export const COMPANY_BRANCH_SLUGS: Record<CompanyKey, string> = {
  ambros: "guam-hq",
  marpac: "saipan-marpac",
  shimbros: "palau-shimbros",
  sopac: "american-samoa-sopac",
};

/** Truck livery for one company: company colours and name only, never a beverage brand. */
export interface CompanyLivery {
  /** Big side lettering on the box. */
  name: string;
  /** Cargo box body. */
  box: string;
  /** Side lettering; at least 4.5:1 against `box` (AA). */
  text: string;
  /** Speed-chevron stripe along the box. */
  stripe: string;
  /** Cab body and its darker lower panel / roof fairing / door seams. */
  cab: string;
  cabDark: string;
}

/**
 * Liveries keyed by branch slug, with colours sampled from each company's crest asset:
 * the Ambros crest crimson, MarPac blue (#0A56A8), Shimbros green (#259251) and SoPac copper
 * (#A26937). Box colours are darkened where needed so the white lettering stays AA (4.5:1+).
 */
export const COMPANY_LIVERY: Record<string, CompanyLivery> = {
  "guam-hq": {
    name: "AMBROS",
    box: "#FFFFFF",
    text: "#1C1916",
    stripe: "#E32627",
    cab: "#E32627",
    cabDark: "#B81D1E",
  },
  "saipan-marpac": {
    name: "MARPAC",
    box: "#0A56A8",
    text: "#FFFFFF",
    stripe: "#6898C9",
    cab: "#0A56A8",
    cabDark: "#073F7C",
  },
  "palau-shimbros": {
    name: "SHIMBROS",
    box: "#1E7A43",
    text: "#FFFFFF",
    stripe: "#4FA271",
    cab: "#259251",
    cabDark: "#1A6638",
  },
  "american-samoa-sopac": {
    name: "SOPAC",
    box: "#8A5527",
    text: "#FFFFFF",
    stripe: "#C08E55",
    cab: "#A26937",
    cabDark: "#7A4A22",
  },
};

export function liveryFor(company: CompanyKey): CompanyLivery {
  return COMPANY_LIVERY[COMPANY_BRANCH_SLUGS[company]] ?? COMPANY_LIVERY["guam-hq"]!;
}

/**
 * Crest photos come only from `/api/v1/public/branches` (`crest_media`), which the API serves
 * through the open-page rule. Ambros itself uses the inline vector crest, so it is never a
 * media slot here.
 */
export type CompanyCrestMap = Partial<Record<CompanyKey, PublicMediaAsset>>;

export function crestMapFromBranches(branches: PublicBranch[]): CompanyCrestMap {
  const map: CompanyCrestMap = {};
  for (const key of COMPANY_KEYS) {
    if (key === "ambros") continue;
    const branch = branches.find((b) => b.slug === COMPANY_BRANCH_SLUGS[key]);
    const crest = branch?.crest_media;
    if (crest?.url && /^https:\/\//i.test(crest.url)) map[key] = crest;
  }
  return map;
}

/**
 * Which island company a road stop belongs to, from the map place staff chose for it: MarPac at
 * Saipan, Shimbros at Palau, SoPac at American Samoa (with or without Harmon), and Ambros for
 * the Guam stops, "all four islands" and stops that aren't on the map.
 */
const COMPANY_FOR_MAP_STOP: Partial<Record<MapStopKey, CompanyKey>> = {
  saipan: "marpac",
  palau: "shimbros",
  american_samoa: "sopac",
  harmon_american_samoa: "sopac",
};

export function companyForMilestone(milestone: PublicHistoryMilestone | null): CompanyKey {
  const key = milestone?.map_stop;
  return (key && COMPANY_FOR_MAP_STOP[key]) || "ambros";
}
