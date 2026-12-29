import { expect, test, type Page, type Route } from "@playwright/test";
import { comparisonPhotos, stubComparisonPhotos } from "./fixtures/ambros-comparison";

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
  holdFirstBrands?: Promise<void>;
  /** Holds every /brands list response after the first (the list a visitor returns to). */
  holdBrandsAfterFirst?: Promise<void>;
  announcements?: unknown[];
  missingThenPhoto?: boolean;
}

async function installRoutes(page: Page, options: RouteOptions = {}) {
  let brandListCalls = 0;
  await stubComparisonPhotos(page);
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
      const hold = brandListCalls === 1 ? options.holdFirstBrands : options.holdBrandsAfterFirst;
      if (hold) await hold;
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
          ...comparisonPhotos,
          ...(options.missingThenPhoto ? { hero_then_media: null } : {}),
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

  for (const width of [320, 390, 768, 1280, 1536]) {
    test(`sticky search leaves room for results at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
      await installRoutes(page);
      await page.goto("/brands");
      await expect(page.getByTestId("brand-card-synthetic-sweets-snacks-217")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 1200));
      const search = page.getByRole("searchbox");
      await expect(search).toBeInViewport();
      const header = (await page.locator("header.hdr").boundingBox())!;
      const box = (await search.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
      expect(box.y + box.height).toBeLessThanOrEqual(144);
      const bar = (await page.locator(".b-search-bar").boundingBox())!;
      expect(bar.x).toBe(0);
      expect(bar.width).toBe(width);
      expect(bar.height).toBeLessThanOrEqual(76);
      expect(bar.y + bar.height).toBeLessThanOrEqual(156);
      for (const row of ["brands-division-filters", "brands-island-filters"]) {
        await expect(page.getByTestId(row)).not.toBeInViewport();
      }
    });
  }

  for (const width of [320, 390]) {
    test(`the missing address flows with the sentence and wraps at separators at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await installRoutes(page);
      const address = page.getByTestId("not-found-page").locator("code");
      await page.goto("/does-not-exist");
      await expect(address).toHaveText("/does-not-exist");
      await page.evaluate(() => document.fonts.ready);
      const lineCount = () =>
        address.evaluate((el) =>
          Math.ceil(
            el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
          ),
        );
      expect(await lineCount()).toBe(1);

      const path = "/old/catalogue/seasonal/products/islands";
      await page.goto(path);
      await expect(address).toHaveText(path);
      await expect(address).toHaveCSS("display", "inline");
      await page.evaluate(() => document.fonts.ready);
      const layout = await address.evaluate((code) => {
        const range = document.createRange();
        range.selectNodeContents(code.parentElement!);
        range.setEndBefore(code);
        const preceding = [...range.getClientRects()].at(-1)!;
        const first = code.getBoundingClientRect();
        const words = [...code.childNodes].filter(
          (node) => node.nodeType === Node.TEXT_NODE && /[a-z]/.test(node.textContent!),
        );
        const intact = words.every((word) => {
          range.selectNodeContents(word);
          return range.getClientRects().length === 1;
        });
        return { intact, startsInline: first.top < preceding.bottom };
      });
      expect(await lineCount()).toBeGreaterThan(1);
      expect(layout.intact).toBe(true);
      // At 320px the end of the intro has room for the first segment.
      if (width === 320) expect(layout.startsInline).toBe(true);

      const longPath = "/missing/" + "a".repeat(120);
      await page.goto(longPath);
      await expect(address).toHaveText(longPath);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });
  }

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
      // Pick a fully exposed card. Clicking through the sticky search makes
      // Playwright scroll the page before following the link.
      const controlsBottom = document
        .querySelector(".b-search-bar")!
        .getBoundingClientRect().bottom;
      const link = [
        ...document.querySelectorAll<HTMLAnchorElement>('main a[href^="/brands/synthetic-"]'),
      ].find((a) => {
        const r = a.getBoundingClientRect();
        return r.top > controlsBottom && r.bottom < window.innerHeight - 40;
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
    await expect(page.locator(`main a[href="${href}"]`)).toBeFocused();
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

// The prerendered pages show their controls before React runs. These hold the app back, use the
// controls, then let it start. (They live here because a new spec file would have to be named in
// package.json, which rebuilds all three sites on Netlify.)
// Pre-review fix: the /brands filter rows stay one scrolling row at every width (chip groups never
// wrap). Desktop users can page with the buttons beside the row. Touch screens keep the swipe.
test.describe("brands filter rows: desktop scroll buttons", () => {
  test.skip(IS_LIVE_ENV, "Hermetic checks run against the local build only.");

  for (const width of [320, 390, 768, 1280, 1536]) {
    test(`chips start flush with page text at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installRoutes(page);
      await page.route("**/api/v1/public/events*", (route) =>
        route.fulfill({
          json: {
            events: [
              {
                id: 1,
                slug: "sample",
                title: "Sample event",
                starts_at: "2030-02-10T10:00:00Z",
                timezone: "Pacific/Guam",
                site_scope: "ambros",
                age_gate_21: false,
              },
            ],
          },
        }),
      );
      for (const route of ["/brands", "/events"]) {
        await page.goto(route);
        const rows = page.locator("main [data-chip-row]");
        await expect(rows.first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        for (const row of await rows.all()) {
          const inset = await row.evaluate((el) => {
            const parent = el.closest(".wrap, .ambros-wrap")!;
            const left =
              parent.getBoundingClientRect().left +
              parseFloat(getComputedStyle(parent).paddingLeft);
            return el.firstElementChild!.getBoundingClientRect().left - left;
          });
          expect(Math.abs(inset)).toBeLessThanOrEqual(1);
          if (route === "/events") {
            expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
          }
        }
      }
    });
  }

  test("the calendar waits for events before offering filters", async ({ page }) => {
    await installRoutes(page);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/public/events*", async (route) => {
      await pending;
      await route.fallback();
    });
    await page.goto("/events", { waitUntil: "domcontentloaded" });
    try {
      await expect(page.getByRole("region", { name: "Loading events" })).toBeVisible();
      await expect(page.locator("main [data-chip-row]")).toHaveCount(0);
    } finally {
      release();
    }
    await expect(page.getByText("No upcoming events")).toBeVisible();
  });

  test("an empty calendar drops the filters and links to community projects", async ({ page }) => {
    await installRoutes(page);
    await page.goto("/events?filter=community");
    await expect(page.getByText("No upcoming events")).toBeVisible();
    await expect(page.locator("main [data-chip-row]")).toHaveCount(0);
    await page.getByRole("link", { name: "see our community projects" }).click();
    await expect(page).toHaveURL(/\/community$/);
  });

  test("a mouse user pages the island row to its end with the keyboard", async ({ browser }) => {
    // A narrow desktop window: a mouse, no touch, and more islands than fit (synthetic data).
    const context = await browser.newContext({ viewport: { width: 480, height: 900 } });
    const page = await context.newPage();
    await installRoutes(page);
    await page.goto("/brands");
    const row = page.getByTestId("brands-island-filters");
    await expect(row).toHaveAttribute("data-fade-end", "true");
    expect(await row.evaluate((el) => getComputedStyle(el).flexWrap)).toBe("nowrap");

    const end = page.getByRole("button", {
      name: "Filter by island and new arrivals: scroll right",
    });
    await expect(end).toBeVisible();
    const box = (await end.boundingBox())!;
    const strip = (await row.boundingBox())!;
    expect(strip.x + strip.width).toBeLessThanOrEqual(box.x);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);

    await end.focus();
    for (let i = 0; i < 8 && (await end.count()); i += 1) {
      await page.keyboard.press("Enter");
      await page.waitForTimeout(450);
    }
    await expect(row).toHaveAttribute("data-fade-end", "false");
    await expect(end).toHaveCount(0);
    // Focus moved to the other button, and the last chip is whole inside the row.
    await expect(
      page.getByRole("button", {
        name: "Filter by island and new arrivals: scroll left",
      }),
    ).toBeFocused();
    const last = await row.evaluate((el) => {
      const items = el.querySelectorAll(".tab");
      const item = items[items.length - 1]!.getBoundingClientRect();
      return item.right <= el.getBoundingClientRect().right + 1;
    });
    expect(last).toBe(true);
    await context.close();
  });

  test("touch screens get no scroll buttons", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await installRoutes(page);
    await page.goto("/brands");
    const row = page.getByTestId("brands-island-filters");
    await expect(row).toHaveAttribute("data-fade-end", "true");
    await expect(page.getByTestId("brands-island-filters-scroll-end")).toBeHidden();
    await context.close();
  });
});

test.describe("what a visitor does before the app is ready", () => {
  test.skip(IS_LIVE_ENV, "Hermetic: needs the stubbed API and the local preview build.");
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  const READY = "html[data-app-ready]";
  const APP_CHUNK = "**/assets/start-*.js";

  /** Opens a page on a slow phone whose app can't load until `start` is called. */
  async function openEarly(page: Page, path: string, options: RouteOptions = {}) {
    const errors: string[] = [];
    page.on("console", (message) => {
      // The photo and API hosts don't exist in this build.
      if (
        message.type() === "error" &&
        !/^Failed to (load resource|preconnect)/.test(message.text())
      )
        errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await installRoutes(page, options);
    if (page.context().browser()?.browserType().name() === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(APP_CHUNK, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(path, { waitUntil: "commit" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(READY)).toHaveCount(0);
    return {
      errors,
      start: async () => {
        release();
        await expect(page.locator(READY)).toHaveCount(1);
      },
    };
  }

  const countPageLoads = (page: Page) => {
    const loads: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) loads.push(request.url());
    });
    return loads;
  };

  /** Answers for the media host, which doesn't exist, so the baked hero photo loads. */
  const serveHeroPhoto = (page: Page) =>
    page.route("https://media.ambros-e2e.invalid/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"/>',
      }),
    );
  const heroPhotoWidth = (page: Page) =>
    page.getByTestId("mosaic-hero-photo").evaluate((img: HTMLImageElement) => img.naturalWidth);

  for (const path of ["/", "/about", "/brands", "/careers", "/contact"]) {
    test(`the menu opens once from impatient early taps on ${path}`, async ({ page }) => {
      const { errors, start } = await openEarly(page, path);
      const button = page.getByRole("button", { name: "Open navigation menu" });
      await button.tap();
      await button.tap();
      await start();
      await expect(page.getByTestId("mobile-menu")).toBeVisible();
      // Still open a moment later: the second tap didn't close it again.
      await page.waitForTimeout(300);
      await expect(page.getByTestId("mobile-menu")).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  for (const key of ["Enter", "Space"]) {
    test(`${key} on the menu button counts too`, async ({ page }) => {
      const { start } = await openEarly(page, "/about");
      await page.getByRole("button", { name: "Open navigation menu" }).press(key);
      await start();
      await expect(page.getByTestId("mobile-menu")).toBeVisible();
    });
  }

  test("an early tap isn't replayed after the visitor followed a link, or came Back", async ({
    page,
  }) => {
    const { start } = await openEarly(page, "/brands");
    await page.getByRole("button", { name: "Open navigation menu" }).tap();
    await page.locator("footer").getByRole("link", { name: "Our story" }).click();
    await expect(page).toHaveURL(/\/about$/);
    await start();
    await expect(page.getByTestId("mobile-menu")).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/brands$/);
    await expect(page.locator(READY)).toHaveCount(1);
    await page.waitForTimeout(300);
    await expect(page.getByTestId("mobile-menu")).toHaveCount(0);
  });

  test("the phone directory paints its final controls before hydration and keeps the loading cards still", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 823 });
    // Let the contact notice clear while the brand request is still pending.
    let releaseBrands!: () => void;
    const holdFirstBrands = new Promise<void>((resolve) => {
      releaseBrands = resolve;
    });
    const { start } = await openEarly(page, "/brands", { holdFirstBrands });
    const controls = () =>
      page.evaluate(() =>
        [
          "#brands-search-input",
          '[data-testid="brands-division-filters"]',
          '[data-testid="brands-island-filters"]',
          "#brand-results",
        ].map((selector) =>
          Math.round(document.querySelector(selector)!.getBoundingClientRect().top),
        ),
      );
    const cards = page.getByTestId("brands-loading-skeleton");
    const notice = page.getByTestId("desk-directory-loading");
    // WebKit waits for the held app script before resolving document.fonts.ready.
    // Load the two page fonts directly so we still measure before hydration.
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.load("600 16px Fraunces"),
        document.fonts.load("500 16px Oswald"),
      ]);
    });
    const initial = await controls();
    try {
      await expect(page.locator(".b-search-bar")).toHaveCSS("position", "sticky");
      await expect(notice).toBeVisible();
      const top = (await cards.boundingBox())!.y;
      await start();
      await expect(notice).toBeHidden();
      await expect(cards).toBeVisible();
      expect((await cards.boundingBox())!.y).toBeCloseTo(top, 0);
      expect(await controls()).toEqual(initial);
    } finally {
      releaseBrands();
    }
    await expect(page.getByTestId("brand-card-synthetic-sweets-snacks-217")).toBeVisible();
    expect(await controls()).toEqual(initial);
  });

  for (const query of ["", "?q=snack"]) {
    test(`brand filters and typing survive on /brands${query}`, async ({ page }) => {
      const { errors, start } = await openEarly(page, `/brands${query}`);
      const search = page.getByRole("searchbox");
      await page.getByRole("button", { name: "New arrivals" }).tap();
      await page.getByRole("button", { name: "Guam", exact: true }).tap();
      await search.click();
      await page.keyboard.type("tea");
      await start();
      await expect(page).toHaveURL(/[?&]q=tea(&|$)/);
      const params = new URL(page.url()).searchParams;
      expect(params.get("new")).toBe("1");
      expect(params.get("territory")).toBe("guam-hq");
      await expect(search).toHaveValue("tea");
      // The same box, still focused: the visitor just keeps typing.
      await page.keyboard.type(" 10");
      await expect(search).toHaveValue("tea 10");
      expect(errors).toEqual([]);
    });
  }

  test("search text typed across startup keeps its space", async ({ page }) => {
    const { start } = await openEarly(page, "/brands");
    const search = page.getByRole("searchbox");
    await search.click();
    await page.keyboard.type("fiji ");
    await start();
    await page.keyboard.type("water");
    await expect(search).toHaveValue("fiji water");
    await expect(page).toHaveURL(/[?&]q=fiji\+water$/);
  });

  test("the caret stays where the visitor put it", async ({ page }) => {
    const { start } = await openEarly(page, "/brands");
    const search = page.getByRole("searchbox");
    await search.click();
    await page.keyboard.type("fii");
    await page.keyboard.press("ArrowLeft");
    await start();
    await page.keyboard.type("j");
    await expect(search).toHaveValue("fiji");
  });

  test("fast typing keeps every letter, and Back still updates the box", async ({ page }) => {
    const { start } = await openEarly(page, "/brands?q=snack");
    await start();
    const search = page.getByRole("searchbox");
    const text = "fiji water and tea for the whole family";
    await search.fill("");
    await page.keyboard.type(text);
    await expect(page).toHaveURL(/q=fiji\+water\+and\+tea\+for\+the\+whole\+family$/);
    await expect(search).toHaveValue(text);
    // Another address for the same page, opened and left again without a reload.
    await page.evaluate(() => {
      history.pushState({}, "", "/brands?q=tea");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(search).toHaveValue("tea");
    await page.goBack();
    await expect(search).toHaveValue(text);
  });

  for (const [path, list] of [
    ["/brands?territory=guam-hq", "brands"],
    ["/careers?branch=guam-hq", "jobs"],
  ] as const) {
    test(`${path} asks the API for the filtered list only`, async ({ page }) => {
      const asked: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname.endsWith(`/public/${list}`)) asked.push(url.search);
      });
      const { start } = await openEarly(page, path);
      await start();
      await expect.poll(() => asked.length).toBeGreaterThan(0);
      await page.waitForTimeout(300);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain("guam-hq");
    });
  }

  test("a filtered link shows its results", async ({ page }) => {
    const { errors, start } = await openEarly(page, "/brands?q=snack");
    await start();
    await expect(page.getByRole("searchbox")).toHaveValue("snack");
    await expect(page.getByText("Synthetic Snack 200").first()).toBeVisible();
    await expect(page.getByText("Synthetic Tea 100")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("Contact waits for the selected topic before offering the form and desk links", async ({
    page,
  }) => {
    const { start, errors } = await openEarly(page, "/contact?door=general&brand=Sample");
    await expect(page.getByTestId("contact-paths")).toHaveCount(0);
    await expect(page.locator("main form")).toHaveCount(0);
    const gaps = () =>
      page.locator(".page-band h1").evaluate((heading) => {
        const box = heading.getBoundingClientRect();
        return [
          box.top - heading.previousElementSibling!.getBoundingClientRect().bottom,
          heading.nextElementSibling!.getBoundingClientRect().top - box.bottom,
        ];
      });
    expect(await gaps()).toEqual([16, 16]);
    await start();
    expect(await gaps()).toEqual([16, 16]);
    await expect(page.getByTestId("door-chip-general")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("contact-path-desks").tap();
    await expect(page).toHaveURL(/\/contact\?door=general&brand=Sample#who-to-contact$/);
    expect(errors).toEqual([]);
  });

  test("an early island choice on careers is applied", async ({ page }) => {
    const { start } = await openEarly(page, "/careers");
    await page.getByRole("button", { name: "Guam", exact: true }).tap();
    await start();
    await expect(page).toHaveURL(/branch=guam-hq/);
  });

  test("no then photo leaves the entire comparison off the homepage", async ({ page }) => {
    const { start } = await openEarly(page, "/", { missingThenPhoto: true });
    await expect(page.locator("#then-now")).toHaveCount(0);
    await start();
    // The HQ number arrives in the same settings response as the missing photo.
    await expect(page.getByTestId("home-phone-link")).toBeVisible();
    await expect(page.getByRole("slider")).toHaveCount(0);
    await expect(page.locator("#then-now")).toHaveCount(0);
  });

  test("the slider accepts drags once both photos arrive", async ({ page }) => {
    const { errors, start } = await openEarly(page, "/");
    const slider = page.getByRole("slider");
    await expect(slider).toHaveCount(0);
    await start();
    const photo = page.getByTestId("then-now");
    await photo.scrollIntoViewIfNeeded();
    const box = (await photo.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.3, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, y, { steps: 4 });
    await expect(slider).toHaveAttribute("aria-valuenow", "80");
    await page.mouse.move(box.x + box.width * 0.2, y, { steps: 4 });
    await page.mouse.up();
    await expect(slider).toHaveAttribute("aria-valuenow", "20");
    // Released: moving the mouse no longer drags.
    await page.mouse.move(box.x + box.width * 0.6, y, { steps: 4 });
    await expect(slider).toHaveAttribute("aria-valuenow", "20");
    expect(errors).toEqual([]);
  });

  test("arrow keys move the slider after the photos arrive", async ({ page }) => {
    const { start } = await openEarly(page, "/");
    const slider = page.getByRole("slider");
    await expect(slider).toHaveCount(0);
    await start();
    await slider.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(slider).toHaveAttribute("aria-valuenow", "75");
  });

  test("controls that can't work yet aren't shown", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { start } = await openEarly(page, "/");
    // Reduced motion swaps the slider for two photos; the timeline's controls come with its data.
    await expect(page.locator(".tn-handle")).toBeHidden();
    await expect(page.locator(".play")).toBeHidden();
    const shown = page.locator("main button:visible");
    await expect(shown).toHaveCount(0);
    await start();
    await expect(page.locator("[data-compare-mode=side-by-side]")).toBeVisible();
  });

  test("Play stays hidden while the mosaic is loading", async ({ page }) => {
    const { start } = await openEarly(page, "/");
    await page.route("**/api/v1/public/site_settings", () => new Promise(() => {}));
    await start();
    await expect(page.getByTestId("mosaic-hero")).toHaveAttribute("data-hero-state", "waiting");
    await expect(page.locator(".play")).toBeHidden();
  });

  test("the hero photo and wording stay when the API is down", async ({ page }) => {
    await serveHeroPhoto(page);
    const { start } = await openEarly(page, "/");
    await page.route("**/api/v1/public/**", (route) => route.abort());
    const photo = page.getByTestId("mosaic-hero-photo");
    const baked = {
      src: await photo.getAttribute("src"),
      headline: await page.getByRole("heading", { level: 1 }).innerText(),
      lede: await page.locator(".hero-lede").innerText(),
    };
    expect(baked.src).toContain("https://media.ambros-e2e.invalid/");
    await start();
    await expect(page.getByTestId("mosaic-hero")).toHaveAttribute("data-hero-state", "settled");
    // The failed answer has arrived once the hero has stopped waiting, so look again after it.
    await expect(page.locator(".hero-frame--empty")).toHaveCount(0);
    await expect(photo).toHaveCount(1);
    await expect(photo).toHaveAttribute("src", baked.src!);
    await expect.poll(() => heroPhotoWidth(page)).toBeGreaterThan(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(baked.headline);
    await expect(page.locator(".hero-lede")).toHaveText(baked.lede);
  });

  test("the hero photo comes down when the API says staff withdrew it", async ({ page }) => {
    // The stubbed answer has no hero photo; the build's has one, and it loads fine.
    await serveHeroPhoto(page);
    const { start } = await openEarly(page, "/");
    await expect.poll(() => heroPhotoWidth(page)).toBeGreaterThan(0);
    await start();
    await expect(page.getByTestId("mosaic-hero-photo")).toHaveCount(0);
  });

  test("a page whose app is gone reloads once and recovers", async ({ page }) => {
    await installRoutes(page);
    let asked = 0;
    await page.route(APP_CHUNK, (route) =>
      (asked += 1) === 1 ? route.fulfill({ status: 404, body: "" }) : route.continue(),
    );
    await page.goto("/about");
    await expect(page.locator(READY)).toHaveCount(1);
    await expect(page.locator("#load-retry")).toHaveCount(0);
  });

  test("a page that keeps failing reloads once, then offers to try again", async ({ page }) => {
    await installRoutes(page);
    let broken = true;
    await page.route(APP_CHUNK, (route) =>
      broken ? route.fulfill({ status: 404, body: "" }) : route.continue(),
    );
    const loads = countPageLoads(page);
    await page.goto("/about");
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    await page.waitForTimeout(500);
    expect(loads).toHaveLength(2);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    broken = false;
    await retry.click();
    await expect(page.locator(READY)).toHaveCount(1);
    await expect(retry).toHaveCount(0);
  });

  test("a missing page chunk reloads the new address once, then keeps the page", async ({
    page,
  }) => {
    await installRoutes(page);
    await page.route("**/assets/EventsPage-*.js", (route) =>
      route.fulfill({ status: 404, body: "" }),
    );
    await page.goto("/");
    await expect(page.locator(READY)).toHaveCount(1);
    const loads = countPageLoads(page);
    await page.locator("footer").getByRole("link", { name: "Events", exact: true }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await page.waitForTimeout(500);
    expect(loads).toHaveLength(1);
  });

  test("a page chunk that fails after the visitor moved on does nothing", async ({ page }) => {
    await installRoutes(page);
    let fail: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      fail = resolve;
    });
    await page.route("**/assets/EventsPage-*.js", async (route) => {
      await held;
      await route.fulfill({ status: 404, body: "" });
    });
    await page.goto("/");
    await expect(page.locator(READY)).toHaveCount(1);
    const loads = countPageLoads(page);
    const footer = page.locator("footer");
    await footer.getByRole("link", { name: "Events", exact: true }).click();
    await expect(page).toHaveURL(/\/events$/);
    await footer.getByRole("link", { name: "Contact", exact: true }).first().click();
    await expect(page.locator("form")).toBeVisible();
    const failed = page.waitForResponse("**/assets/EventsPage-*.js");
    fail();
    await failed;
    await page.waitForTimeout(500);
    expect(loads).toEqual([]);
    await expect(page.locator("#load-retry")).toHaveCount(0);
    await expect(page.locator("form")).toBeVisible();
  });

  // What Netlify answers for a file a deploy replaced, and a connection that dropped.
  const STYLESHEET_FAILURES = {
    "is gone": (route: Route) =>
      route.fulfill({
        status: 404,
        headers: { "content-type": "text/html", "x-content-type-options": "nosniff" },
        body: "<!doctype html><title>Not found</title>",
      }),
    "never arrives": (route: Route) => route.abort(),
  };
  for (const [what, failWith] of Object.entries(STYLESHEET_FAILURES)) {
    test(`a page whose stylesheet ${what} reloads once and recovers`, async ({ page }) => {
      await installRoutes(page);
      let asked = 0;
      await page.route("**/assets/index-*.css", (route) =>
        (asked += 1) === 1 ? failWith(route) : route.continue(),
      );
      const loads = countPageLoads(page);
      await page.goto("/about");
      await expect.poll(() => loads.length).toBe(2);
      await expect(page.locator(READY)).toHaveCount(1);
      await page.waitForLoadState();
      await page.waitForTimeout(300);
      expect(loads).toHaveLength(2);
      await expect(page.locator("#load-retry")).toHaveCount(0);
    });

    test(`a stylesheet that ${what} every time ends in Try again`, async ({ page }) => {
      await installRoutes(page);
      await page.route("**/assets/index-*.css", failWith);
      const loads = countPageLoads(page);
      await page.goto("/about");
      await expect.poll(() => loads.length).toBe(2);
      await expect(page.locator(READY)).toHaveCount(1);
      await page.waitForLoadState();
      await page.waitForTimeout(500);
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      expect(loads).toHaveLength(2);
    });
  }

  test("a page whose files are all fine loads once", async ({ page }) => {
    await installRoutes(page);
    const loads = countPageLoads(page);
    for (const path of ["/about", "/contact"]) {
      await page.goto(path);
      await expect(page.locator(READY)).toHaveCount(1);
      await page.waitForTimeout(300);
      await expect(page.locator("#load-retry")).toHaveCount(0);
    }
    expect(loads).toHaveLength(2);
  });

  test("coming Back to a page left while it was starting starts it again", async ({ page }) => {
    await installRoutes(page);
    // Left before the browser's own first pageshow, which would otherwise end "leaving" early.
    await page.addInitScript(() =>
      window.addEventListener("pageshow", (event) => {
        if (event.isTrusted) event.stopImmediatePropagation();
      }),
    );
    let left = false;
    await page.route(APP_CHUNK, async (route) => {
      if (left) return route.continue();
      // Following a link cancels the download. The browser then keeps this page as it was.
      await page.evaluate(() => window.dispatchEvent(new Event("beforeunload")));
      await route.abort();
    });
    await page.goto("/about");
    await page.waitForTimeout(300);
    await expect(page.locator(READY)).toHaveCount(0);
    left = true;
    // Playwright turns the back/forward cache off, so this is the event a return from it sends.
    await page.evaluate(() =>
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
    );
    await expect(page.locator(READY)).toHaveCount(1);
    await expect(page.locator("#load-retry")).toHaveCount(0);
  });

  test("pages open the connection to the API early", async ({ request }) => {
    for (const path of ["/", "/contact"]) {
      const html = await (await request.get(path)).text();
      expect(html).toMatch(
        /<link rel="preconnect" href="https:\/\/api\.ambros-e2e\.invalid" crossorigin/,
      );
    }
  });
});

// D-29: the Ambros CSP names exact origins (apps/ambros/csp.ts), never a wildcard `https:`.
// The local preview server sends the CSP the build wrote to dist/_headers
// (apps/ambros/vite/netlifyPreview.ts), so each page in this block loads under the header Netlify
// serves. Hermetic: API and media are stubbed, with photos on the build's media origin and fetches
// to its API origin, and a page fails on any securitypolicyviolation event or CSP console error.

const CSP_MEDIA = "https://media.ambros-e2e.invalid";

function cspPhoto(id: number, key: string, alt: string) {
  return {
    id,
    object_key: key,
    url: `${CSP_MEDIA}/${key}`,
    alt_text: alt,
    license_status: "licensed",
    usage_scope: "open_corporate",
  };
}

const CSP_TILES = Array.from({ length: 8 }, (_, i) => ({
  ...cspPhoto(200 + i, `mosaic/tile-${i}.svg`, `Synthetic archive photo ${i + 1}.`),
  focal_point: "50% 50%",
}));

const CSP_SITE_SETTINGS = {
  hero_mosaic: {
    target: cspPhoto(199, "site/hq.svg", "Synthetic headquarters."),
    tiles: CSP_TILES,
  },
  team_media: cspPhoto(198, "site/team.svg", "Synthetic team outside the headquarters."),
  team_media_caption: "Synthetic team",
  brands_door_media: cspPhoto(197, "site/door.svg", "Synthetic warehouse aisle."),
};

const CSP_BRAND = {
  id: 1,
  slug: "synthetic-island-tea",
  name: "Synthetic Island Tea",
  supplier_name: "Synthetic Refreshment Co.",
  category_slug: "non-alcoholic",
  category_name: "Non-Alcoholic Beverages",
  summary: "Synthetic refreshment.",
  is_tobacco_corporate_only: false,
  logo_media: cspPhoto(11, "brands/tea-logo.svg", "Synthetic Island Tea logo"),
  hero_media: cspPhoto(12, "brands/tea-hero.svg", "Synthetic Island Tea bottles"),
  is_new_arrival: false,
  territory_slugs: ["guam-hq"],
  service_market_ids: [],
  featured: true,
  sort_order: 10,
};

const CSP_JOB = {
  id: 7,
  slug: "synthetic-warehouse-associate",
  title: "Synthetic Warehouse Associate",
  department: "Warehouse",
  employment_type: "full_time",
  location_label: "Harmon Industrial Park, Guam",
  summary: "Synthetic job fixture.",
  responsibilities: "Synthetic responsibilities.",
  qualifications: "Synthetic qualifications.",
  compensation_note: null,
  published_at: "2026-12-01T00:00:00Z",
  closes_at: null,
  application_pdf_url: `/api/v1/public/jobs/synthetic-warehouse-associate/application.pdf`,
  has_external_pdf: false,
  branch: { id: 1, slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
  effective_fields: [],
};

const CSP_INITIATIVE = {
  id: 3,
  slug: "synthetic-cleanup",
  title: "Synthetic beach cleanup",
  summary: "Synthetic community work.",
  media: cspPhoto(31, "community/cleanup.svg", "Volunteers on a synthetic beach."),
};

async function installCspRoutes(page: Page) {
  await page.route(`${CSP_MEDIA}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="100%" height="100%" fill="#EBE3D6"/></svg>',
    }),
  );
  await page.route("**/api/v1/public/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (payload: unknown) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    if (p.endsWith("/site_settings")) return json({ site_settings: CSP_SITE_SETTINGS });
    if (p.endsWith("/brand_categories"))
      return json({
        brand_categories: [
          {
            id: 4,
            slug: "non-alcoholic",
            name: "Non-Alcoholic Beverages",
            regulated_category: false,
            sort_order: 10,
            brand_count: 1,
          },
        ],
      });
    if (p.endsWith(`/brands/${CSP_BRAND.slug}`)) return json({ brand: CSP_BRAND });
    if (p.endsWith("/brands")) return json({ brands: [CSP_BRAND], guam_date: "2026-12-21" });
    if (p.endsWith(`/jobs/${CSP_JOB.slug}`))
      return json({
        job: CSP_JOB,
        applicant_privacy_notice: "Synthetic notice.",
        platform_mode: "preview",
      });
    if (p.endsWith("/jobs"))
      return json({ jobs: [CSP_JOB], departments: ["Warehouse"], platform_mode: "preview" });
    if (p.endsWith("/community_initiatives"))
      return json({ community_initiatives: [CSP_INITIATIVE] });
    if (p.endsWith("/contact_desks")) return json({ contact_desks: [] });
    if (p.endsWith("/branches")) return json({ branches: [] });
    if (p.endsWith("/announcements")) return json({ announcements: [] });
    if (p.endsWith("/history_milestones")) return json({ history_milestones: [] });
    if (p.endsWith("/leadership_profiles")) return json({ leadership_profiles: [] });
    return json({ events: [] });
  });
}

const CSP_PAGES = [
  "/",
  "/brands",
  `/brands/${CSP_BRAND.slug}`,
  "/careers",
  `/careers/${CSP_JOB.slug}/apply`,
  "/community",
  "/events",
  "/contact",
  "/privacy",
];

test.describe("Ambros CSP: exact origins, no violations (D-29)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic CSP checks run against the local build only.");

  test("the served CSP has no wildcard source", async ({ request }) => {
    const response = await request.get("/");
    const csp = response.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("img-src 'self' data: https://media.ambros-e2e.invalid");
    expect(csp).toContain("connect-src 'self' https://api.ambros-e2e.invalid");
    for (const directive of csp.split(";")) {
      const tokens = directive.trim().split(/\s+/).slice(1);
      expect(tokens, directive).not.toContain("https:");
      expect(tokens, directive).not.toContain("*");
    }
  });

  for (const path of CSP_PAGES) {
    test(`${path} loads with no CSP violation`, async ({ page }) => {
      const violations: string[] = [];
      page.on("console", (message) => {
        if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
      });
      await page.exposeFunction("__cspViolation", (detail: string) => violations.push(detail));
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) => {
          (window as unknown as { __cspViolation: (d: string) => void }).__cspViolation(
            `${event.violatedDirective} blocked ${event.blockedURI}`,
          );
        });
      });
      await installCspRoutes(page);
      const response = await page.goto(path, { waitUntil: "load" });
      expect(response?.headers()["content-security-policy"]).toBeTruthy();
      await expect(page.locator("main, #main, [role=main]").first()).toBeVisible();
      // Scroll through so lazy photos load under the policy too.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 600) {
          window.scrollTo(0, y);
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
      });
      await page.waitForLoadState("networkidle");
      expect(violations).toEqual([]);
    });
  }
});
