import { legacyFormats } from "./legacyPatterns";
import { rewardsMode } from "./rewardsMode";

// Preserve the source even for formats that overlap the native alphabet.
const PREFIX = "legacy:";

export type Landing = Pick<Location, "pathname" | "hash"> &
  Partial<Pick<Location, "origin" | "search">>;

function matches(code: string, regex: RegExp) {
  return code.length <= 128 && /^[!-~]+$/.test(code) && regex.test(code);
}

export function bareLegacyCode(code: string): string | null {
  if (rewardsMode() !== "native") return null;
  return legacyFormats.some(({ regex }) => matches(code, regex)) ? PREFIX + code : null;
}

export function legacyScan(loc: Landing): string | null {
  if (!loc.origin || rewardsMode() !== "native") return null;
  const params = new URLSearchParams(loc.search);
  // Only hermetic Playwright/dev builds serve this shape on loopback.
  const local = __DEMO_CONTENT__ && /^http:\/\/127\.0\.0\.1:\d+$/.test(loc.origin);
  let matchedShape = false;
  for (const pattern of legacyFormats) {
    if (!local && !pattern.origins.includes(loc.origin)) continue;
    let code: string;
    if (pattern.query) {
      if (loc.pathname !== pattern.path || !params.has(pattern.query)) continue;
      matchedShape = true;
      if (params.size !== 1) continue;
      code = params.get(pattern.query)!;
    } else {
      const prefix = pattern.path.replace(/:code$/, "");
      if (!loc.pathname.startsWith(prefix)) continue;
      matchedShape = true;
      if (loc.search) continue;
      try {
        code = decodeURIComponent(loc.pathname.slice(prefix.length));
      } catch {
        continue;
      }
    }
    if (!loc.hash && matches(code, pattern.regex)) return PREFIX + code;
  }
  // Scrub malformed landings too. The empty payload is never saved or claimed.
  return matchedShape ? PREFIX : null;
}

export function legacyPayload(value: string): string | null {
  if (!value.startsWith(PREFIX)) return null;
  const code = value.slice(PREFIX.length);
  return bareLegacyCode(code) ? code : "";
}
