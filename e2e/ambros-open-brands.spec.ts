import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// p1.17 / spec v8 §4.0: the Ambros site has no age gate. No prerendered file or SPA route
// renders a gate, a lockout, #app[inert], an age cookie or a 21+ badge; beer brands are open
// (logo on /brands, detail page on a cold load); tobacco stays text-only with the statutory
// notice. Hermetic: API and media requests are stubbed. Set E2E_SCREENSHOT_DIR to keep local
// QA screenshots (never commit them: the repo is public).

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR?.trim() || "";
// Playwright runs from the repo root (playwright.config.ts).
const DIST_DIR = path.resolve(process.cwd(), "apps/ambros/dist");
const MEDIA = "https://media.ambros-e2e.invalid";
const TOBACCO_NOTICE =
  "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
  { width: 320, height: 700 },
  { width: 1280, height: 800 },
  { width: 1536, height: 900 },
];

function category(id: number, slug: string, name: string, brandCount: number, regulated = false) {
  return {
    id,
    slug,
    name,
    description: `Synthetic ${name.toLowerCase()} division.`,
    regulated_category: regulated,
    sort_order: id * 10,
    brand_count: brandCount,
  };
}

const CATEGORIES = [
  category(1, "beer", "Beer & Malt Beverages", 1, true),
  category(2, "wine", "Wine & Champagne", 0, true),
  category(3, "liquor", "Spirits & Liquor", 0, true),
  category(4, "non-alcoholic", "Non-Alcoholic Beverages", 1),
  category(5, "sweets-snacks", "Sweets & Snacks", 0),
  category(6, "tobacco", "Tobacco (Corporate)", 1, true),
  category(7, "specialty-other", "Specialty, Household & Industrial", 0),
];

function media(id: number, key: string, alt: string, scope: string) {
  return {
    id,
    object_key: key,
    url: `${MEDIA}/${key}`,
    alt_text: alt,
    license_status: "licensed",
    usage_scope: scope,
  };
}

const LAGER = {
  id: 101,
  slug: "synthetic-lager-01",
  name: "Synthetic Island Lager",
  supplier_name: "Synthetic Brewing Partner",
  category_slug: "beer",
  category_name: "Beer & Malt Beverages",
  summary: "Crisp synthetic island lager.",
  tasting_notes: "Synthetic malt notes.",
  is_tobacco_corporate_only: false,
  logo_media: media(
    11,
    "brands/synthetic-lager-logo.svg",
    "Synthetic Island Lager logo",
    "gated_alcohol",
  ),
  hero_media: media(
    12,
    "brands/synthetic-lager-hero.svg",
    "Synthetic Island Lager bottles",
    "gated_alcohol",
  ),
  is_new_arrival: true,
  territory_slugs: ["guam-hq"],
  service_market_ids: [],
  featured: true,
  sort_order: 10,
};

const TEA = {
  id: 102,
  slug: "synthetic-island-tea-01",
  name: "Synthetic Island Tea",
  supplier_name: "Synthetic Refreshment Co.",
  category_slug: "non-alcoholic",
  category_name: "Non-Alcoholic Beverages",
  summary: "Open refreshment beverage.",
  is_tobacco_corporate_only: false,
  logo_media: null,
  is_new_arrival: false,
  territory_slugs: ["guam-hq"],
  service_market_ids: [],
  featured: true,
  sort_order: 20,
};

const TOBACCO = {
  id: 104,
  slug: null,
  name: "Synthetic Tobacco Corp Group",
  corporate_name: "Synthetic Tobacco Corp Group",
  supplier_name: "Synthetic Tobacco Corp Group",
  category_slug: "tobacco",
  category_name: "Tobacco (Corporate)",
  statutory_notice: TOBACCO_NOTICE,
  is_tobacco_corporate_only: true,
  is_new_arrival: false,
  territory_slugs: ["guam-hq"],
  service_market_ids: [],
  featured: false,
  sort_order: 40,
};

const BRANCH = {
  id: 1,
  slug: "guam-hq",
  name: "Guam Headquarters",
  territory_code: "GU",
  timezone: "Pacific/Guam",
  address: "100 Synthetic Harmon Way, Guam",
  phone: "(671) 477-1826",
  hours_json: { warehouse: [{ days: "Mon-Fri", hours: "8:00 AM - 4:30 PM" }] },
  crest_media: null,
  hero_media: null,
  description: "Synthetic Guam HQ.",
  sort_order: 1,
  service_markets: [],
  announcements: [],
};

