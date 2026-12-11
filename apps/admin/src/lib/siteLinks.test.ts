import { describe, expect, it } from "vitest";
import {
  currentMediaUrl,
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

describe("record pages (the API says whether the public sees the record)", () => {
  const href = (page: Parameters<typeof siteHref>[0]) => siteHref(page, BASES);

  it("links a brand the public sees to its page, and nothing otherwise", () => {
    expect(href(recordPages.brand({ slug: "island-water", publicly_visible: true }))).toBe(
      "https://ambros.example.test/brands/island-water",
    );
    // Hidden brand, hidden category, or a sample in production: the API says false.
    expect(recordPages.brand({ slug: "island-water", publicly_visible: false })).toBeNull();
    // An older API response without the flag never produces a link.
    expect(recordPages.brand({ slug: "island-water" })).toBeNull();
  });

  it("links a Rewards item to its category's row, or to All when that row is hidden (C1-Shop)", () => {
    const item = { category: "beach-gear", publicly_visible: true };
    expect(href(recordPages.rewardItem(item))).toBe(
      "https://current.example.test/rewards/shop/beach-gear",
    );
    expect(href(recordPages.rewardItem({ ...item, category_active: false }))).toBe(
      "https://current.example.test/rewards/shop/all",
    );
    expect(recordPages.rewardItem({ ...item, publicly_visible: false })).toBeNull();
  });

  it("links an event to Ambros's page when Ambros shows it, else to Current's Events list", () => {
    const slug = "harvest-fest";
    expect(href(recordPages.event({ slug, public_on: { ambros: true, current: true } }))).toBe(
      "https://ambros.example.test/events/harvest-fest",
    );
    // An ongoing multi-day event: Ambros still shows it, Current's list has dropped it.
    expect(href(recordPages.event({ slug, public_on: { ambros: true, current: false } }))).toBe(
      "https://ambros.example.test/events/harvest-fest",
    );
    expect(href(recordPages.event({ slug, public_on: { ambros: false, current: true } }))).toBe(
      "https://current.example.test/events",
    );
    expect(recordPages.event({ slug, public_on: { ambros: false, current: false } })).toBeNull();
    expect(recordPages.event({ slug })).toBeNull();
  });

  it("links a shown community program to the Community page", () => {
    expect(href(recordPages.communityProgram({ active: true }))).toBe(
      "https://ambros.example.test/community",
    );
    expect(recordPages.communityProgram({ active: false })).toBeNull();
  });

  it("links a job only while it's open on the website, to its apply page", () => {
    expect(href(recordPages.job({ slug: "warehouse-associate", publicly_visible: true }))).toBe(
      "https://ambros.example.test/careers/warehouse-associate/apply",
    );
    // Draft, closed, or past its closing date: the API says false.
    expect(recordPages.job({ slug: "warehouse-associate", publicly_visible: false })).toBeNull();
  });

  it("links an island to its hub page", () => {
    expect(href(recordPages.island({ slug: "saipan", active: true }))).toBe(
      "https://ambros.example.test/oceania/saipan",
    );
    expect(recordPages.island({ slug: "saipan", active: false })).toBeNull();
  });

  it("links a shown announcement to its island's page, or the homepage when it's for every island", () => {
    expect(href(recordPages.announcement({ branch_slug: "guam", publicly_visible: true }))).toBe(
      "https://ambros.example.test/oceania/guam",
    );
    expect(href(recordPages.announcement({ branch_slug: null, publicly_visible: true }))).toBe(
      "https://ambros.example.test/",
    );
    // Not live, or its island is hidden: the API says false.
    expect(recordPages.announcement({ branch_slug: "guam", publicly_visible: false })).toBeNull();
  });

  it("links a running promotion to its Current Guam page", () => {
    expect(href(recordPages.promotion({ slug: "holiday-drop", publicly_visible: true }))).toBe(
      "https://current.example.test/promos/holiday-drop",
    );
    // Scheduled, ended or hidden: the API says false.
    expect(recordPages.promotion({ slug: "holiday-drop", publicly_visible: false })).toBeNull();
  });

  it("escapes a slug so it can't change the path", () => {
    expect(href(recordPages.brand({ slug: "a/b?c", publicly_visible: true }))).toBe(
      "https://ambros.example.test/brands/a%2Fb%3Fc",
    );
  });
});

describe("older Rewards photos saved as a path", () => {
  const CDN = { VITE_CURRENT_MEDIA_BASE_URL: "https://media.example.test/" };
  it("shows them where Current Guam does", () => {
    expect(currentMediaUrl("/merch/hat.webp", "production", CDN)).toBe(
      "https://media.example.test/poc-v1/current-guam/merch/hat.webp",
    );
    expect(currentMediaUrl("  ", "preview", CDN)).toBeNull();
  });

  it("falls back to the preview bucket only off the live site", () => {
    expect(currentMediaUrl("merch/hat.webp", "preview", {})).toBe(
      "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com/poc-v1/current-guam/merch/hat.webp",
    );
    expect(currentMediaUrl("merch/hat.webp", "production", {})).toBeNull();
    for (const base of [
      "http://media.example.test",
      "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com",
    ]) {
      expect(
        currentMediaUrl("merch/hat.webp", "production", { VITE_CURRENT_MEDIA_BASE_URL: base }),
      ).toBeNull();
      expect(
        currentMediaUrl("merch/hat.webp", "preview", { VITE_CURRENT_MEDIA_BASE_URL: base }),
      ).toContain("/poc-v1/current-guam/merch/hat.webp");
    }
  });
});
