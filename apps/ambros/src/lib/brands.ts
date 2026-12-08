import { AGE_GATE_STYLES } from "@ambros/age-gate";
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

export const REGULATED_DIVISION_SLUGS: ReadonlySet<string> = new Set([
  "beer",
  "wine",
  "liquor",
  "tobacco",
]);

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
  slug: string;
  name: string;
  supplier_name?: string | null;
  brand_family_id?: string | null;
  category_slug: BrandDivisionSlug;
  category_name: string;
  summary?: string | null;
  tasting_notes?: string | null;
  age_gate_21: boolean;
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

export interface PublicBrandDetailResponse {
  brand: PublicBrandItem;
  og: PublicBrandOgMetadata;
  territories: PublicBrandTerritoryRef[];
  service_markets: PublicBrandServiceMarketRef[];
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

export interface FetchBrandsFilters {
  category?: string | null;
  q?: string | null;
  territory?: string | null;
  serviceMarketId?: number | null;
  newArrivals?: boolean;
  includeTobacco?: boolean;
}

export function ensureAgeGateStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("ambros-age-gate-styles")) return;
  const style = document.createElement("style");
  style.id = "ambros-age-gate-styles";
  style.textContent = AGE_GATE_STYLES;
  document.head.appendChild(style);
}

export function upsertMetaTag(
  selector: string,
  attrName: "name" | "property",
  attrValue: string,
  content: string | null,
): () => void {
  if (typeof document === "undefined") return () => {};
  let tag = document.head.querySelector<HTMLMetaElement>(selector);
  const existed = Boolean(tag);
  const previousContent = tag?.getAttribute("content") ?? null;

  if (content === null) {
    if (tag) {
      tag.remove();
    }
    return () => {
      if (existed) {
        const restored = document.createElement("meta");
        restored.setAttribute(attrName, attrValue);
        if (previousContent !== null) {
          restored.setAttribute("content", previousContent);
        }
        document.head.appendChild(restored);
      }
    };
  }

  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attrName, attrValue);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);

  return () => {
    if (!tag) return;
    if (!existed) {
      tag.remove();
    } else if (previousContent === null) {
      tag.removeAttribute("content");
    } else {
      tag.setAttribute("content", previousContent);
    }
  };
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
    const response = await fetch(
      `${baseUrl}/api/v1/public/brands/${encodeURIComponent(normalized)}`,
      {
        signal,
        headers: { Accept: "application/json" },
      },
    );
    if (response.status === 404) {
      return { status: "not_found" };
    }
    if (!response.ok) {
      return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
    }
    const payload = (await response.json()) as PublicBrandDetailResponse;
    if (!payload.brand) {
      return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
    }
    return { status: "ok", data: payload };
  } catch {
    return { status: "error", message: BRANDS_UNAVAILABLE_MESSAGE };
  }
}
