import { brandDetailUrl, takeEarlyResponse } from "./earlyRequests";
import { formatPageTitle } from "./pageTitle";
import { getPublicApiBaseUrl, type PublicMediaAsset } from "./siteSettings";

export const BRAND_DIVISION_SLUGS = [
  "beer",
  "wine",
  "liquor",
  "non-alcoholic",
  "sweets-snacks",
  "tobacco",
  "specialty-other",
] as const;

export type BrandDivisionSlug = (typeof BRAND_DIVISION_SLUGS)[number];

/**
 * The brands door heading. The brand count is live (the brands the directory lists right now);
 * the seven divisions are fixed, so their number stays in the words. Unknown count: no number.
 */
export function brandsDoorHeading(brandCount: number | null | undefined): string {
  return brandCount && brandCount > 0
    ? `${brandCount} ${brandCount === 1 ? "brand" : "brands"}. Seven divisions.`
    : "Seven divisions.";
}

/** The brand directory's intro line, with the live count when it's known. */
export function brandsDirectoryLede(brandCount: number | null | undefined): string {
  return brandCount && brandCount > 0
    ? `${brandCount} ${brandCount === 1 ? "brand" : "brands"} across seven divisions: the household names Ambros carries for Guam and the islands.`
    : "Brands across seven divisions: the household names Ambros carries for Guam and the islands.";
}

export function isBrandDivisionSlug(value: string): value is BrandDivisionSlug {
  return (BRAND_DIVISION_SLUGS as readonly string[]).includes(value);
}

export const TOBACCO_STATUTORY_NOTICE =
  "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).";

export const BRANDS_UNAVAILABLE_MESSAGE =
  "Brand portfolio information is temporarily unavailable. Please try again.";

export interface PublicBrandCategory {
  id: number;
  slug: BrandDivisionSlug;
  name: string;
  description: string | null;
  regulated_category: boolean;
  sort_order: number;
  brand_count: number;
}

export interface PublicBrandItem {
  id: number;
  slug: string | null;
  name: string;
  corporate_name?: string | null;
  supplier_name?: string | null;
  brand_family_id?: string | null;
  category_slug: BrandDivisionSlug;
  category_name: string;
  summary?: string | null;
  tasting_notes?: string | null;
  is_tobacco_corporate_only: boolean;
  statutory_notice?: string | null;
  logo_media?: PublicMediaAsset | null;
  hero_media?: PublicMediaAsset | null;
  new_until?: string | null;
  is_new_arrival: boolean;
  territory_slugs: string[];
  service_market_ids: number[];
  external_url?: string | null;
  featured: boolean;
  sort_order: number;
  updated_at?: string;
}

export interface PublicBrandOgMetadata {
  title: string;
  description: string;
  image_url: string | null;
  og_title: string;
  og_description: string;
  og_image: string | null;
  age_restricted: boolean;
}

export interface PublicBrandTerritoryRef {
  id: number;
  slug: string;
  name: string;
  territory_code: string;
}

export interface PublicBrandServiceMarketRef {
  id: number;
  slug: string;
  name: string;
  region_group: "fsm" | "marshall_islands";
}

/** The brand's division, as the detail endpoint sends it (older API builds leave it out). */
export interface PublicBrandDivision {
  slug: BrandDivisionSlug;
  name: string;
  description: string | null;
  brand_count: number;
}

/** A few other brands from the same division, closest first (never tobacco). */
export interface PublicRelatedBrand {
  id: number;
  slug: string;
  name: string;
  supplier_name?: string | null;
  brand_family_id?: string | null;
  category_slug: BrandDivisionSlug;
  category_name: string;
  logo_media?: PublicMediaAsset | null;
  is_new_arrival: boolean;
}

export interface PublicBrandDetailResponse {
  brand: PublicBrandItem;
  og: PublicBrandOgMetadata;
  territories: PublicBrandTerritoryRef[];
  service_markets: PublicBrandServiceMarketRef[];
  division?: PublicBrandDivision | null;
  related_brands?: PublicRelatedBrand[];
}

export type FetchBrandCategoriesResult =
  { status: "ok"; categories: PublicBrandCategory[] } | { status: "error"; message: string };

export type FetchBrandsResult =
  | { status: "ok"; brands: PublicBrandItem[]; guamDate: string; tobaccoNotice: string }
  | { status: "error"; message: string };

export type FetchBrandDetailResult =
  | { status: "ok"; data: PublicBrandDetailResponse }
  | { status: "not_found" }
  | { status: "error"; message: string };

/**
 * Folds text for brand search: accents and punctuation drop out and spaces close up, so
 * "patron" finds Patrón, "nutrl" finds NÜTRL and "jp chenet" finds JP. Chenet.
 */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** True when the brand's name, supplier, family or summary contains the folded query. */
export function brandMatchesQuery(brand: PublicBrandItem, query: string): boolean {
  const needle = foldSearchText(query);
  if (!needle) return true;
  return [brand.name, brand.supplier_name, brand.brand_family_id, brand.summary].some((field) =>
    foldSearchText(field ?? "").includes(needle),
  );
}

export interface FetchBrandsFilters {
  category?: string | null;
  q?: string | null;
  territory?: string | null;
  serviceMarketId?: number | null;
  newArrivals?: boolean;
  includeTobacco?: boolean;
}

