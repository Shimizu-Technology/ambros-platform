import { expect, test, type Page } from "@playwright/test";

// p1.16: final Phase 1 polish from the live re-audit (issue #44). Hermetic: the public API is
// stubbed with synthetic data, so these run against the local preview build only. Desk
// numbers use the never-assigned 000 exchange.

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());

const CATEGORIES = [
  { slug: "beer", name: "Beer", regulated: true },
  { slug: "wine", name: "Wine", regulated: true },
  { slug: "liquor", name: "Liquor", regulated: true },
  { slug: "non-alcoholic", name: "Non-alcoholic beverages", regulated: false },
  { slug: "sweets-snacks", name: "Sweets and snacks", regulated: false },
  { slug: "tobacco", name: "Tobacco", regulated: true },
].map((cat, index) => ({
  id: index + 1,
  slug: cat.slug,
  name: cat.name,
  description: `Synthetic ${cat.name.toLowerCase()} division.`,
  regulated_category: cat.regulated,
  sort_order: (index + 1) * 10,
  brand_count: cat.regulated ? 1 : 18,
}));

const ALL_ISLANDS = ["guam-hq", "saipan-marpac", "palau-shimbros", "american-samoa-sopac"];

function brand(id: number, category: "non-alcoholic" | "sweets-snacks" | "beer") {
  return {
    id,
    slug: `synthetic-${category}-${id}`,
    name: `Synthetic ${category === "beer" ? "Lager" : category === "sweets-snacks" ? "Snack" : "Tea"} ${id}`,
    supplier_name: "Synthetic Supplier",
    category_slug: category,
    category_name: CATEGORIES.find((c) => c.slug === category)!.name,
    summary: "Synthetic brand.",
    is_tobacco_corporate_only: false,
    is_new_arrival: false,
    territory_slugs: ALL_ISLANDS,
    service_market_ids: [],
    featured: false,
    sort_order: id,
  };
}

const BRANDS = [
  brand(1, "beer"),
  ...Array.from({ length: 18 }, (_, i) => brand(100 + i, "non-alcoholic")),
  ...Array.from({ length: 18 }, (_, i) => brand(200 + i, "sweets-snacks")),
];

const DESKS = [
  {
    id: 2,
    slug: "synthetic-new-accounts",
    name: "New accounts",
    description: "Synthetic accounts desk.",
    hours_text: "Synthetic hours",
    branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
    brand_category_slugs: [],
    age_restricted: false,
    phone: "+1 671 000 0102",
    whatsapp_e164: null,
    email: null,
    main_line_phone: null,
    display_contact_name: null,
    is_demo_placeholder: true,
    position: 20,
  },
  ...[
    ["synthetic-guam-events", "Events and bulk orders", "guam-hq", "Synthetic Guam", "GU"],
    ["synthetic-guam-household", "Household and industrial", "guam-hq", "Synthetic Guam", "GU"],
    ["synthetic-saipan-sales", "Saipan sales", "saipan-marpac", "Synthetic Saipan", "MP"],
    ["synthetic-palau-sales", "Palau sales", "palau-shimbros", "Synthetic Palau", "PW"],
  ].map(([slug, name, branchSlug, branchName, code], i) => ({
    id: 30 + i,
    slug,
    name,
    description: `Synthetic ${name.toLowerCase()} desk.`,
    hours_text: "Synthetic hours",
    branch: { slug: branchSlug, name: branchName, territory_code: code },
    brand_category_slugs: [],
    age_restricted: false,
    phone: `+1 671 000 01${30 + i}`,
    whatsapp_e164: null,
    email: null,
    main_line_phone: null,
    display_contact_name: null,
    is_demo_placeholder: true,
    position: 30 + i,
  })),
];

const NOTICE = {
  id: 1,
  title: "Synthetic holiday hours",
  body: "Synthetic warehouse cutoffs change for the holiday week across all four island companies.",
  cta_label: "View hours",
  cta_url: "/oceania/guam-hq",
  branch_id: null,
  branch_slug: null,
  branch_name: null,
  timezone: "Pacific/Guam",
  starts_at: "2026-01-01T00:00:00Z",
  ends_at: null,
};

interface RouteOptions {
  /** Holds every /brands list response after the first (the list a visitor returns to). */
  holdBrandsAfterFirst?: Promise<void>;
  announcements?: unknown[];
}