const ADULT_EVENT = {
  id: 90,
  slug: "synthetic-adult-event",
  title: "Synthetic Evening Tasting",
  site_scope: "ambros",
  timezone: "Pacific/Guam",
  starts_at: "2027-09-12T08:00:00Z",
  ends_at: "2027-09-12T12:00:00Z",
  venue: "Synthetic Ballroom",
  summary: "Synthetic tasting for adults 21 and over.",
  rules_pdf_url: null,
  partner_link_url: null,
  source_kind: "curated",
  age_gate_21: true,
  is_sample: true,
  branch: { id: 1, slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU" },
  media: null,
};

/** A small labelled SVG so screenshots show where each image sits. */
function svg(label: string, width: number, height: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#EBE3D6"/><text x="50%" y="50%" font-family="sans-serif" font-size="${Math.round(height / 6)}" fill="#1C1916" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;
}

async function installRoutes(page: Page) {
  if (IS_LIVE_ENV) return;
  await page.route(`${MEDIA}/**`, (route) => {
    const key = new URL(route.request().url()).pathname;
    const body = key.includes("hero")
      ? svg("Synthetic lager bottles", 1200, 600)
      : svg(key.includes("tea") ? "Island Tea" : "Island Lager", 320, 160);
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body });
  });
  await page.route("**/api/v1/public/**", (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (payload: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });

    if (p.endsWith("/brand_categories")) return json({ brand_categories: CATEGORIES });
    if (p.endsWith("/brands")) {
      const cat = (url.searchParams.get("category") ?? "").toLowerCase();
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      if (cat === "tobacco")
        return json({ brands: [TOBACCO], tobacco_statutory_notice: TOBACCO_NOTICE });
      const brands = [LAGER, TEA].filter(
        (b) =>
          (!cat || b.category_slug === cat) &&
          (!q || `${b.name} ${b.summary}`.toLowerCase().includes(q)),
      );
      return json({ brands, guam_date: "2026-12-09", tobacco_statutory_notice: TOBACCO_NOTICE });
    }
    if (p.endsWith(`/brands/${LAGER.slug}`)) {
      return json({
        brand: LAGER,
        og: {
          title: `${LAGER.name} · Ambros Inc.`,
          description: LAGER.summary,
          image_url: null,
          og_title: `${LAGER.name} · Ambros Inc.`,
          og_description: LAGER.summary,
          og_image: null,
          age_restricted: false,
        },
        territories: [{ id: 1, slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU" }],
        service_markets: [],
      });
    }
    if (p.endsWith(`/events/${ADULT_EVENT.slug}`)) {
      return json({
        event: ADULT_EVENT,
        og: {
          title: `${ADULT_EVENT.title} · Ambros Inc.`,
          description: ADULT_EVENT.summary,
          image_url: null,
          age_restricted: true,
        },
      });
    }
    if (p.endsWith("/events")) return json({ events: [ADULT_EVENT] });
    if (p.endsWith("/branches/guam-hq")) return json({ branch: BRANCH });
    if (p.endsWith("/branches")) return json({ branches: [BRANCH] });
    if (p.endsWith("/jobs")) return json({ jobs: [], departments: [], platform_mode: "preview" });
    if (p.endsWith("/site_settings"))
      return json({ site_settings: { hero_mosaic: { target: null, tiles: [] } } });
    if (p.endsWith("/history_milestones")) return json({ history_milestones: [] });
    if (p.endsWith("/leadership_profiles")) return json({ leadership_profiles: [] });
    if (p.endsWith("/community_initiatives")) return json({ community_initiatives: [] });
    if (p.endsWith("/contact_desks")) return json({ contact_desks: [] });
    if (p.endsWith("/announcements")) return json({ announcements: [] });
    return json({});
  });
}

// On macOS WebKit, Option-Tab includes links in keyboard navigation.
function tabKey(browserName: string) {
  return browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
}

async function waitForApp(page: Page) {
  await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
}

/** Spec v8 §4.0: nothing on the page may gate, lock out or badge a visitor by age. */
async function expectNoAgeGate(page: Page, label: string) {
  const findings = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.getElementById("age-gate")) problems.push("#age-gate");
    if (document.getElementById("app")?.hasAttribute("inert")) problems.push("#app[inert]");
    if (document.documentElement.dataset.age) problems.push("html[data-age]");
    if (/(^|;\s*)ambros_age=/.test(document.cookie)) problems.push("ambros_age cookie");
    const badge = document.querySelector(
      '.tag21, .card-badge-21, .gated-card, [data-ag-reset], [data-testid*="gated"], [data-testid^="event-badge-21"]',
    );
    if (badge) problems.push(`badge or gated element: ${badge.outerHTML.slice(0, 120)}`);
    // Any element whose own text is just "21+" is a badge.
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      if (el.children.length === 0 && el.textContent?.trim() === "21+") {
        problems.push(`21+ badge: ${el.outerHTML.slice(0, 120)}`);
        break;
      }
    }
    const text = document.body.innerText;
    for (const phrase of ["Verify age", "Reset age gate", "Age verification required"]) {
      if (text.toLowerCase().includes(phrase.toLowerCase())) problems.push(`text "${phrase}"`);
    }
    return problems;
  });
  expect(findings, `${label}: ${findings.join(", ")}`).toEqual([]);
  const cookies = await page.context().cookies();
  expect(cookies.map((c) => c.name)).not.toContain("ambros_age");
}

async function saveScreenshot(page: Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: true });
}