export { upsertMetaTag } from "./ogMeta";

/**
 * The seed bundle gave every brand the same stand-in summary ("Distributed across Ambros
 * Inc.'s Pacific network by …"), and the API falls back to "… distributed by Ambros Inc. …".
 * Neither says anything about the brand, so pages hide them until real copy exists.
 */
const PLACEHOLDER_BRAND_SUMMARY_PATTERNS = [
  // The whole seed sentence (optionally with its stock second sentence), nothing more.
  /^distributed across ambros inc\.?[’']s pacific network(?: by (?:[^.]|\.(?=\S)){1,80})?\.(?: contact our island sales desk for trade availability and case pack options\.)?$/i,
  // The API fallback: "<Brand> distributed by Ambros Inc. across Guam and Oceania." (or the
  // newer "in Guam, Saipan, Palau and American Samoa.") with nothing after it.
  /^[^.]{1,120} distributed by ambros inc\. (?:across guam and oceania|in guam, saipan, palau and american samoa)\.$/i,
];

const PLACEHOLDER_SECOND_SENTENCE =
  " contact our island sales desk for trade availability and case pack options.";

/**
 * True when the summary is empty or one of the stand-in sentences. Given the brand's supplier,
 * it also recognises the seed sentence for any supplier name, including ones the patterns above
 * can't span (a name with ". " inside, such as "Island Tea Co. (Hawaii)").
 */
export function isPlaceholderBrandSummary(
  summary: string | null | undefined,
  supplierName?: string | null,
): boolean {
  const text = (summary ?? "").trim();
  if (!text) return true;
  if (PLACEHOLDER_BRAND_SUMMARY_PATTERNS.some((pattern) => pattern.test(text))) return true;
  const supplier = (supplierName ?? "").trim();
  if (!supplier) return false;
  const normalized = text.replace(/’/g, "'").toLowerCase();
  const seed = `distributed across ambros inc.'s pacific network by ${supplier.toLowerCase()}.`;
  return normalized === seed || normalized === `${seed}${PLACEHOLDER_SECOND_SENTENCE}`;
}

export function isSafeExternalHttpsUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export async function fetchPublicBrandCategories(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<FetchBrandCategoriesResult> {
  if (!baseUrl) {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/brand_categories`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
    }
    const payload = (await response.json()) as { brand_categories?: PublicBrandCategory[] };
    const categories = Array.isArray(payload.brand_categories) ? payload.brand_categories : [];
    return { status: "ok", categories };
  } catch {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }
}

export async function fetchPublicBrands(
  filters: FetchBrandsFilters = {},
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<FetchBrandsResult> {
  if (!baseUrl) {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }

  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.q && filters.q.trim().length > 0) params.set("q", filters.q.trim());
  if (filters.territory) params.set("territory", filters.territory);
  if (typeof filters.serviceMarketId === "number") {
    params.set("service_market_id", String(filters.serviceMarketId));
  }
  if (filters.newArrivals) params.set("new_arrivals", "true");
  if (filters.includeTobacco) params.set("include_tobacco", "true");

  const queryString = params.toString();
  const url = `${baseUrl}/api/v1/public/brands${queryString ? `?${queryString}` : ""}`;

  try {
    const response = await fetch(url, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
    }
    const payload = (await response.json()) as {
      brands?: PublicBrandItem[];
      guam_date?: string;
      tobacco_statutory_notice?: string;
    };
    return {
      status: "ok",
      brands: Array.isArray(payload.brands) ? payload.brands : [],
      guamDate: typeof payload.guam_date === "string" ? payload.guam_date : "",
      tobaccoNotice:
        typeof payload.tobacco_statutory_notice === "string"
          ? payload.tobacco_statutory_notice
          : TOBACCO_STATUTORY_NOTICE,
    };
  } catch {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }
}

export async function fetchPublicBrandDetail(
  slug: string,
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<FetchBrandDetailResult> {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) {
    return { status: "not_found" };
  }
  if (!baseUrl) {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }

  try {
    const url = brandDetailUrl(baseUrl, normalized);
    // On a cold load the entry script has usually asked already (lib/earlyRequests.ts).
    const response = await (takeEarlyResponse(url) ??
      fetch(url, { signal, headers: { Accept: "application/json" } }));
    if (response.status === 404) {
      return { status: "not_found" };
    }
    if (!response.ok) {
      return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
    }
    const payload = (await response.json()) as PublicBrandDetailResponse;
    if (!payload?.brand) {
      return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
    }
    // A thinner answer (an older API, a stub) still draws the page: missing lists are empty, and
    // missing sharing tags fall back to the brand's own name and summary.
    const title = formatPageTitle(payload.brand.name);
    const { summary, supplier_name: supplier } = payload.brand;
    const description = isPlaceholderBrandSummary(summary, supplier) ? "" : (summary ?? "").trim();
    return {
      status: "ok",
      data: {
        ...payload,
        og: payload.og ?? {
          title,
          description,
          image_url: null,
          og_title: title,
          og_description: description,
          og_image: null,
          age_restricted: false,
        },
        territories: Array.isArray(payload.territories) ? payload.territories : [],
        service_markets: Array.isArray(payload.service_markets) ? payload.service_markets : [],
        related_brands: Array.isArray(payload.related_brands) ? payload.related_brands : [],
      },
    };
  } catch {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }
}
