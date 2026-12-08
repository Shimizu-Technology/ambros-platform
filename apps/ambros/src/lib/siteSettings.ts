export interface PublicMediaAsset {
  id: number;
  object_key: string;
  url: string | null;
  alt_text: string;
  license_status: "placeholder" | "needs_rights" | "licensed" | "ambros_official";
  usage_scope: "open_corporate" | "gated_alcohol" | "archival_corporate" | "current_guam";
}

export interface PublicSiteSettings {
  age_gate_copy_version: number;
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  hero_then_label: string;
  hero_now_label: string;
  hero_then_media: PublicMediaAsset | null;
  hero_now_media: PublicMediaAsset | null;
  responsible_drinking_notice: string;
  current_guam_bridge_copy: string;
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  footer_greeting: string;
  updated_at?: string;
}

export const DEFAULT_SITE_SETTINGS: PublicSiteSettings = {
  age_gate_copy_version: 1,
  hero_eyebrow: "Family-owned since 1949",
  hero_headline: "From a tin shack in Hagåtña to all of Oceania.",
  hero_subheadline:
    "In 1949, Ambrosio T. Shimizu co-founded Ambros with a single 500-case shipment. Four generations of his family later, we serve Guam, Saipan, Palau, and American Samoa.",
  hero_then_label: "Tamuning · 1960s",
  hero_now_label: "Harmon · Today",
  hero_then_media: null,
  hero_now_media: null,
  responsible_drinking_notice: "21+ · Please enjoy responsibly.",
  current_guam_bridge_copy:
    "Current Guam is Guam's dedicated 21+ guide to island events, promotions, and 12-pack rewards.",
  terms_markdown: [
    "# Terms of Use",
    "",
    "These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.",
    "",
    "## Responsible Beverage Marketing (21+)",
    "",
    "Beverage alcohol content is intended strictly for adults aged 21 and older in Guam and applicable Oceania territories. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.",
    "",
    "## Tobacco Corporate Information",
    "",
    "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.",
  ].join("\n"),
  privacy_markdown: [
    "# Privacy Policy",
    "",
    "Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.",
    "",
    "## Age Verification Cookies",
    "",
    "Age verification status is stored in a host-only cookie (ambros_age or cg_age) without retaining your date of birth.",
  ].join("\n"),
  applicant_privacy_notice:
    "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.",
  footer_greeting: "Håfa Adai!",
};

export const PREVIEW_CURRENT_GUAM_URL = "https://current.shimizu-technology.com";
export const PRODUCTION_CURRENT_GUAM_URL = "https://currentguam.com";

export function getPlatformMode(): string {
  const envMode = import.meta.env.VITE_PLATFORM_MODE;
  if (typeof envMode === "string" && envMode.trim().length > 0) {
    return envMode.trim().toLowerCase();
  }
  if (typeof __PLATFORM_MODE__ === "string" && __PLATFORM_MODE__.trim().length > 0) {
    return __PLATFORM_MODE__.trim().toLowerCase();
  }
  return "preview";
}

export function getPublicApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  return "";
}

const UNGATED_CURRENT_GUAM_HOSTS = new Set(["currentguam.com", "www.currentguam.com"]);

/**
 * Always resolves to an external URL for the standalone Current Guam site
 * (`https://current.shimizu-technology.com` in preview, `https://currentguam.com` in production).
 * Refuses un-gated `currentguam.com` outside production by routing to the gated preview host.
 */
export function resolveCurrentGuamTarget(
  overrideUrl?: string | null,
  platformMode: string = getPlatformMode(),
): {
  href: string;
  isExternal: true;
} {
  const normalizedMode = platformMode.trim().toLowerCase();
  const fallbackHref =
    normalizedMode === "production" ? PRODUCTION_CURRENT_GUAM_URL : PREVIEW_CURRENT_GUAM_URL;
  const configured = (overrideUrl ?? import.meta.env.VITE_CURRENT_GUAM_URL ?? "").trim();

  if (configured.length > 0 && /^https?:\/\//i.test(configured)) {
    try {
      const parsed = new URL(configured);
      const hostname = parsed.hostname.toLowerCase();
      if (UNGATED_CURRENT_GUAM_HOSTS.has(hostname) && normalizedMode !== "production") {
        return { href: PREVIEW_CURRENT_GUAM_URL, isExternal: true };
      }
      return { href: configured, isExternal: true };
    } catch {
      return { href: fallbackHref, isExternal: true };
    }
  }

  return { href: fallbackHref, isExternal: true };
}

export async function fetchPublicSiteSettings(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<PublicSiteSettings> {
  if (!baseUrl) {
    return DEFAULT_SITE_SETTINGS;
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/site_settings`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return DEFAULT_SITE_SETTINGS;
    }

    const payload = (await response.json()) as { site_settings?: Partial<PublicSiteSettings> };
    if (!payload?.site_settings || typeof payload.site_settings !== "object") {
      return DEFAULT_SITE_SETTINGS;
    }

    return {
      ...DEFAULT_SITE_SETTINGS,
      ...payload.site_settings,
    };
  } catch {
    return DEFAULT_SITE_SETTINGS;
  }
}