test.describe("Ambros has no age gate (p1.17, spec v8 §4.0)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic no-gate checks run against the local build only.");

  const crestSizes = [390, 700, 768, 900, 1024, 1280, 1536].flatMap((width) =>
    [1, 2, 3].map((deviceScaleFactor) => ({ width, deviceScaleFactor })),
  );
  for (const { width, deviceScaleFactor } of [
    { width: 320, deviceScaleFactor: 2 },
    ...crestSizes,
  ]) {
    test.describe(`island crests at ${width}px and ${deviceScaleFactor}x`, () => {
      test.use({ viewport: { width, height: 844 }, deviceScaleFactor, reducedMotion: "reduce" });

      test("matches Home crest widths and keeps raster logos within their source dimensions on Home and island hubs", async ({
        page,
      }) => {
        await installRoutes(page);
        const branches = ["saipan-marpac", "palau-shimbros", "american-samoa-sopac"].map(
          (slug, i) => ({
            ...BRANCH,
            id: i + 2,
            slug,
            name: "Synthetic branch",
            crest_media: media(i + 1, `${slug}-logo.png`, "Synthetic crest", "open_corporate"),
          }),
        );
        await page.route("**/api/v1/public/branches", (route) =>
          route.fulfill({ json: { branches } }),
        );
        for (const branch of branches) {
          await page.route(`**/api/v1/public/branches/${branch.slug}`, (route) =>
            route.fulfill({ json: { branch } }),
          );
          const png = await page.evaluate(
            (height) => {
              const canvas = document.createElement("canvas");
              canvas.width = 80;
              canvas.height = height;
              canvas.getContext("2d")!.fillRect(0, 0, 80, height);
              return canvas.toDataURL().split(",")[1]!;
            },
            branch.slug.endsWith("sopac") ? 44 : 80,
          );
          await page.route(branch.crest_media.url, (route) =>
            route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64") }),
          );
        }
        await page.goto("/");
        for (const branch of branches) {
          const crest = page.getByTestId(`company-${branch.slug}`).locator("img");
          await crest.scrollIntoViewIfNeeded();
          await expect(crest).toHaveJSProperty("naturalWidth", 80);
          await expect(crest).toBeVisible();
          const size = await crest.evaluate((img: HTMLImageElement) => {
            const rect = img.getBoundingClientRect();
            return {
              width: rect.width * devicePixelRatio,
              height: rect.height * devicePixelRatio,
              naturalWidth: img.naturalWidth,
              naturalHeight: img.naturalHeight,
            };
          });
          expect(size.width).toBeLessThanOrEqual(size.naturalWidth);
          expect(size.height).toBeLessThanOrEqual(size.naturalHeight);
        }
        expect(await page.evaluate(() => devicePixelRatio)).toBe(deviceScaleFactor);
        const tileSize = deviceScaleFactor > 1 ? 52 : width < 900 ? 64 : 76;
        const marks = page.locator(".co-crest > :is(img, svg)");
        await expect(marks).toHaveCount(4);
        const vector = (await page.locator(".co-crest > svg").boundingBox())!;
        expect(vector.height).toBeCloseTo(vector.width, 1);
        for (const mark of await marks.all()) {
          const size = await mark.evaluate((el) => {
            const mat = el.parentElement!.getBoundingClientRect();
            const logo = el.getBoundingClientRect();
            return {
              offset: logo.left + logo.width / 2 - (mat.left + mat.width / 2),
              tile: [mat.width, mat.height],
              width: logo.width,
            };
          });
          expect(size.tile).toEqual([tileSize, tileSize]);
          expect(Math.abs(size.offset)).toBeLessThan(1);
          expect(Math.abs(size.width - vector.width)).toBeLessThanOrEqual(1);
          expect(size.width).toBeCloseTo(Math.min(tileSize, 80 / deviceScaleFactor), 1);
        }
        for (const { slug } of [BRANCH, ...branches]) {
          await page.goto(`/oceania/${slug}`);
          const tile = page.getByTestId(`branch-hub-${slug}`).locator(".crest-tile");
          const mark = tile.locator("img, svg");
          await expect(mark).toBeVisible();
          if (slug !== BRANCH.slug) await expect(mark).toHaveJSProperty("naturalWidth", 80);
          const { mat, box } = await mark.evaluate((el) => ({
            mat: el.parentElement!.getBoundingClientRect().toJSON(),
            box: el.getBoundingClientRect().toJSON(),
          }));
          expect([mat.width, mat.height]).toEqual([tileSize, tileSize]);
          expect(box.width).toBeCloseTo(vector.width, 1);
          expect(box.x + box.width / 2).toBeCloseTo(mat.x + mat.width / 2, 0);
          expect(box.y + box.height / 2).toBeCloseTo(mat.y + mat.height / 2, 0);
          expect(box.width * deviceScaleFactor).toBeLessThanOrEqual(80);
          expect(box.height * deviceScaleFactor).toBeLessThanOrEqual(
            slug.endsWith("sopac") ? 44 : 80,
          );
        }
      });
    });
  }

  test("no prerendered file carries gate markup, an inert app root, age state or a gated route shell", async ({
    request,
  }) => {
    const htmlFiles = fs
      .readdirSync(DIST_DIR, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".html"));
    // Besides the two top-level pages, only the per-route sharing shells (A9) are built, and
    // every file below is scanned for gate markup.
    expect(htmlFiles.filter((file) => !file.startsWith("shells/")).sort()).toEqual([
      "app-shell.html",
      "index.html",
    ]);
    expect(fs.existsSync(path.join(DIST_DIR, "brands"))).toBe(false);

    for (const file of htmlFiles) {
      const response = await request.get(`/${file}`);
      expect(response.ok(), file).toBe(true);
      const html = await response.text();
      expect(html, file).not.toMatch(/id=["']age-gate["']/);
      expect(html, file).not.toMatch(/<div[^>]*id=["']app["'][^>]*\binert\b/);
      expect(html, file).not.toMatch(
        /ambros_age|data-age=|data-ag-reset|Reset age gate|Verify age/,
      );
      expect(html, file).not.toMatch(/<script>(?!<\/script>)/);
    }

    // CSP still blocks inline scripts: no keyword escape hatch and no hash left from the gate.
    const headers = fs.readFileSync(path.join(DIST_DIR, "_headers"), "utf8");
    const scriptSrc = headers.match(/script-src ([^;]+)/)?.[1] ?? "";
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'sha256-");
  });

  test("no SPA route renders a gate, lockout, inert app, age cookie or 21+ badge (prerendered HTML with JS off, then hydrated)", async ({
    browser,
    baseURL,
  }) => {
    const routes = [
      "/",
      "/about",
      "/brands",
      "/brands?q=lager",
      "/brands/beer",
      "/brands/wine",
      "/brands/liquor",
      "/brands/non-alcoholic",
      "/brands/tobacco",
      `/brands/${LAGER.slug}`,
      "/oceania",
      "/oceania/guam-hq",
      "/careers",
      "/community",
      "/events",
      "/events?filter=21-plus",
      `/events/${ADULT_EVENT.slug}`,
      "/contact",
      "/privacy",
      "/terms",
      "/no-such-page",
    ];

    const noJs = await browser.newContext({ javaScriptEnabled: false });
    const staticPage = await noJs.newPage();
    for (const route of routes) {
      await staticPage.goto(`${baseURL}${route}`, { waitUntil: "load" });
      await expectNoAgeGate(staticPage, `prerendered ${route}`);
    }
    await noJs.close();

    const context = await browser.newContext({ viewport: VIEWPORTS[0] });
    const page = await context.newPage();
    await installRoutes(page);
    for (const route of routes) {
      await page.goto(`${baseURL}${route}`, { waitUntil: "load" });
      await waitForApp(page);
      await page.waitForLoadState("networkidle");
      await expectNoAgeGate(page, `hydrated ${route}`);
    }
    await context.close();
  });

  for (const viewport of VIEWPORTS) {
    test(`beer brands are open at ${viewport.width}px: logo on /brands and a detail page that opens on a cold load`, async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await installRoutes(page);

      await page.goto(`${baseURL}/brands`, { waitUntil: "load" });
      await waitForApp(page);
      const card = page.getByTestId(`brand-card-${LAGER.slug}`);
      const logo = card.locator("img");
      await expect(logo).toBeVisible();
      await expect(logo).toHaveAttribute("src", LAGER.logo_media.url);
      await expect
        .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      const wordmark = page.getByTestId(`brand-card-${TEA.slug}`).locator(".logo-wordmark");
      await expect(wordmark).toHaveText(TEA.name);
      await expect(
        page.getByTestId(`brand-card-${TEA.slug}`).getByRole("link"),
      ).toHaveAccessibleName(`${TEA.name} ${TEA.summary}`);
      expect(
        await wordmark.evaluate((el) => el.scrollHeight <= el.parentElement!.clientHeight),
      ).toBe(true);
      await expect(page.getByTestId("division-tile-tobacco")).toBeVisible();
      await expectNoAgeGate(page, "/brands");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
      await saveScreenshot(page, `brands-${viewport.width}`);

      // Cold load of the detail page in a fresh context (no cookies, no history).
      const cold = await browser.newContext({ viewport });
      const detailPage = await cold.newPage();
      await installRoutes(detailPage);
      const branchRequests: string[] = [];
      detailPage.on("request", (request) => {
        if (request.url().endsWith("/api/v1/public/branches")) branchRequests.push(request.url());
      });
      await detailPage.goto(`${baseURL}/brands/${LAGER.slug}`, { waitUntil: "load" });
      await waitForApp(detailPage);
      const content = detailPage.getByTestId("brand-detail-content");
      await expect(content).toBeVisible();
      await expect(detailPage.getByRole("heading", { level: 1 })).toHaveText(`${LAGER.name}.`);
      await expect(content.locator(`img[src="${LAGER.logo_media.url}"]`)).toBeVisible();
      await expect(content.locator(`img[src="${LAGER.hero_media.url}"]`)).toBeVisible();
      await expect(content).toContainText(LAGER.summary);
      const contacts = detailPage.locator(
        'link[rel="preload"][as="fetch"][href$="/public/branches"]',
      );
      await expect(contacts).toHaveCount(1);
      expect(branchRequests).toEqual([await contacts.getAttribute("href")]);
      await expectNoAgeGate(detailPage, `/brands/${LAGER.slug}`);
      expect(
        await detailPage.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
      ).toBe(true);
      await saveScreenshot(detailPage, `beer-detail-${viewport.width}`);
      await cold.close();
      await context.close();
    });

    test(`tobacco stays text-only with the statutory notice and no gate at ${viewport.width}px`, async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await installRoutes(page);
      await page.goto(`${baseURL}/brands/tobacco`, { waitUntil: "load" });
      await waitForApp(page);
      const tobacco = page.getByTestId("tobacco-corporate-page");
      await expect(tobacco).toBeVisible();
      await expect(page.getByTestId("tobacco-statutory-notice")).toContainText("11 GCA Ch. 6");
      await expect(page.getByTestId("tobacco-manufacturers-list")).toContainText(TOBACCO.name);
      const gap = await page
        .getByTestId("tobacco-manufacturers-list")
        .evaluate(
          (el) =>
            el.getBoundingClientRect().top -
            el.previousElementSibling!.getBoundingClientRect().bottom,
        );
      expect(gap).toBeGreaterThanOrEqual(16);
      await expect(tobacco.getByRole("link", { name: "(671) 477-1826" })).toHaveAttribute(
        "href",
        "tel:+16714771826",
      );
      await expect(
        tobacco.getByRole("link", { name: /ask the operator for tobacco trade inquiries/i }),
      ).toHaveAttribute("href", "/contact#who-to-contact");
      await expect(tobacco.locator("img")).toHaveCount(0);
      await expect(tobacco.getByRole("link", { name: "contact Ambros" })).toHaveAttribute(
        "href",
        "/contact",
      );
      await expect(tobacco).not.toContainText("Corporate only");
      await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
      await expectNoAgeGate(page, "/brands/tobacco");
      await saveScreenshot(page, `tobacco-${viewport.width}`);

      // Tobacco never appears in site search.
      await page.goto(`${baseURL}/brands?q=synthetic`, { waitUntil: "load" });
      await waitForApp(page);
      await expect(page.getByTestId(`brand-card-${LAGER.slug}`)).toBeVisible();
      await expect(page.getByText(TOBACCO.name)).toHaveCount(0);

      await page.goto(`${baseURL}/`, { waitUntil: "load" });
      await waitForApp(page);
      await expect(page.getByTestId("footer-responsibility-notice")).toHaveAttribute(
        "href",
        "https://www.responsibility.org/",
      );
      await expectNoAgeGate(page, "/");
      await saveScreenshot(page, `home-${viewport.width}`);
      await context.close();
    });
  }
});