async function installRoutes(page: Page, options: RouteOptions = {}) {
  let brandListCalls = 0;
  await page.route("**/api/v1/public/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (request.method() !== "GET") {
      return route.fulfill({ status: 500, body: "{}" });
    }
    // no-store, like the live API: Chromium's memory cache must not answer a repeat GET
    // (the list a visitor returns to has to come back through this handler).
    const json = (payload: unknown) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "cache-control": "no-store" },
        body: JSON.stringify(payload),
      });

    if (path.endsWith("/brand_categories")) return json({ brand_categories: CATEGORIES });
    if (path.endsWith("/brands")) {
      brandListCalls += 1;
      if (brandListCalls > 1 && options.holdBrandsAfterFirst) {
        await options.holdBrandsAfterFirst;
      }
      const category = url.searchParams.get("category") ?? "";
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      return json({
        brands: BRANDS.filter(
          (b) =>
            (!category || b.category_slug === category) && (!q || b.name.toLowerCase().includes(q)),
        ),
      });
    }
    const detail = path.match(/\/brands\/([^/]+)$/);
    if (detail) {
      const found = BRANDS.find((b) => b.slug === detail[1]) ?? BRANDS[1]!;
      return json({
        brand: found,
        og: {
          title: found.name,
          description: "Synthetic.",
          image_url: null,
          age_restricted: false,
        },
        territories: [],
        service_markets: [],
      });
    }
    if (path.endsWith("/announcements"))
      return json({ announcements: options.announcements ?? [] });
    if (path.endsWith("/contact_desks")) return json({ contact_desks: DESKS });
    if (path.endsWith("/site_settings"))
      return json({
        site_settings: {
          hero_mosaic: { target: null, tiles: [] },
          // The HQ phone comes from the Guam island record (slice W2).
          headquarters: {
            name: "Synthetic Guam HQ",
            address: "Sample address\nTamuning, Guam",
            phone: "(671) 000-0100",
            map_url: null,
          },
        },
      });
    if (path.endsWith("/history_milestones")) return json({ history_milestones: [] });
    if (path.endsWith("/leadership_profiles")) return json({ leadership_profiles: [] });
    if (path.endsWith("/branches")) return json({ branches: [] });
    if (path.endsWith("/community_initiatives")) return json({ community_initiatives: [] });
    if (path.endsWith("/jobs"))
      return json({ jobs: [], departments: [], platform_mode: "preview" });
    return json({ events: [] });
  });
}

