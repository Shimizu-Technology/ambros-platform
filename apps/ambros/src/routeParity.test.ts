import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTE_META } from "./lib/routeMeta";

// Ties netlify.toml to App.tsx and ROUTE_META. The toml's last rule answers 404, so a route added
// to the app but not to the toml would render for visitors yet 404 for crawlers; and an old-URL
// 301/410 must never swallow a live route. Matching follows Netlify: first rule wins, the trailing
// slash is ignored, `:name` is one segment, and a splat is treated as also matching its bare path.

const APP_DIR = path.resolve(__dirname, "..");
const toml = fs.readFileSync(path.join(APP_DIR, "netlify.toml"), "utf8");
const appSource = fs.readFileSync(path.join(APP_DIR, "src/App.tsx"), "utf8");

interface Rule {
  from: string;
  to: string;
  status: number;
}

const RULES: Rule[] = toml
  .split("[[redirects]]")
  .slice(1)
  .map((block) => ({
    from: block.match(/from = "([^"]+)"/)?.[1] ?? "",
    to: block.match(/to = "([^"]+)"/)?.[1] ?? "",
    status: Number(block.match(/status = (\d+)/)?.[1] ?? 0),
  }));

function ruleMatches(from: string, pathname: string): boolean {
  const pattern = from
    .replace(/\/\*$/, "(?:/.*)?")
    .replace(/:[a-z]+/gi, "[^/]+")
    .replace(/\.(?!\*)/g, "\\.");
  return new RegExp(`^${pattern}/?$`, "i").test(pathname);
}

function firstRule(pathname: string): Rule | undefined {
  return RULES.find((rule) => ruleMatches(rule.from, pathname));
}

const APP_PATHS = [...appSource.matchAll(/<Route\s+path="([^"]+)"/g)]
  .map((m) => m[1]!)
  .filter((p) => p !== "*");

const sample = (pattern: string) => pattern.replace(/:[a-z]+/gi, "sample-slug");

describe("netlify.toml ↔ App.tsx ↔ ROUTE_META", () => {
  it("finds the app's routes", () => {
    expect(APP_PATHS.length).toBeGreaterThan(10);
  });

  it("serves every app route with a 200 rewrite (or its own redirect), never a 404 or 410", () => {
    for (const route of APP_PATHS) {
      if (route === "/") continue; // the prerendered index.html is a real file
      const rule = firstRule(sample(route));
      expect(rule, route).toBeDefined();
      expect([200, 302], `${route} → ${rule?.from}`).toContain(rule!.status);
    }
    // Real division and brand slugs too.
    for (const pathname of ["/brands/beer", "/brands/tobacco", "/careers/x/apply"]) {
      expect(firstRule(pathname)?.status, pathname).toBe(200);
    }
  });

  it("gives every ROUTE_META entry its own shell rule, and every app route a ROUTE_META entry", () => {
    for (const entry of ROUTE_META) {
      if (entry.pattern === "/") continue;
      const rule = firstRule(sample(entry.pattern));
      expect(rule?.to, entry.pattern).toBe(`/shells/${entry.shell}.html`);
    }
    const metaPatterns = ROUTE_META.map((entry) => sample(entry.pattern));
    for (const route of APP_PATHS) {
      if (route === "/current-guam") continue; // leaves for the Current Guam app
      const normalized = sample(route);
      expect(
        metaPatterns.some(
          (p) => p === normalized || firstRule(normalized)?.to.startsWith("/shells/"),
        ),
        route,
      ).toBe(true);
    }
  });

  it("keeps old-URL 301 and 410 rules off every live route", () => {
    const legacy = RULES.filter((rule) => rule.status === 301 || rule.status === 410);
    expect(legacy.length).toBeGreaterThan(20);
    for (const route of APP_PATHS) {
      for (const rule of legacy) {
        expect(ruleMatches(rule.from, sample(route)), `${rule.from} swallows ${route}`).toBe(false);
      }
    }
  });

  it("sends the known spam and old pages where the map says", () => {
    expect(firstRule("/history/slot-online/")?.status).toBe(410);
    expect(firstRule("/careers/mpo-slot/")?.status).toBe(410);
    expect(firstRule("/history/")).toMatchObject({ status: 301, to: "/about" });
    expect(firstRule("/products/")).toMatchObject({ status: 301, to: "/brands" });
    expect(firstRule("/no-such-page")).toMatchObject({ status: 404 });
  });
});