test.describe("Ambros mobile navigation and link targets", () => {
  test.skip(IS_LIVE_ENV, "Hermetic navigation checks run against the local build only.");

  for (const width of [320, 390, 768, 1280, 1536]) {
    test(`a product search leads to the product line at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 800 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await installRoutes(page);
      const item = {
        ...TEA,
        name: "Depend",
        slug: "depend",
        category_slug: "sweets-snacks",
        category_name: "Household & Family",
        summary: null,
      };
      await page.route(/\/public\/brands(\?.*)?$/, (route) =>
        route.fulfill({ json: { brands: [item, LAGER], guam_date: "2026-12-09" } }),
      );
      await page.route("**/public/brands/depend", (route) =>
        route.fulfill({
          json: {
            brand: item,
            og: { title: item.name, description: "", age_restricted: false },
            territories: [],
            service_markets: [],
          },
        }),
      );
      await page.goto("/brands");
      await waitForApp(page);
      const search = page.getByRole("searchbox");
      await search.fill("draft");
      await expect(page.getByText(/Call to check which are available on draft/)).toBeVisible();
      await search.fill("adult diap");
      const card = page.getByTestId("brand-card-depend").locator("a[data-brand-id]");
      await expect(card).toBeVisible();
      await expect(card.locator(".logo-wordmark")).toHaveText(item.name);
      await expect(card.locator(".logo-name")).toHaveText("Adult incontinence underwear");
      await expect(page.getByTestId(`brand-card-${LAGER.slug}`)).toHaveCount(0);
      await card.press("Enter");
      const product = page.getByTestId("brand-product");
      await expect(product).toHaveText("Adult incontinence underwear");
      await expect(product).toBeInViewport();
      await expect(page.getByTestId("brand-detail-facts")).toContainText(item.supplier_name);
      await page.evaluate(() => document.fonts.ready);
      expect(await product.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(
        await page
          .getByTestId("brand-detail-facts")
          .evaluate((el) => el.getBoundingClientRect().top),
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      await expect(page.getByRole("link", { name: "How to order" })).toBeInViewport();
      await saveScreenshot(page, `product-line-${width}`);
      await page.goBack();
      await expect(search).toHaveValue("adult diap");
      await expect(card).toBeVisible();
    });
  }

  for (const width of [320, 390, 768, 1280, 1536]) {
    test(`brand inquiries keep the search and island at ${width}px`, async ({
      page,
      browserName,
    }) => {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 800 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await installRoutes(page);
      await page.route("**/api/v1/public/branches", (route) =>
        route.fulfill({
          json: {
            branches: [
              BRANCH,
              {
                ...BRANCH,
                id: 2,
                slug: "saipan-marpac",
                name: "Saipan",
                territory_code: "MP",
                phone: "+1 (670) 000-0101",
              },
            ],
          },
        }),
      );
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await page.goto("/brands?territory=guam-hq");
      await waitForApp(page);
      const search = page.getByRole("searchbox");
      const status = page.locator(
        '[data-testid="brands-directory-page"] [role="status"][aria-atomic="true"]',
      );
      await search.fill("Synthetic Island Lagerr");
      await expect(status).toContainText("Did you mean Synthetic Island Lager?");
      await page.getByRole("button", { name: "Did you mean Synthetic Island Lager?" }).click();
      await expect(search).toBeFocused();
      await expect(status).toContainText("Results updated for");
      await page.getByRole("button", { name: "Clear search" }).click();
      await expect(search).toBeFocused();
      await search.fill("beer");
      const result = page.getByTestId(`brand-card-${LAGER.slug}`);
      await expect(result).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await overflow()).toBe(0);
      for (const row of await page.locator(".b-tools .tabs-chips").all()) {
        const visible = await row.evaluate((el) => {
          const bounds = el.getBoundingClientRect();
          return [...el.querySelectorAll("button")].filter((button) => {
            const box = button.getBoundingClientRect();
            return box.left >= bounds.left - 1 && box.right <= bounds.right + 1 && box.height >= 44;
          }).length;
        });
        expect(visible).toBeGreaterThanOrEqual(2);
      }
      await saveScreenshot(page, `buyer-search-${width}`);
      await expect(result.locator('a[href^="tel:"]')).toHaveAttribute("href", "tel:+16714771826");
      const card = result.locator("a[data-brand-id]");
      await search.press(tabKey(browserName));
      const skip = page.getByRole("link", { name: "Skip to results" });
      await expect(skip).toBeFocused();
      await expect(skip).toBeInViewport();
      await skip.press("Enter");
      await expect(card).toBeFocused();
      expect(
        await card.evaluate(
          (el) =>
            el.getBoundingClientRect().top -
            document.querySelector(".b-search-bar")!.getBoundingClientRect().bottom,
        ),
      ).toBeGreaterThanOrEqual(0);
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute("href", `/brands/${LAGER.slug}?territory=guam-hq`);
      await page.evaluate(() => document.fonts.ready);
      await card.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      const position = await page.evaluate(() => scrollY);
      expect(position).toBeGreaterThan(0);
      await card.click();
      const hubs = page.getByTestId("brand-availability-hubs");
      await expect(hubs.getByRole("link", { name: /Call Saipan/ })).toHaveAttribute(
        "href",
        "tel:+16700000101",
      );
      await expect(hubs.locator('a[href^="tel:"]')).toHaveCount(2);
      expect(await overflow()).toBe(0);
      await expect(page.locator(".menu-btn:visible")).toHaveCount(width < 1024 ? 1 : 0);
      await expect(page.getByRole("link", { name: "How to order" })).toBeInViewport();
      const gap = await page.evaluate(
        () =>
          document.querySelector(".bd-facts")!.getBoundingClientRect().top -
          document.querySelector("main .page-band")!.getBoundingClientRect().bottom,
      );
      expect(gap).toBeGreaterThan(0);
      await saveScreenshot(page, `brand-inquiry-${width}`);
      await hubs.getByRole("link", { name: "Ask about this brand on Saipan" }).click();
      const message = page.locator('textarea[name="message"]');
      await expect(message).toHaveValue(`Can you tell me if ${LAGER.name} is available on Saipan?`);
      const company = page.locator('select[name="branch_slug"]');
      await expect(company).toHaveValue("saipan-marpac");
      expect((await company.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await overflow()).toBe(0);
      await page.goBack();
      await expect(hubs).toBeVisible();
      await page.goBack();
      await expect(search).toHaveValue("beer");
      await expect(card).toBeFocused();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(position);
      await search.fill("unlisted & rare");
      const empty = page.getByTestId("brands-empty-state");
      await expect(status).toContainText("No brands match");
      const call = empty.locator('a[href^="tel:"]');
      await expect(call).toHaveCount(1);
      expect(await call.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(
        44,
      );
      expect(await overflow()).toBe(0);
      await empty.getByRole("link", { name: "Contact us" }).click();
      await expect(message).toHaveValue("Can you tell me if unlisted & rare is available on Guam?");
    });
  }

  test("the mobile menu keeps keyboard focus until closed on a brand detail page", async ({
    page,
    browserName,
  }) => {
    const tab = tabKey(browserName);
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);
    await page.goto(`/brands/${LAGER.slug}`);
    await expect(page.getByTestId("brand-detail-content")).toBeVisible();

    const toggle = page.getByRole("button", { name: "Open navigation menu" });
    const menu = page.getByRole("dialog", { name: "Mobile navigation" });
    const links = menu.getByRole("link");
    const first = links.first();
    const close = menu.getByRole("button", { name: "Close menu" });
    await toggle.click();
    await expect(first).toBeVisible();
    for (const link of await links.all()) {
      await expect(link).toBeFocused();
      await page.keyboard.press(tab);
    }
    await expect(close).toBeFocused();
    await page.keyboard.press(tab);
    await expect(first).toBeFocused();
    await page.keyboard.press(`Shift+${tab}`);
    await expect(close).toBeFocused();
    await page.keyboard.press(`Shift+${tab}`);
    await expect(links.last()).toBeFocused();
    await saveScreenshot(page, "brand-menu-390");

    await close.click();
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.press("Enter");
    await expect(first).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test("Terms and the careers privacy link have 44px targets on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);
    await page.goto("/careers");
    await waitForApp(page);
    for (const link of [
      page.getByRole("link", { name: "Terms", exact: true }),
      page.getByRole("link", { name: /Read our full Privacy Policy/ }),
    ]) {
      await expect(link).toBeVisible();
      const box = await link.boundingBox();
      expect.soft(box!.width).toBeGreaterThanOrEqual(44);
      expect.soft(box!.height).toBeGreaterThanOrEqual(44);
    }
    if (SCREENSHOT_DIR) {
      await saveScreenshot(page, "careers-390");
      await page.setViewportSize({ width: 1280, height: 900 });
      await saveScreenshot(page, "careers-1280");
    }
  });
});

test.describe("Directory layout", () => {
  test.skip(IS_LIVE_ENV, "Uses synthetic desks and island listings.");
  test.use({ reducedMotion: "reduce" });

  for (const width of [700, 768, 900, 1024, 1280, 1536]) {
    test(`long brand filters fit the available space at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installRoutes(page);
      const service_markets = [
        "Chuuk",
        "Kosrae",
        "Pohnpei",
        "Yap",
        "Marshall Islands",
        "Synthetic market",
      ].map((name, id) => ({
        id: id + 1,
        name,
        slug: `market-${id}`,
        region_group: "fsm",
        sort_order: id,
      }));
      await page.route("**/public/branches", (route) =>
        route.fulfill({ json: { branches: [{ ...BRANCH, service_markets }] } }),
      );
      await page.route("**/public/brand_categories", (route) =>
        route.fulfill({
          json: {
            brand_categories: [
              ...CATEGORIES.slice(0, -1),
              category(7, "specialty-other", "Industrial Solutions", 1),
            ],
          },
        }),
      );
      await page.goto("/brands");
      await expect(page.getByRole("button", { name: /Industrial Solutions/ })).toBeVisible();
      const last = page.getByRole("button", { name: "Synthetic market" });
      await expect(last).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const id of ["brands-division-filters", "brands-island-filters"]) {
        const row = page.getByTestId(id);
        const overflow = await row.evaluate((el) => el.scrollWidth - el.clientWidth);
        if (width < 1024) {
          expect(overflow).toBeGreaterThan(0);
          await expect(row).toHaveAttribute("data-fade-end", "true");
          continue;
        }
        expect(overflow).toBe(0);
        await expect(row).toHaveCSS("mask-image", "none");
        await expect(page.getByTestId(id + "-scroll-end")).toHaveCount(0);
        const clipped = await row.evaluate((el) => {
          const bounds = el.getBoundingClientRect();
          return Array.from(el.querySelectorAll("button"))
            .filter((button) => {
              const r = button.getBoundingClientRect();
              return (
                r.left < bounds.left - 1 ||
                r.right > bounds.right + 1 ||
                r.top < bounds.top ||
                r.bottom > bounds.bottom ||
                r.height < 44 ||
                r.width < 44
              );
            })
            .map((el) => el.textContent);
        });
        expect(clipped).toEqual([]);
      }
      if (width >= 1024) {
        const top = (await last.boundingBox())!.y;
        await last.click();
        await expect(last).toHaveAttribute("aria-pressed", "true");
        expect((await last.boundingBox())!.y).toBe(top);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      }
    });
  }

  for (const width of [320, 390, 768, 1280, 1536]) {
    test.describe(`touch at ${width}px`, () => {
      test.use({ hasTouch: true });
      test("division counts and result contacts fit", async ({ page, browserName }) => {
        await checkDirectory(page, browserName, width, true);
      });
    });
  }

  for (const width of [320, 390]) {
    test.describe(`mouse at ${width}px`, () => {
      test.use({ hasTouch: false });
      test("division counts and result contacts fit", async ({ page, browserName }) => {
        await checkDirectory(page, browserName, width, false);
      });
    });
  }

  async function checkDirectory(page: Page, browserName: string, width: number, touch: boolean) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 800 });
    await installRoutes(page);
    const territory = "american-samoa-sopac";
    const market = { id: 11, name: "Chuuk", slug: "chuuk", region_group: "fsm", sort_order: 1 };
    await page.route("**/public/branches", (route) =>
      route.fulfill({
        json: {
          branches: [
            { ...BRANCH, service_markets: [market] },
            {
              ...BRANCH,
              id: 2,
              slug: territory,
              name: "American Samoa",
              phone: "(684) 000-0103",
            },
          ],
        },
      }),
    );
    await page.route("**/public/contact_desks", (route) =>
      route.fulfill({
        json: {
          contact_desks: [
            {
              name: "Household and industrial supplies",
              branch: { slug: "guam-hq" },
              brand_category_slugs: ["sweets-snacks"],
              phone: "(671) 000-0102",
            },
          ],
        },
      }),
    );
    await page.route("**/public/brand_categories", (route) =>
      route.fulfill({
        json: {
          brand_categories: [
            category(1, "beer", "Beer & Seltzers", 27, true),
            category(2, "wine", "Wine", 19, true),
            ...CATEGORIES.slice(2),
          ],
        },
      }),
    );
    const brands = [
      ...[1, 2].map((id) => ({
        ...TEA,
        id,
        slug: `sample-${id}`,
        name: `Sample diapers ${id}`,
        summary: null,
        category_slug: "sweets-snacks",
        category_name: "Household & Family",
        territory_slugs: [territory],
        service_market_ids: [market.id],
      })),
      ...Array.from({ length: 27 }, (_, i) => ({ ...LAGER, id: 100 + i, slug: `lager-${i}` })),
      ...Array.from({ length: 19 }, (_, i) => ({
        ...TEA,
        id: 200 + i,
        slug: `wine-${i}`,
        name: `Sample wine ${i}`,
        category_slug: "wine",
        category_name: "Wine",
        summary: null,
      })),
    ];
    await page.route(/\/public\/brands(\?.*)?$/, (route) => route.fulfill({ json: { brands } }));
    await page.goto("/brands");
    await waitForApp(page);
    const divisions = page.getByTestId("brands-division-filters");
    const beer = divisions.getByRole("button", { name: /Beer & Seltzers/ });
    const wine = divisions.getByRole("button", { name: /Wine/ });
    await expect(beer.locator(".n")).toHaveText("27");
    await expect(wine.locator(".n")).toHaveText("19");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".b-div-head + .b-note").first()).toHaveCSS("margin-top", "10px");
    if (width <= 390) {
      const search = (await page.getByRole("searchbox").boundingBox())!;
      for (const id of ["brands-division-filters", "brands-island-filters"]) {
        const row = page.getByTestId(id);
        const arrow = page.getByTestId(id + "-scroll-end");
        await expect(row).toHaveCSS("mask-image", /\b6px\b/);
        if (touch) {
          await expect(arrow).toBeHidden();
        } else {
          await expect(arrow).toBeVisible();
          const box = (await arrow.boundingBox())!;
          const strip = (await row.boundingBox())!;
          expect(box.x + box.width).toBeCloseTo(search.x + search.width, 0);
          expect(box.x - strip.x - strip.width).toBeCloseTo(4, 0);
        }
      }
    }
    for (const chip of [beer, wine]) {
      const lines = await chip.evaluate((button) => {
        const range = document.createRange();
        return Array.from(button.children, (span) => {
          range.selectNodeContents(span);
          return range.getClientRects().length;
        });
      });
      expect(lines).toEqual([1, 1]);
      await expect(chip).toHaveCSS("flex-direction", "row");
      await expect(chip).toHaveCSS("white-space", "nowrap");
      if (width === 390) await expect(chip).toBeInViewport({ ratio: 1 });
    }
    const islands = page.getByTestId("brands-island-filters");
    const rowTop = async () => (await islands.boundingBox())!.y;
    const initialTop = await rowTop();
    for (const state of ["diap", "American Samoa", "Chuuk"]) {
      if (state === "diap") await page.getByRole("searchbox").fill(state);
      else {
        await page.getByRole("searchbox").fill("");
        const button = islands.getByRole("button", { name: state, exact: true });
        if (touch) await button.tap();
        else await button.click();
        await expect(button).toHaveAttribute("aria-pressed", "true");
        if (width <= 390) {
          await expect
            .poll(() =>
              button.evaluate((el) => {
                const box = el.getBoundingClientRect();
                const row = el.parentElement!.getBoundingClientRect();
                return Math.round(Math.min(box.left - row.left, row.right - box.right));
              }),
            )
            .toBeGreaterThanOrEqual(6);
        }
        expect.soft(await rowTop(), state).toBe(initialTop);
      }
      const contacts = page.locator('.logos a[href^="tel:"]');
      await expect(contacts).toHaveCount(2);
      await expect(contacts.first()).toContainText(
        state === "American Samoa" ? "Main line" : "Household",
      );
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect.soft(overflow, state).toBe(0);
      expect
        .soft(
          await contacts.evaluateAll((links) =>
            links.every(
              (link) =>
                link.scrollWidth <= link.clientWidth &&
                link.clientWidth <= link.parentElement!.clientWidth,
            ),
          ),
          state,
        )
        .toBe(true);
      if (state !== "diap") {
        await expect(
          page.locator("#brand-results").getByRole("link", {
            name: "Ask what we carry for your island",
          }),
        ).toBeVisible();
        expect(await rowTop(), state).toBe(initialTop);
      }
      if (state === "American Samoa" && touch)
        await saveScreenshot(page, `directory-${browserName}-${width}`);
    }
    const all = islands.getByRole("button", { name: "All islands" });
    if (touch) await all.tap();
    else await all.click();
    await expect(wine.locator(".n")).toHaveText("19");
    expect(await rowTop()).toBe(initialTop);
  }
});

