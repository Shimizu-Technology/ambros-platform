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
  hero_eyebrow: "Est. 1949 · Guam · Saipan · Palau · American Samoa",
  hero_headline: "500 cases in 1949. All of Oceania today.",
  hero_subheadline:
    "Ambros Inc. is Guam's family-owned, veteran-owned wholesale distributor: 97 beverage, household and industrial brands, delivered across four island markets.",
  hero_then_label: "Tamuning · 1960s",
  hero_now_label: "Harmon · Today",
  hero_then_media: null,
  hero_now_media: null,
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  current_guam_bridge_copy:
    "Current Guam — Guam's 21+ guide to weekly events, promotions, and 12-pack rewards — is coming soon.",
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

export function getPublicApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  return "";
}

const UNGATED_CURRENT_GUAM_HOSTS = new Set(["currentguam.com", "www.currentguam.com"]);

export function resolveCurrentGuamTarget(
  overrideUrl?: string | null,
  platformMode: string = import.meta.env.VITE_PLATFORM_MODE ?? "",
): {
  href: string;
  isExternal: boolean;
} {
  const configured = (overrideUrl ?? import.meta.env.VITE_CURRENT_GUAM_URL ?? "").trim();
  if (configured.length > 0 && /^https?:\/\//i.test(configured)) {
    try {
      const parsed = new URL(configured);
      const hostname = parsed.hostname.toLowerCase();
      if (UNGATED_CURRENT_GUAM_HOSTS.has(hostname) && platformMode.trim() !== "production") {
        return { href: "/current-guam", isExternal: false };
      }
      return { href: configured, isExternal: true };
    } catch {
      return { href: "/current-guam", isExternal: false };
    }
  }
  return { href: "/current-guam", isExternal: false };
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
