import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchLegalPages, loadLegalPages, resetLegalPagesCache, type LegalPages } from "./legal";

const API = "https://api.current-e2e.invalid";

function respond(body: unknown, status = 200) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

const ROW = (markdown: string, updated_at: string | null = "2026-12-11T03:00:00Z") => ({
  markdown,
  updated_at,
});

describe("fetchLegalPages (slice L1)", () => {
  it("reads the three pages and their Last updated dates", async () => {
    const fetchImpl = respond({
      legal_pages: {
        terms: ROW("# Points\n\nSynthetic terms."),
        privacy: ROW("# What we collect", "not a date"),
        official_rules: ROW("# Free entry by mail"),
      },
    });
    const pages = await fetchLegalPages(API, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      `${API}/api/v1/public/current_legal_pages`,
      expect.objectContaining({ credentials: "omit" }),
    );
    expect(pages).toEqual({
      terms: { markdown: "# Points\n\nSynthetic terms.", updatedAt: "2026-12-11T03:00:00Z" },
      privacy: { markdown: "# What we collect", updatedAt: null },
      official_rules: { markdown: "# Free entry by mail", updatedAt: "2026-12-11T03:00:00Z" },
    });
  });

  it("gives null (the couldn't-load state) without an API, on errors and on a missing page", async () => {
    expect(await fetchLegalPages("", respond({}))).toBeNull();
    expect(await fetchLegalPages(API, respond({}, 500))).toBeNull();
    expect(await fetchLegalPages(API, vi.fn().mockRejectedValue(new Error("offline")))).toBeNull();
    expect(
      await fetchLegalPages(
        API,
        respond({ legal_pages: { terms: ROW("x"), privacy: ROW("  "), official_rules: ROW("y") } }),
      ),
    ).toBeNull();
  });
});

describe("loadLegalPages", () => {
  afterEach(() => resetLegalPagesCache());

  const PAGES: LegalPages = {
    terms: { markdown: "# Terms", updatedAt: null },
    privacy: { markdown: "# Privacy", updatedAt: null },
    official_rules: { markdown: "# Rules", updatedAt: null },
  };

  it("loads once per visit and shares the result between pages", async () => {
    const load = vi.fn().mockResolvedValue(PAGES);
    expect(await loadLegalPages(load)).toBe(PAGES);
    expect(await loadLegalPages(load)).toBe(PAGES);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed load, so the next page or Try again asks the API again", async () => {
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(PAGES);
    expect(await loadLegalPages(load)).toBeNull();
    expect(await loadLegalPages(load)).toBe(PAGES);
    expect(await loadLegalPages(load)).toBe(PAGES);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("starts over after a reset", async () => {
    const load = vi.fn().mockResolvedValue(PAGES);
    await loadLegalPages(load);
    resetLegalPagesCache();
    await loadLegalPages(load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
