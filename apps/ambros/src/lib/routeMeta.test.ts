import { describe, expect, it } from "vitest";
import {
  DEFAULT_SITE_URL,
  ROUTE_META,
  canonicalUrlFor,
  normalizeSiteUrl,
  renderRouteShell,
  resolveRouteMeta,
} from "./routeMeta";

const HEAD = `<head>
    <title>Ambros Inc. — Generations serving Micronesia</title>
    <meta
      name="description"
      content="Default"
    />
    <meta property="og:title" content="Default" />
    <meta property="og:description" content="Default" />
    <meta name="twitter:title" content="Default" />
    <meta name="twitter:description" content="Default" />
    <link rel="canonical" href="https://ambrosguam.com/" />
    <meta property="og:url" content="https://ambrosguam.com/" />
  </head>`;

describe("resolveRouteMeta", () => {
  it("matches fixed and one-segment detail routes, ignoring case and a trailing slash", () => {
    expect(resolveRouteMeta("/About/")?.shell).toBe("about");
    expect(resolveRouteMeta("/oceania/guam-hq")?.shell).toBe("hub");
    expect(resolveRouteMeta("/careers/driver/apply")?.shell).toBe("job");
    expect(resolveRouteMeta("/")?.shell).toBe("index");
  });

  it("returns null for paths the site doesn't serve", () => {
    expect(resolveRouteMeta("/brands/a/b")).toBeNull();
    expect(resolveRouteMeta("/history/slot-online")).toBeNull();
    expect(resolveRouteMeta("/careers/mpo-slot")).toBeNull();
  });

  it.each(["/oceania", "/oceania/guam-hq", "/contact"])(
    "avoids promising hours or email addresses on %s",
    (path) => {
      expect(resolveRouteMeta(path)?.description).not.toMatch(/hours|emails?/i);
    },
  );

  it("gives every route a distinct shell and a description", () => {
    const shells = ROUTE_META.map((entry) => entry.shell);
    expect(new Set(shells).size).toBe(shells.length);
    for (const entry of ROUTE_META) expect(entry.description.length).toBeGreaterThan(20);
  });
});

describe("canonicalUrlFor", () => {
  it("builds the absolute canonical on SITE_URL", () => {
    expect(canonicalUrlFor("https://ambrosguam.com", "/Careers/")).toBe(
      "https://ambrosguam.com/careers",
    );
    expect(canonicalUrlFor("https://ambrosguam.com", "/")).toBe("https://ambrosguam.com/");
    expect(canonicalUrlFor("https://ambrosguam.com", "/nope")).toBeNull();
  });

  it("names no canonical for tobacco, which stays out of search", () => {
    expect(resolveRouteMeta("/brands/tobacco")?.noindex).toBe(true);
    expect(canonicalUrlFor("https://ambrosguam.com", "/brands/tobacco")).toBeNull();
    expect(canonicalUrlFor("https://ambrosguam.com", "/brands/beer")).toBe(
      "https://ambrosguam.com/brands/beer",
    );
  });

  it("falls back to the preview host for a missing or malformed SITE_URL", () => {
    expect(normalizeSiteUrl(undefined)).toBe(DEFAULT_SITE_URL);
    expect(normalizeSiteUrl("ambrosguam.com/path")).toBe(DEFAULT_SITE_URL);
    expect(normalizeSiteUrl("https://ambrosguam.com/en")).toBe(DEFAULT_SITE_URL);
    expect(normalizeSiteUrl("https://ambrosguam.com/")).toBe(DEFAULT_SITE_URL);
  });
});

describe("renderRouteShell", () => {
  const about = resolveRouteMeta("/about")!;

  it("swaps the title, description and sharing tags and sets the canonical", () => {
    const html = renderRouteShell(HEAD, about, "https://ambrosguam.com", "/about");
    expect(html).toContain("<title>Our story · Ambros Inc.</title>");
    expect(html).toContain(`content="${about.description}"`);
    expect(html).toContain('<meta property="og:title" content="Our story · Ambros Inc." />');
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain('<link rel="canonical" href="https://ambrosguam.com/about" />');
    expect(html).toContain('<meta property="og:url" content="https://ambrosguam.com/about" />');
    expect(html).not.toContain('content="Default"');
  });

  it("makes the tobacco shell noindex with no canonical, even when the page was indexable", () => {
    const indexableHead = HEAD.replace(
      "<title>",
      '<meta name="robots" content="x" />\n    <title>',
    );
    const html = renderRouteShell(
      indexableHead,
      resolveRouteMeta("/brands/tobacco")!,
      "https://ambrosguam.com",
      "/brands/tobacco",
    );
    expect(html.match(/name="robots"/g)).toHaveLength(1);
    expect(html).toContain('<meta name="robots" content="noindex,nofollow" />');
    expect(html).not.toContain("canonical");
  });

  it("leaves the canonical out for a dynamic route", () => {
    const html = renderRouteShell(
      HEAD,
      resolveRouteMeta("/brands/x")!,
      "https://ambrosguam.com",
      null,
    );
    expect(html).not.toContain("canonical");
    expect(html).not.toContain("og:url");
  });
});