test.describe("Export inquiries", () => {
  test.skip(IS_LIVE_ENV, "Uses the local branch and market fixtures.");
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  for (const [id, name] of [
    [11, "Chuuk"],
    [12, "Majuro"],
  ] as const) {
    test(`switching from American Samoa to ${name} keeps the destination and Guam office`, async ({
      page,
    }) => {
      await installRoutes(page);
      const markets = [
        { id: 11, name: "Chuuk", slug: "chuuk", region_group: "fsm", sort_order: 1 },
        { id: 12, name: "Majuro", slug: "majuro", region_group: "marshall_islands", sort_order: 2 },
      ];
      await page.route("**/api/v1/public/branches", (route) =>
        route.fulfill({
          json: {
            branches: [
              { ...BRANCH, phone: "(671) 000-0102", service_markets: markets },
              {
                ...BRANCH,
                id: 2,
                slug: "american-samoa-sopac",
                name: "American Samoa",
                territory_code: "AS",
                phone: "(684) 000-0103",
              },
            ],
          },
        }),
      );
      await page.route(`**/api/v1/public/brands?service_market_id=${id}`, (route) =>
        route.fulfill({ json: { brands: [{ ...LAGER, service_market_ids: [11, 12] }] } }),
      );
      await page.goto("/brands");
      await waitForApp(page);
      const row = page.getByTestId("brands-island-filters");
      const market = row.getByRole("button", { name });
      await expect(market).toBeVisible();
      await row.getByRole("button", { name: "American Samoa" }).tap();
      await market.tap();
      await expect(row.locator('[aria-pressed="true"]')).toHaveText(name);
      await expect(page).toHaveURL(new RegExp(`/brands[?]market=${id}$`));
      await expect(row).toHaveCSS("mask-image", /\b6px\b/);
      await expect
        .poll(() =>
          market.evaluate((el) => {
            const chip = el.getBoundingClientRect();
            const bounds = el.parentElement!.getBoundingClientRect();
            return Math.min(chip.left - bounds.left, bounds.right - chip.right);
          }),
        )
        .toBeGreaterThanOrEqual(6);
      const card = page.getByTestId(`brand-card-${LAGER.slug}`);
      await expect(card.locator('a[href^="tel:"]')).toHaveAttribute("href", "tel:+16710000102");
      await card.locator("a[data-brand-id]").tap();
      const detail = page.getByTestId("brand-detail-content");
      await expect(detail).toContainText(name);
      await expect(detail.locator('a[href="tel:+16840000103"]')).toHaveCount(0);
      await detail.getByRole("link", { name: "Ask about this brand", exact: true }).tap();
      const message = page.locator('textarea[name="message"]');
      await expect(message).toHaveValue(
        `Can you tell me if ${LAGER.name} is available on ${name}?`,
      );
      await expect(page.locator('select[name="branch_slug"]')).toHaveValue("guam-hq");
      await message.fill("What is the case size?");
      await page.goBack();
      await expect(detail).toBeVisible();
      await page.goto("/contact?door=general&brand=Synthetic+Island+Tea");
      await expect(message).toHaveValue(
        "Can you tell me if Synthetic Island Tea is available on Guam?",
      );
      await page
        .getByRole("button", { name: /Restore your earlier message about Synthetic Island Lager/ })
        .tap();
      await expect(message).toHaveValue("What is the case size?");
      await expect(page.getByTestId("inquiry-form")).toContainText(name);
    });
  }
});

