import { describe, expect, it } from "vitest";
import { STATIC_SITEMAP_PATHS, fetchApiSitemapPaths, renderSitemapXml } from "./sitemap";

const PAYLOADS: Record<string, unknown> = {
  "/api/v1/public/brands": {
    brands: [
      { slug: "bud-light", category_slug: "beer", is_tobacco_corporate_only: false },
      { slug: "some-tobacco", category_slug: "tobacco", is_tobacco_corporate_only: true },
      { slug: "Bad Slug!", category_slug: "beer" },
      { slug: null, category_slug: "wine" },
    ],
  },
  "/api/v1/public/events?site_scope=ambros": { events: [{ slug: "golf-classic" }] },
  "/api/v1/public/branches": { branches: [{ slug: "guam-hq" }] },
  "/api/v1/public/jobs": { jobs: [{ slug: "warehouse-lead" }] },
};

function fakeFetch(failing: string[] = []) {
  return async (url: string) => {
    const endpoint = url.replace("https://api.example.test", "");
    if (failing.includes(endpoint)) throw new Error("down");
    return PAYLOADS[endpoint];
  };
}

describe("fetchApiSitemapPaths", () => {
  it("lists brand, event, island company and job pages, minus tobacco and bad slugs", async () => {
    const result = await fetchApiSitemapPaths("https://api.example.test/", fakeFetch());
    expect(result.reachedApi).toBe(true);
    expect(result.paths).toEqual([
      "/brands/bud-light",
      "/events/golf-classic",
      "/oceania/guam-hq",
      "/careers/warehouse-lead/apply",
    ]);
  });

  it("drops only the failing endpoint's pages", async () => {
    const result = await fetchApiSitemapPaths(
      "https://api.example.test",
      fakeFetch(["/api/v1/public/jobs"]),
    );
    expect(result.paths).not.toContain("/careers/warehouse-lead/apply");
    expect(result.paths).toContain("/brands/bud-light");
  });

  it("doesn't call a non-https API", async () => {
    let called = false;
    const result = await fetchApiSitemapPaths("http://127.0.0.1:6402", async () => {
      called = true;
      return {};
    });
    expect(called).toBe(false);
    expect(result).toEqual({ paths: [], reachedApi: false });
  });
});

describe("renderSitemapXml", () => {
  it("writes absolute, de-duplicated URLs and never the tobacco division", () => {
    const xml = renderSitemapXml("https://ambrosguam.com/", [
      "/about",
      "/brands/tobacco",
      "/brands/x",
    ]);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain("<loc>https://ambrosguam.com/</loc>");
    expect(xml).toContain("<loc>https://ambrosguam.com/brands/x</loc>");
    expect(xml.match(/\/about</g)).toHaveLength(1);
    expect(xml).not.toContain("tobacco");
    expect(xml.match(/<url>/g)).toHaveLength(STATIC_SITEMAP_PATHS.length + 1);
  });
});
