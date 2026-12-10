import { describe, expect, it } from "vitest";
import {
  normalizeSiteUrl,
  readSiteBaseUrls,
  recordPages,
  SECTION_PAGES,
  siteHref,
  type SiteBaseUrls,
} from "./siteLinks";

const BASES: SiteBaseUrls = {
  ambros: "https://ambros.example.test",
  current: "https://current.example.test",
};

describe("site addresses", () => {
  it("reads both addresses, dropping a trailing slash", () => {
    expect(
      readSiteBaseUrls({
        VITE_AMBROS_SITE_URL: " https://ambros.example.test/ ",
        VITE_CURRENT_SITE_URL: "http://localhost:5175",
      }),
    ).toEqual({ ambros: "https://ambros.example.test", current: "http://localhost:5175" });
  });

  it("treats a missing, blank or non-web address as not set", () => {
    expect(readSiteBaseUrls({})).toEqual({ ambros: null, current: null });
    expect(normalizeSiteUrl("   ")).toBeNull();
    expect(normalizeSiteUrl("ambros.example.test")).toBeNull();
    expect(normalizeSiteUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeSiteUrl(undefined)).toBeNull();
  });

  it("builds no link for a site whose address isn't set", () => {
    const page = { site: "current" as const, path: "/events" };
    expect(siteHref(page, { ambros: BASES.ambros, current: null })).toBeNull();
    expect(siteHref(page, BASES)).toBe("https://current.example.test/events");
    expect(siteHref(null, BASES)).toBeNull();
  });
});

describe("screen pages (each matches a public route)", () => {
  it.each([
    ["homepage", "https://ambros.example.test/"],
    ["brands", "https://ambros.example.test/brands"],
    ["history", "https://ambros.example.test/about"],
    ["leadership", "https://ambros.example.test/#leadership-heading"],
    ["events", "https://ambros.example.test/events"],
    ["branches", "https://ambros.example.test/oceania"],
    ["announcements", "https://ambros.example.test/"],
    ["contact_desks", "https://ambros.example.test/contact"],
    ["careers", "https://ambros.example.test/careers"],
    ["site_settings", "https://ambros.example.test/terms"],
    ["this_week", "https://current.example.test/events"],
    ["promotions", "https://current.example.test/"],
    ["rewards_shop", "https://current.example.test/rewards/shop"],
  ] as const)("%s opens %s", (section, href) => {
    expect(siteHref(SECTION_PAGES[section] ?? null, BASES)).toBe(href);
  });

  it("has no website link on screens with no public page", () => {
    for (const section of [
      "dashboard",
      "staff",
      "roles",
      "audit_logs",
      "inquiries",
      "applications",
      "rewards_qr",
      "rewards_pickup",
    ] as const) {
      expect(SECTION_PAGES[section]).toBeUndefined();
    }
  });
});

describe("record pages", () => {
  const href = (page: Parameters<typeof siteHref>[0]) => siteHref(page, BASES);

  it("links a shown brand to its own page, and a hidden one to nothing", () => {
    expect(href(recordPages.brand({ slug: "island-water", active: true }))).toBe(
      "https://ambros.example.test/brands/island-water",
    );
    expect(recordPages.brand({ slug: "island-water", active: false })).toBeNull();
  });

  it("links an upcoming Ambros event to its page, and a Current-only one to Current's Events tab", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const event = {
      slug: "harvest-fest",
      active: true,
      site_scope: "both",
      starts_at: "2026-12-20T00:00:00Z",
      ends_at: null,
    };
    expect(href(recordPages.event(event, now))).toBe(
      "https://ambros.example.test/events/harvest-fest",
    );
    expect(href(recordPages.event({ ...event, site_scope: "ambros" }, now))).toBe(
      "https://ambros.example.test/events/harvest-fest",
    );
    expect(href(recordPages.event({ ...event, site_scope: "current" }, now))).toBe(
      "https://current.example.test/events",
    );
    expect(recordPages.event({ ...event, active: false }, now)).toBeNull();
    // Past events leave the website; a multi-day event stays until it ends.
    expect(recordPages.event({ ...event, starts_at: "2026-12-01T00:00:00Z" }, now)).toBeNull();
    expect(
      recordPages.event(
        { ...event, starts_at: "2026-12-01T00:00:00Z", ends_at: "2026-12-11T00:00:00Z" },
        now,
      ),
    ).not.toBeNull();
  });

  it("links a shown community program to the Community page", () => {
    expect(href(recordPages.communityProgram({ active: true }))).toBe(
      "https://ambros.example.test/community",
    );
    expect(recordPages.communityProgram({ active: false })).toBeNull();
  });

  it("links only open jobs, to their apply page", () => {
    expect(href(recordPages.job({ slug: "warehouse-associate", status: "open" }))).toBe(
      "https://ambros.example.test/careers/warehouse-associate/apply",
    );
    expect(recordPages.job({ slug: "warehouse-associate", status: "draft" })).toBeNull();
    expect(recordPages.job({ slug: "warehouse-associate", status: "closed" })).toBeNull();
  });

  it("links an island to its hub page", () => {
    expect(href(recordPages.island({ slug: "saipan", active: true }))).toBe(
      "https://ambros.example.test/oceania/saipan",
    );
    expect(recordPages.island({ slug: "saipan", active: false })).toBeNull();
  });

  it("links a live announcement to its island's page, or the homepage when it's for every island", () => {
    expect(href(recordPages.announcement({ status: "live", branch_slug: "guam" }))).toBe(
      "https://ambros.example.test/oceania/guam",
    );
    expect(href(recordPages.announcement({ status: "live", branch_slug: null }))).toBe(
      "https://ambros.example.test/",
    );
    for (const status of ["scheduled", "expired", "inactive"]) {
      expect(recordPages.announcement({ status, branch_slug: "guam" })).toBeNull();
    }
  });

  it("links a running or upcoming promotion to its Current Guam drop page", () => {
    expect(href(recordPages.promotion({ slug: "holiday-drop", status: "live" }))).toBe(
      "https://current.example.test/promos/holiday-drop",
    );
    expect(href(recordPages.promotion({ slug: "holiday-drop", status: "scheduled" }))).toBe(
      "https://current.example.test/promos/holiday-drop",
    );
    expect(recordPages.promotion({ slug: "holiday-drop", status: "ended" })).toBeNull();
    expect(recordPages.promotion({ slug: "holiday-drop", status: "inactive" })).toBeNull();
  });

  it("escapes a slug so it can't change the path", () => {
    expect(href(recordPages.brand({ slug: "a/b?c", active: true }))).toBe(
      "https://ambros.example.test/brands/a%2Fb%3Fc",
    );
  });
});