test.describe("Island orders and brand presentation", () => {
  test.skip(IS_LIVE_ENV, "Local brand fixtures only.");
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const [slug, island, code] of [
    ["palau-shimbros", "Palau", "PW"],
    ["saipan-marpac", "Saipan", "MP"],
  ] as const) {
    test(`company product keeps ${island} through ordering and inquiry`, async ({ page }) => {
      await installRoutes(page);
      const branch = { ...BRANCH, id: 2, slug, name: `Synthetic ${island}`, territory_code: code };
      await page.route("**/api/v1/public/branches", (route) =>
        route.fulfill({ json: { branches: [BRANCH, branch] } }),
      );
      await page.route(`**/api/v1/public/branches/${slug}`, (route) =>
        route.fulfill({ json: { branch } }),
      );
      await page.goto(`/oceania/${slug}`);
      await page.getByTestId(`branch-brand-open-${LAGER.slug}`).click();
      await expect(page.getByRole("link", { name: "How to order" })).toHaveAttribute(
        "href",
        `/brands/${LAGER.slug}?territory=${slug}#how-to-order`,
      );
      await page.getByRole("link", { name: "How to order" }).click();
      await page.getByRole("link", { name: "Ask about this brand", exact: true }).click();
      expect(new URL(page.url()).searchParams.get("branch")).toBe(slug);
      await expect(page.getByRole("combobox", { name: /Island company/ })).toHaveValue(slug);
      await expect(page.locator('textarea[name="message"]')).toHaveValue(
        `Can you tell me if ${LAGER.name} is available on ${island}?`,
      );
    });
  }

  test("brand frames and buyer headings keep their spacing across widths", async ({ page }) => {
    await installRoutes(page);
    const mark = { ...LAGER.logo_media, object_key: "poc-v1/ambros-brands/stella-artois.jpg" };
    await page.route(mark.url, (route) =>
      route.fulfill({ contentType: "image/svg+xml", body: svg("Synthetic", 300, 300) }),
    );
    await page.route(`**/api/v1/public/brands/${LAGER.slug}`, (route) =>
      route.fulfill({
        json: {
          brand: { ...LAGER, logo_media: mark },
          related_brands: [
            { ...TEA, slug: "qure", name: "Synthetic Island Water", supplier_name: null },
            { ...TEA, id: 103, supplier_name: null },
            { ...LAGER, slug: "synthetic-companion" },
          ],
          division: CATEGORIES[0],
          territories: [],
          service_markets: [],
        },
      }),
    );
    const widths = [320, 390, 768, 1280, 1536];
    const resize = async (width: number) => {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => document.fonts.ready);
    };
    const below = (selector: string) =>
      page
        .locator(selector)
        .evaluate(
          (el) =>
            el.nextElementSibling!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
        );

    await page.goto("/brands");
    const paper = page.getByTestId(`brand-card-${TEA.slug}`).locator('[data-plate="name"]');
    const frame = page.getByTestId(`brand-card-${LAGER.slug}`).locator('[data-plate="logo"]');
    await expect(paper).toBeVisible();
    for (const width of widths) {
      await resize(width);
      const photo = (await frame.boundingBox())!;
      const text = (await paper.boundingBox())!;
      expect(text.width).toBeCloseTo(photo.width, 0);
      expect(text.height).toBeCloseTo(photo.height, 0);
      expect(await paper.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    }

    await page.goto(`/brands/${LAGER.slug}`);
    const plate = page.getByTestId("brand-detail-plate");
    await expect(plate.locator("img")).toHaveJSProperty("naturalWidth", 300);
    for (const width of widths) {
      await resize(width);
      const mat = (await plate.boundingBox())!;
      const image = (await plate.locator("img").boundingBox())!;
      expect(mat.height).toBeCloseTo(mat.width * 0.4, 0);
      expect(image.width).toBeCloseTo(Math.min(300, mat.width), 0);
      expect(image.y + image.height / 2).toBeCloseTo(mat.y + mat.height / 2, 0);
      expect(await below("#brand-notes-title")).toBeCloseTo(12, 0);
      expect(await below("#brand-islands-title")).toBeCloseTo(16, 0);
      expect(await below("#brand-division-title")).toBeCloseTo(12, 0);
      expect(await below("#brand-order-title")).toBeCloseTo(12, 0);
      const related = page.getByTestId("brand-related-qure");
      await expect(related.locator(".logo-name")).toHaveText("Bottled water");
      // An unmapped brand with no caption uses the full height of the row.
      const uncaptioned = page.getByTestId(`brand-related-${TEA.slug}`);
      const title = uncaptioned.locator('[data-plate="name"]');
      expect((await title.boundingBox())!.height).toBeCloseTo(
        (await uncaptioned.boundingBox())!.height,
        0,
      );
      if (width === 390 || width === 1280) await saveScreenshot(page, `brand-spacing-${width}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    }

    await page.goto("/contact?door=new_account");
    await expect(page.getByRole("heading", { name: "Open a business account" })).toBeVisible();
    for (const width of widths) {
      await resize(width);
      expect(await below('[data-testid="message-header"] .kicker')).toBeCloseTo(8, 0);
      expect(
        await below('[data-testid="inquiry-form"] h3:has-text("Open a business account")'),
      ).toBeCloseTo(12, 0);
    }
  });
});
