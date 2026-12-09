import type { PublicHistoryMilestone } from "./historyMilestones";
import { mediaUrl } from "./media";

export type CompanyKey = "ambros" | "marpac" | "shimbros" | "sopac";

export interface CompanyCrest {
  key: CompanyKey;
  name: string;
  /** Crest image in the public media bucket; Ambros uses the inline SVG crest instead. */
  crestObjectKey: string | null;
  crestWidth: number;
  crestHeight: number;
}

export const COMPANY_CRESTS: Record<CompanyKey, CompanyCrest> = {
  ambros: {
    key: "ambros",
    name: "Ambros Inc.",
    crestObjectKey: null,
    crestWidth: 88,
    crestHeight: 80,
  },
  marpac: {
    key: "marpac",
    name: "MarPac",
    crestObjectKey: "poc-v1/ambros-archive/marpac-logo.png",
    crestWidth: 80,
    crestHeight: 80,
  },
  shimbros: {
    key: "shimbros",
    name: "Shimbros International",
    crestObjectKey: "poc-v1/ambros-archive/shimbros-logo.png",
    crestWidth: 80,
    crestHeight: 80,
  },
  sopac: {
    key: "sopac",
    name: "SoPac",
    crestObjectKey: "poc-v1/ambros-archive/sopac-logo.png",
    crestWidth: 80,
    crestHeight: 44,
  },
};

export const COMPANY_KEYS: CompanyKey[] = ["ambros", "marpac", "shimbros", "sopac"];

export function crestUrl(company: CompanyKey): string | null {
  const key = COMPANY_CRESTS[company].crestObjectKey;
  return key ? mediaUrl(key) : null;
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
