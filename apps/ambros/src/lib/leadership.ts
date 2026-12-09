import { getPublicApiBaseUrl, type PublicMediaAsset } from "./siteSettings";

/**
 * "Leadership today" (spec §2 item 4a). Names and photos load only from the API (private seed
 * or admin), never from this repo. `photo` is already filtered by the open-page rule on the
 * server; the client still only shows an https URL.
 */
export interface PublicLeadershipProfile {
  id: number;
  slug: string;
  name: string;
  title: string;
  generation_label: string | null;
  position: number;
  photo: PublicMediaAsset | null;
}

export async function fetchPublicLeadershipProfiles(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<{ status: "ok"; profiles: PublicLeadershipProfile[] } | { status: "error" }> {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  if (!normalized) return { status: "error" };
  try {
    const response = await fetch(`${normalized}/api/v1/public/leadership_profiles`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) return { status: "error" };
    const payload = (await response.json()) as { leadership_profiles?: PublicLeadershipProfile[] };
    if (!Array.isArray(payload?.leadership_profiles)) return { status: "error" };
    return {
      status: "ok",
      profiles: payload.leadership_profiles.filter(
        (p) => p && typeof p.name === "string" && typeof p.title === "string",
      ),
    };
  } catch {
    return { status: "error" };
  }
}

export function safeLeadershipPhotoUrl(profile: PublicLeadershipProfile): string | null {
  const url = profile.photo?.url ?? null;
  return url && /^https:\/\//i.test(url) ? url : null;
}