async function heightOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${selector} is rendered`).not.toBeNull();
  return box!.height;
}

test.describe("p1.16 final Phase 1 polish", () => {
  test.skip(IS_LIVE_ENV, "Hermetic: needs the stubbed API and the local preview build.");

  test("Back restores the /brands list position even when the list loads late", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let releaseBrands: () => void = () => {};
    const holdBrandsAfterFirst = new Promise<void>((resolve) => {
      releaseBrands = resolve;
    });
    await installRoutes(page, { holdBrandsAfterFirst });

    await page.goto("/brands");
    await expect(page.locator('main a[href="/brands/synthetic-sweets-snacks-217"]')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 1600));
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(1600);
    // Let the position be recorded (it is flushed on the next frame).
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));

    const href = await page.evaluate(() => {
      const link = [
        ...document.querySelectorAll<HTMLAnchorElement>('main a[href^="/brands/synthetic-"]'),
      ].find((a) => {
        const r = a.getBoundingClientRect();
        return r.top > 160 && r.bottom < window.innerHeight - 40;
      });
      return link?.getAttribute("href") ?? null;
    });
    expect(href).not.toBeNull();
    const topBefore = await page
      .locator(`main a[href="${href}"]`)
      .evaluate((el) => Math.round(el.getBoundingClientRect().top));

    // Wait for the detail page to really mount (its own request), so Back remounts the list.
    const detailLoaded = page.waitForResponse((res) => res.url().endsWith(`/api/v1/public${href}`));
    await page.locator(`main a[href="${href}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await detailLoaded;
    await expect(page.locator("main h1")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/brands$/);

    // While the list is still loading (its response is held), the page must not move at all:
    // no clamped jump to the footer, not even a transient one.
    await expect(page.getByTestId("brands-loading-skeleton")).toBeVisible();
    const whileLoading: number[] = [];
    for (let i = 0; i < 10; i++) {
      whileLoading.push(await page.evaluate(() => Math.round(window.scrollY)));
      await page.waitForTimeout(120);
    }
    await expect(page.getByTestId("brands-loading-skeleton")).toBeVisible();
    expect(new Set(whileLoading).size, `scroll moved while loading: ${whileLoading}`).toBe(1);
    expect(whileLoading[0]).toBeLessThan(1600);

    // Release the list, then the saved position comes back.
    releaseBrands();

    await expect
      .poll(() => page.evaluate(() => Math.round(window.scrollY)), { timeout: 6000 })
      .toBe(1600);
    // And it stays there once late layout settles.
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(1600);
    const topAfter = await page
      .locator(`main a[href="${href}"]`)
      .evaluate((el) => Math.round(el.getBoundingClientRect().top));
    expect(Math.abs(topAfter - topBefore)).toBeLessThanOrEqual(2);
  });

  test("small links are 44px tap targets at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await installRoutes(page);

    await page.goto("/");
    expect(await heightOf(page, '[data-testid="home-phone-link"]')).toBeGreaterThanOrEqual(44);
    // Footer list links (island companies, Explore) and the Shimizu credit are 44px tall too.
    const footerLinks = await page
      .locator('footer li > a, footer [data-testid="footer-shimizu-credit"]')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(footerLinks.length).toBeGreaterThan(0);
    for (const h of footerLinks) expect(h).toBeGreaterThanOrEqual(44);
    // A place label under an island-company link never covers part of the link's tap area.
    const overlaps = await page.locator("footer li:has(> span)").evaluateAll((items) =>
      items.map((li) => {
        const a = li.querySelector(":scope > a")!.getBoundingClientRect();
        const label = li.querySelector(":scope > span")!.getBoundingClientRect();
        return Math.round(a.bottom - label.top);
      }),
    );
    expect(overlaps.length).toBeGreaterThan(0);
    for (const o of overlaps) expect(o).toBeLessThanOrEqual(0);

    await page.goto("/brands");
    await expect(page.locator(".b-div-head h2 a").first()).toBeVisible();
    for (const h of await page
      .locator(".b-div-head h2 a")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
      expect(h).toBeGreaterThanOrEqual(44);
    }
    await page.locator("#brands-search-input").fill("snack");
    const clear = page.getByRole("button", { name: "Clear search" });
    const clearBox = await clear.boundingBox();
    expect(clearBox!.height).toBeGreaterThanOrEqual(44);
    expect(clearBox!.width).toBeGreaterThanOrEqual(44);

    // The contact paths replace the old inline "Or send us a message" link.
    await page.goto("/contact");
    expect(await heightOf(page, '[data-testid="contact-path-message"]')).toBeGreaterThanOrEqual(44);
    expect(await heightOf(page, '[data-testid="contact-path-desks"]')).toBeGreaterThanOrEqual(44);
  });

  test.describe("contact page: two paths, doors directly above the form, compact desks", () => {
    const HEADER_PX = 64;

    async function expectInViewport(page: Page, selector: string) {
      const box = await page.locator(selector).first().boundingBox();
      expect(box, `${selector} is rendered`).not.toBeNull();
      const vh = page.viewportSize()!.height;
      expect(box!.y, `${selector} is below the sticky header`).toBeGreaterThanOrEqual(HEADER_PX);
      expect(box!.y + box!.height, `${selector} is above the fold`).toBeLessThanOrEqual(vh);
    }

    test("at 390, choosing a door shows the form's first field without scrolling", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installRoutes(page);
      await page.goto("/contact");

      // Both paths sit right under the intro, in the first screen.
      await expectInViewport(page, '[data-testid="contact-path-desks"]');
      await expectInViewport(page, '[data-testid="contact-path-message"]');

      await page.getByTestId("contact-path-message").click();
      await expect(page).toHaveURL(/#inquiry-form$/);
      // The jump lands the section just under the sticky header (html scroll-padding-top).
      await expect
        .poll(() =>
          page.evaluate(() =>
            Math.round(document.getElementById("inquiry-form")!.getBoundingClientRect().top),
          ),
        )
        .toBe(HEADER_PX + 12);
      await expectInViewport(page, '[data-testid="door-chip-sponsorship"]');

      const before = await page.evaluate(() => Math.round(window.scrollY));
      await page.getByTestId("door-chip-sponsorship").click();
      await expect(page.getByTestId("door-chip-sponsorship")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(before);
      await expectInViewport(page, '[data-testid="inquiry-form"] select');
    });

    test("at 390, a door deep link lands on the form with the first field visible", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installRoutes(page);
      await page.goto("/contact?door=bulk_event#inquiry-form");
      await expect(page.getByTestId("door-chip-bulk_event")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expectInViewport(page, '[data-testid="inquiry-form"] select');
    });

    test("the desk deep link opens a compact directory: Guam open, other islands collapsed", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installRoutes(page);
      await page.goto("/contact#who-to-contact");
      const directory = page.getByTestId("contact-desk-directory");
      await expect(directory).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() =>
            Math.round(document.getElementById("desks-title")!.getBoundingClientRect().top),
          ),
        )
        .toBeLessThan(844);

      const guam = page.getByTestId("desk-group-toggle-guam-hq");
      const saipan = page.getByTestId("desk-group-toggle-saipan-marpac");
      await expect(guam).toHaveAttribute("aria-expanded", "true");
      await expect(saipan).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("desk-synthetic-saipan-sales")).toBeHidden();
      for (const toggle of await page.locator(".desk-group-toggle").all()) {
        expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }

      // UI-07: opening a disclosure never moves the header that was tapped.
      await saipan.scrollIntoViewIfNeeded();
      const topBefore = (await saipan.boundingBox())!.y;
      await saipan.click();
      await expect(saipan).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("desk-synthetic-saipan-sales")).toBeVisible();
      expect(Math.round((await saipan.boundingBox())!.y)).toBe(Math.round(topBefore));
    });
  });

  test("dismissing the notice with the menu open keeps focus inside the menu", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page, { announcements: [NOTICE] });
    await page.goto("/careers");
    await expect(page.getByTestId("live-announcement-banner")).toBeVisible();
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await expect(page.getByTestId("mobile-menu")).toBeVisible();
    await page.getByRole("button", { name: "Dismiss announcement" }).click();
    await expect(page.getByTestId("live-announcement-banner")).toHaveCount(0);
    const focusedInMenu = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[data-testid="mobile-menu"]')),
    );
    expect(focusedInMenu).toBe(true);
  });
});
