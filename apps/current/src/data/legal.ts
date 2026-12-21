/**
 * Current Guam's Terms, Privacy and prize drawing Official Rules (slice L1). Staff write them on
 * the admin's Legal pages screen; the live client reads `GET /api/v1/public/current_legal_pages`,
 * once per visit (a failed load is tried again on the next page or tap). The same response carries
 * the member support contact (`member_support`), kept in lib/memberSupport for the footer and the
 * "Contact Current Guam" lines.
 *
 * There is no demo copy: a build without an API base shows the "couldn't load" state rather than
 * words staff never approved.
 */
import { getApiBaseUrl } from "../lib/config";
import { setMemberSupport } from "../lib/memberSupport";

export type LegalPageKey = "terms" | "privacy" | "official_rules";

export interface LegalPageText {
  markdown: string;
  /** When the words last changed (ISO), or null when not known. */
  updatedAt: string | null;
}

export type LegalPages = Record<LegalPageKey, LegalPageText>;

export const LEGAL_DEADLINE_MS = 8000;

const KEYS: LegalPageKey[] = ["terms", "privacy", "official_rules"];

function pageFrom(value: unknown): LegalPageText | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.markdown !== "string" || !row.markdown.trim()) return null;
  const updatedAt =
    typeof row.updated_at === "string" && !Number.isNaN(Date.parse(row.updated_at))
      ? row.updated_at
      : null;
  return { markdown: row.markdown, updatedAt };
}

/** The three pages, or null when the API is missing, slow, down or sends something else. */
export async function fetchLegalPages(
  baseUrl: string = getApiBaseUrl(),
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  deadlineMs: number = LEGAL_DEADLINE_MS,
): Promise<LegalPages | null> {
  if (!baseUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  try {
    const response = await fetchImpl(`${baseUrl}/api/v1/public/current_legal_pages`, {
      headers: { Accept: "application/json" },
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      legal_pages?: Record<string, unknown>;
      member_support?: unknown;
    };
    setMemberSupport(body?.member_support);
    const pages = body?.legal_pages;
    if (!pages || typeof pages !== "object") return null;
    const entries = KEYS.map((key) => [key, pageFrom(pages[key])] as const);
    if (entries.some(([, page]) => page === null)) return null;
    return Object.fromEntries(entries) as LegalPages;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let cached: Promise<LegalPages | null> | null = null;

/** One load per visit; a failed one is forgotten so the next call tries again. */
export function loadLegalPages(
  load: () => Promise<LegalPages | null> = () => fetchLegalPages(),
): Promise<LegalPages | null> {
  if (!cached) {
    cached = load().then((pages) => {
      if (!pages) cached = null;
      return pages;
    });
  }
  return cached;
}

/** For tests: forget the loaded pages. */
export function resetLegalPagesCache() {
  cached = null;
}
