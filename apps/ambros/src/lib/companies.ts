import type { PublicHistoryMilestone } from "./historyMilestones";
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
 * Which island company a road stop belongs to: MarPac at Saipan (1974), Shimbros at Palau
 * (1990), SoPac at American Samoa (2014), and Ambros for the Guam stops and "today".
 */
export function companyForMilestone(milestone: PublicHistoryMilestone | null): CompanyKey {
  if (!milestone) return "ambros";
  const text = `${milestone.era_slug} ${milestone.stop_location} ${milestone.title}`.toLowerCase();
  if (/all four|four island|four hubs|four companies/.test(text)) return "ambros";
  if (/sopac|samoa|pago/.test(text)) return "sopac";
  if (/marpac|saipan|cnmi|tinian|rota/.test(text)) return "marpac";
  if (/shimbros|palau|koror|malakal/.test(text)) return "shimbros";
  return "ambros";
}
