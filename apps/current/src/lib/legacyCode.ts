import patterns from "../../../../api/config/legacy_reward_patterns.json";
import { rewardsMode } from "./rewardsMode";

// Preserve the source through the existing in-memory Join flow, even if a future
// legacy format overlaps the 28-character native alphabet.
const PREFIX = "legacy:";
const formats = patterns.map(({ code, ...shape }) => ({
  ...shape,
  regex: new RegExp(`^(?:${code})$`),
}));

export type Landing = Pick<Location, "pathname" | "hash"> &
  Partial<Pick<Location, "origin" | "search">>;

function matches(code: string, regex: RegExp) {
  return code.length <= 128 && /^[!-~]+$/.test(code) && regex.test(code);
}

export function legacyScan(loc: Landing): string | null {
  if (!loc.origin || !loc.search || loc.hash || rewardsMode() !== "native") return null;
  const params = new URLSearchParams(loc.search);
  // Only hermetic Playwright/dev builds serve this shape on loopback.
  const local = __DEMO_CONTENT__ && /^http:\/\/127\.0\.0\.1:\d+$/.test(loc.origin);
  let matchedShape = false;
  for (const pattern of formats) {
    if (!local && !pattern.origins.includes(loc.origin)) continue;
    if (loc.pathname !== pattern.path || !params.has(pattern.query)) continue;
    matchedShape = true;
    const code = params.get(pattern.query)!;
    // Scrub malformed landings too, but never submit an ambiguous value.
    if (params.size !== 1 || !matches(code, pattern.regex)) continue;
    return PREFIX + code;
  }
  return matchedShape ? PREFIX : null;
}

export function legacyPayload(value: string): string | null {
  if (!value.startsWith(PREFIX)) return null;
  const code = value.slice(PREFIX.length);
  return formats.some(({ regex }) => matches(code, regex)) ? code : "";
}
