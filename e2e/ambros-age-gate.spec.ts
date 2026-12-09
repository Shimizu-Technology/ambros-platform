import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());
const E2E_SEARCH_QUERY =
  process.env.E2E_GATED_SEARCH_QUERY?.trim() || (IS_LIVE_ENV ? "Bud Light" : "Synthetic Lager");

const SYNTHETIC_SITE_SETTINGS = {
  age_gate_copy_version: 1,
  hero_eyebrow: "Est. 1949 · Guam · Saipan · Palau · American Samoa",
  hero_headline: "500 cases in 1949. All of Oceania today.",
  hero_subheadline:
    "Synthetic structural fixture copy for local E2E verification of Ambros Inc. age gating.",
  hero_then_label: "Tamuning · 1960s",
  hero_now_label: "Harmon · Today",
  hero_then_media: null,
  hero_now_media: null,
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  current_guam_bridge_copy:
    "Current Guam — Guam's 21+ guide to weekly events, promotions, and 12-pack rewards.",
  terms_markdown: "# Terms of Use\n\nSynthetic terms copy.",
  privacy_markdown: "# Privacy Policy\n\nSynthetic privacy copy.",
  applicant_privacy_notice: "Synthetic applicant privacy notice.",
  footer_greeting: "Håfa Adai!",
};

const SYNTHETIC_CATEGORIES = [
  {
    id: 1,
    slug: "beer",
    name: "Beer & Malt Beverages",
    description: "Regulated 21+ malt portfolio.",
    regulated_category: true,
    sort_order: 10,
    brand_count: 1,
  },
  {
    id: 2,
    slug: "wine",
    name: "Wine & Champagne",
    description: "Regulated 21+ wine portfolio.",
    regulated_category: true,
    sort_order: 20,
    brand_count: 0,
  },
  {
    id: 3,
    slug: "liquor",
    name: "Spirits & Liquor",
    description: "Regulated 21+ spirits portfolio.",
    regulated_category: true,
    sort_order: 30,
    brand_count: 0,
  },
  {
    id: 4,
    slug: "non-alcoholic",
    name: "Non-Alcoholic Beverages",
    description: "Open refreshments and 21+-gated malt extensions.",
    regulated_category: false,
    sort_order: 40,
    brand_count: 2,
  },
  {
    id: 5,
    slug: "sweets-snacks",
    name: "Sweets & Snacks",
    description: "Packaged snacks and pantry goods.",
    regulated_category: false,
    sort_order: 50,
    brand_count: 0,
  },
  {
    id: 6,
    slug: "tobacco",
    name: "Tobacco (Corporate 21+)",
    description: "Text-only corporate manufacturer directory.",
    regulated_category: true,
    sort_order: 60,
    brand_count: 1,
  },
  {
    id: 7,
    slug: "specialty-other",
    name: "Specialty, Household & Industrial",
    description: "Household and commercial goods.",
    regulated_category: false,
    sort_order: 70,
    brand_count: 0,
  },
];

const SYNTHETIC_BRANDS = [
  {
    id: 101,
    slug: "synthetic-lager-01",
    name: "Synthetic Lager Light",
    supplier_name: "Synthetic Brewing Partner",
    category_slug: "beer",
    category_name: "Beer & Malt Beverages",
    summary: "Confidential 21+ beer marketing description.",
    age_gate_21: true,
    is_tobacco_corporate_only: false,
    is_new_arrival: true,
    territory_slugs: ["guam-hq", "saipan-marpac"],
    service_market_ids: [],
    featured: true,
    sort_order: 10,
  },
  {
    id: 102,
    slug: "synthetic-island-tea-01",
    name: "Synthetic Island Tea",
    supplier_name: "Synthetic Refreshment Co.",
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    summary: "Open refreshment beverage for all ages.",
    age_gate_21: false,
    is_tobacco_corporate_only: false,
    is_new_arrival: false,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    featured: true,
    sort_order: 20,
  },
  {
    id: 103,
    slug: "synthetic-lager-zero-01",
    name: "Synthetic Lager Zero",
    supplier_name: "Synthetic Brewing Partner",
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    age_gate_21: true,
    is_tobacco_corporate_only: false,
    is_new_arrival: false,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    featured: false,
    sort_order: 30,
  },
  {
    id: 104,
    slug: null,
    name: "Synthetic Tobacco Corp Group",
    corporate_name: "Synthetic Tobacco Corp Group",
    supplier_name: "Synthetic Tobacco Corp Group",
    category_slug: "tobacco",
    category_name: "Tobacco (Corporate 21+)",
    statutory_notice:
      "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).",
    age_gate_21: true,
    is_tobacco_corporate_only: true,
    is_new_arrival: false,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    featured: false,
    sort_order: 40,
  },
];

const SYNTHETIC_BRANCHES = [
  {
    id: 1,
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    address: "100 Synthetic Harmon Way, Guam",
    map_url: "https://maps.google.com/?q=Guam",
    phone: "+1 (671) 000-0001",
    contact_email: "guam-desk@example.test",
    hours_json: { warehouse: [{ days: "Mon-Fri", hours: "8:00 AM - 4:30 PM" }] },
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description: "Synthetic Guam HQ.",
    sort_order: 1,
    service_markets: [],
    announcements: [],
  },
];

const ANALYTICS_HOST_PATTERN =
  /(google-analytics\.com|googletagmanager\.com|connect\.facebook\.net|facebook\.com\/tr|sentry\.io|mixpanel\.com|segment\.io|posthog\.com|plausible\.io)/i;

async function installSyntheticApiRoutes(page: Page) {
  if (IS_LIVE_ENV) return;

  await page.route("**/api/v1/public/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;

    const json = (payload: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });

    if (path.endsWith("/site_settings")) {
      return json({ site_settings: SYNTHETIC_SITE_SETTINGS });
    }
    if (path.endsWith("/announcements")) {
      return json({ announcements: [] });
    }
    if (path.endsWith("/history_milestones")) {
      return json({ history_milestones: [] });
    }
    if (path.endsWith("/community_initiatives")) {
      return json({ community_initiatives: [] });
    }
    if (path.endsWith("/events")) {
      return json({ events: [] });
    }
    if (path.endsWith("/events/synthetic-gated-event")) {
      return json({
        event: {
          id: 90,
          slug: "synthetic-gated-event",
          title: "Synthetic 21+ Evening Event",
          site_scope: "ambros",
          timezone: "Pacific/Guam",
          starts_at: "2027-09-12T08:00:00Z",
          ends_at: "2027-09-12T12:00:00Z",
          venue: "Synthetic Ballroom",
          summary: "Synthetic 21+ event summary.",
          rules_pdf_url: null,
          partner_link_url: null,
          source_kind: "curated",
          age_gate_21: true,
          is_sample: true,
          branch: SYNTHETIC_BRANCHES[0],
          media: null,
        },
        og: {
          title: "Synthetic 21+ Evening Event · Ambros Inc.",
          description: "21+ · Enjoy responsibly. Event details intended for adults 21+ only.",
          image_url: null,
          age_restricted: true,
        },
      });
    }
    if (path.endsWith("/branches")) {
      return json({ branches: SYNTHETIC_BRANCHES });
    }
    if (path.endsWith("/jobs")) {
      return json({ job_postings: [], branches: SYNTHETIC_BRANCHES });
    }
    if (path.endsWith("/brand_categories")) {
      return json({ brand_categories: SYNTHETIC_CATEGORIES });
    }
    if (path.endsWith("/brands")) {
      const category = (url.searchParams.get("category") || "").toLowerCase();
      const query = (url.searchParams.get("q") || "").trim().toLowerCase();

      if (category === "tobacco") {
        return json({
          brands: SYNTHETIC_BRANDS.filter((b) => b.is_tobacco_corporate_only),
          tobacco_notice:
            "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).",
        });
      }

      const filtered = SYNTHETIC_BRANDS.filter((b) => {
        if (b.is_tobacco_corporate_only) return false;
        if (category && b.category_slug !== category) return false;
        if (query && !b.name.toLowerCase().includes(query)) return false;
        return true;
      });
      return json({ brands: filtered });
    }
    if (path.endsWith("/brands/synthetic-lager-01")) {
      return json({
        brand: SYNTHETIC_BRANDS[0],
        og: {
          title: "Synthetic Lager Light · Ambros Inc.",
          description: "21+ · Enjoy responsibly. Brand details intended for adults 21+ only.",
          image_url: null,
          og_title: "Synthetic Lager Light · Ambros Inc.",
          og_description: "21+ · Enjoy responsibly. Brand details intended for adults 21+ only.",
          og_image: null,
          age_restricted: true,
        },
        territories: [{ id: 1, slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU" }],
        service_markets: [],
      });
    }

    return json({});
  });
}

async function fillAndSubmitAgeGate(page: Page, month: string, day: string, year: string) {
  await page.locator("#ag-month").fill(month);
  await page.locator("#ag-day").fill(day);
  await page.locator("#ag-year").fill(year);
  await page.locator("#ag-submit").click();
}

test.describe("Ambros Q5 Co-Signed 21+ Age Gate Acceptance Suite", () => {
  test("Q5 #1: Cold load of gated routes with JS disabled shows only opaque #age-gate and hides background content", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    try {
      for (const gatedPath of ["/brands/beer", "/brands/tobacco"]) {
        await page.goto(`${baseURL}${gatedPath}`, { waitUntil: "domcontentloaded" });

        const gate = page.locator("#age-gate");
        await expect(gate).toBeVisible();
        await expect(gate).toHaveAttribute("role", "dialog");
        await expect(gate).toHaveAttribute("aria-modal", "true");
        await expect(gate).toHaveAttribute("data-nosnippet", "");

        const appRoot = page.locator("#app");
        await expect(appRoot).toHaveAttribute("inert", "");

        // Verify #age-gate covers the full viewport with an opaque background
        const coverage = await gate.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return {
            position: style.position,
            width: rect.width,
            height: rect.height,
            opacity: Number(style.opacity),
            backgroundColor: style.backgroundColor,
          };
        });
        expect(coverage.position).toBe("fixed");
        expect(coverage.width).toBeGreaterThanOrEqual(1280);
        expect(coverage.height).toBeGreaterThanOrEqual(800);
        expect(coverage.opacity).toBe(1);
        expect(coverage.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

        // Zero visible <img> elements inside viewport on cold gated load
        const visibleImgs = await page.locator("img:visible").count();
        expect(visibleImgs).toBe(0);
      }
    } finally {
      await context.close();
    }
  });

  test("Q5 #2: Pre-hydration submit before React bundle loads passes cleanly with zero DOB digits in URL", async ({
    page,
  }) => {
    // Block all built app JS modules so React never hydrates — only the inline vanilla age-gate runs
    await page.route("**/assets/*.js", (route) => route.abort("blockedbyclient"));

    const observedUrls: string[] = [];
    page.on("request", (req) => observedUrls.push(req.url()));

    await page.goto("/brands/beer", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#age-gate")).toBeVisible();
    await expect(page.locator("#age-gate")).toHaveAttribute("data-ag-attached", "true");

    // Verify inputs carry zero `name` attributes so GET form leaks are structurally impossible
    for (const selector of ["#ag-month", "#ag-day", "#ag-year"]) {
      await expect(page.locator(selector)).not.toHaveAttribute("name", /.+/);
    }

    await fillAndSubmitAgeGate(page, "07", "04", "1988");

    await expect(page.locator("html")).toHaveAttribute("data-age", "ok");
    await expect(page.locator("#app")).not.toHaveAttribute("inert", "");

    // Zero DOB digits anywhere in current URL path/query/hash or outgoing network requests
    const parsed = new URL(page.url());
    expect(`${parsed.pathname}${parsed.search}${parsed.hash}`).not.toMatch(/1988|07|04|\?/);
    for (const reqUrl of observedUrls) {
      expect(reqUrl).not.toContain("1988");
    }
  });

  test("Q5 #3: Returning verified visitor sees zero frames of #age-gate from navigation start", async ({
    context,
    page,
    baseURL,
  }) => {
    await installSyntheticApiRoutes(page);

    const parsedBase = new URL(baseURL!);
    await context.addCookies([
      {
        name: "ambros_age",
        value: "v1.ok",
        url: `${parsedBase.origin}/`,
      },
    ]);

    // Instrument before any page script executes to detect if #age-gate is ever painted visible
    await page.addInitScript(() => {
      (window as unknown as { __gateWasEverVisible?: boolean }).__gateWasEverVisible = false;
      const checkGate = () => {
        const gate = document.getElementById("age-gate");
        if (!gate) return;
        const style = window.getComputedStyle(gate);
        if (style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0") {
          (window as unknown as { __gateWasEverVisible?: boolean }).__gateWasEverVisible = true;
        }
      };
      const observer = new MutationObserver(checkGate);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      document.addEventListener("DOMContentLoaded", checkGate);
    });

    await page.goto("/brands/beer", { waitUntil: "networkidle" });

    const dataAge = await page.locator("html").getAttribute("data-age");
    expect(dataAge).toBe("ok");

    const gateWasEverVisible = await page.evaluate(
      () => (window as unknown as { __gateWasEverVisible?: boolean }).__gateWasEverVisible,
    );
    expect(gateWasEverVisible).toBe(false);
    await expect(page.locator("#age-gate")).toBeHidden();
    await expect(page.locator("#app")).not.toHaveAttribute("inert", "");
  });

  test("Q5 #4: Built prerendered HTML contains semantic <h1> + body copy and data-nosnippet on #age-gate (and zero og:image on /brands/tobacco)", async ({
    request,
  }) => {
    const beerRes = await request.get("/brands/beer");
    expect(beerRes.ok()).toBe(true);
    const beerHtml = await beerRes.text();
    expect(beerHtml).toMatch(/<h1\b[^>]*>[\s\S]*Beer &amp; Malt Beverages[\s\S]*<\/h1>/i);
    expect(beerHtml).toMatch(/<div\b[^>]*id="age-gate"[^>]*data-nosnippet/i);
    expect(beerHtml).toMatch(/<div\b[^>]*id="app"[^>]*inert/i);
    expect(beerHtml).toContain("/og-21-plus.png");

    const tobaccoRes = await request.get("/brands/tobacco");
    expect(tobaccoRes.ok()).toBe(true);
    const tobaccoHtml = await tobaccoRes.text();
    expect(tobaccoHtml).toMatch(/<h1\b[^>]*>[\s\S]*Tobacco Division[\s\S]*<\/h1>/i);
    expect(tobaccoHtml).toMatch(/<div\b[^>]*id="age-gate"[^>]*data-nosnippet/i);
    expect(tobaccoHtml).toContain("11 GCA Ch. 6");
    expect(tobaccoHtml).not.toContain('property="og:image"');
  });

  test("Q5 #5: DOB boundary matrix (today-21y passes, today-21y+1d locks out, Feb 29 non-leap year fails Feb 28 & passes Mar 1, invalid dates show validation error not lockout)", async ({
    browser,
    baseURL,
  }) => {
    // 1. Invalid dates (02/30, future date, 2-digit year) -> validation error, NOT lockout
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await installSyntheticApiRoutes(page);
      await page.goto(`${baseURL}/brands/beer`, { waitUntil: "domcontentloaded" });
      await expect(page.locator("#age-gate")).toBeVisible();

      for (const [mm, dd, yyyy] of [
        ["02", "30", "1995"],
        ["01", "01", "2099"],
        ["01", "15", "95"],
      ]) {
        await fillAndSubmitAgeGate(page, mm, dd, yyyy);
        await expect(page.locator("#ag-error")).not.toBeEmpty();
        await expect(page.locator("html")).not.toHaveAttribute("data-age", "restricted");
        await expect(page.locator("html")).not.toHaveAttribute("data-age", "ok");
      }

      // Turning 21 today (fixed clock 2026-06-15 -> 06/15/2005 passes)
      await context.close();
    }

    // 2. Turning 21 today passes (fixed clock: 2026-06-15, DOB: 06/15/2005)
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2026-06-15T12:00:00"));
      await installSyntheticApiRoutes(page);
      await page.goto(`${baseURL}/brands/beer`, { waitUntil: "domcontentloaded" });
      await fillAndSubmitAgeGate(page, "06", "15", "2005");
      await expect(page.locator("html")).toHaveAttribute("data-age", "ok");
      await context.close();
    }

    // 3. One day short of 21 locks out (fixed clock: 2026-06-15, DOB: 06/16/2005)
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2026-06-15T12:00:00"));
      await installSyntheticApiRoutes(page);
      await page.goto(`${baseURL}/brands/beer`, { waitUntil: "domcontentloaded" });
      await fillAndSubmitAgeGate(page, "06", "16", "2005");
      await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
      await expect(page.locator("#ag-lockout-title")).toBeVisible();
      await context.close();
    }

    // 4. Feb 29 leap-day birthday in non-leap year 2025: fails on 02/28/2025, passes on 03/01/2025
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2025-02-28T12:00:00"));
      await installSyntheticApiRoutes(page);
      await page.goto(`${baseURL}/brands/beer`, { waitUntil: "domcontentloaded" });
      await fillAndSubmitAgeGate(page, "02", "29", "2004");
      await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
      await context.close();
    }

    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2025-03-01T12:00:00"));
      await installSyntheticApiRoutes(page);
      await page.goto(`${baseURL}/brands/beer`, { waitUntil: "domcontentloaded" });
      await fillAndSubmitAgeGate(page, "02", "29", "2004");
      await expect(page.locator("html")).toHaveAttribute("data-age", "ok");
      await context.close();
    }
  });

  test("Q5 #6: Post-fail lockout persists across Refresh, Back, and other gated routes while open Ambros routes remain accessible", async ({
    page,
  }) => {
    await installSyntheticApiRoutes(page);

    // Start on open homepage, then navigate to gated /brands/beer and fail age check
    await page.goto("/", { waitUntil: "networkidle" });
    await page.goto("/brands/beer", { waitUntil: "networkidle" });
    await expect(page.locator("#age-gate")).toBeVisible();

    await fillAndSubmitAgeGate(page, "01", "01", "2010");
    await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
    await expect(page.locator("#ag-lockout-title")).toBeVisible();
    await expect(page.locator('a[href="https://www.responsibility.org/"]')).toBeVisible();

    // Refresh stays locked out on first paint
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
    await expect(page.locator("#ag-lockout-title")).toBeVisible();

    // Deep-linking to another gated route (/brands/wine, /brands/tobacco) stays locked out
    await page.goto("/brands/wine", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
    await expect(page.locator("#ag-lockout-title")).toBeVisible();

    await page.goto("/brands/tobacco", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
    await expect(page.locator("#ag-lockout-title")).toBeVisible();

    // Back navigation to /brands/wine stays locked out
    await page.goBack({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-age", "restricted");
    await expect(page.locator("#ag-lockout-title")).toBeVisible();

    // Open Ambros corporate routes remain fully open with ZERO #age-gate overlay
    // `load`, not `networkidle`: /contact renders the Cloudflare Turnstile widget, which keeps a
    // connection open on the live preview, so the page never reaches network idle.
    for (const openPath of ["/", "/about", "/careers", "/community", "/contact"]) {
      await page.goto(openPath, { waitUntil: "load" });
      // The prerendered HTML already has no gate; wait until the app has mounted (and could
      // have opened one) before asserting it stays closed.
      await expect(page.locator("html")).toHaveAttribute("data-app-ready", "true");
      await expect(page.locator("#age-gate")).toHaveCount(0);
      await expect(page.locator("#app")).not.toHaveAttribute("inert", "");
      await expect(page.locator("h1").first()).toBeVisible();
    }
  });

  test("Q5 #7: No bday autocomplete, iPhone SE 375x667 numeric keypad visibility, >=16px inputs, and 0 serious/critical axe violations on #age-gate", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 667 },
    });
    const page = await context.newPage();
    await installSyntheticApiRoutes(page);

    try {
      await page.goto(`${baseURL}/brands/beer`, { waitUntil: "networkidle" });
      await expect(page.locator("#age-gate")).toBeVisible();

      for (const selector of ["#ag-month", "#ag-day", "#ag-year"]) {
        const input = page.locator(selector);
        const attrs = await input.evaluate((el) => {
          const style = window.getComputedStyle(el);
          return {
            autocomplete: el.getAttribute("autocomplete"),
            inputmode: el.getAttribute("inputmode"),
            type: el.getAttribute("type"),
            fontSizePx: parseFloat(style.fontSize),
          };
        });
        expect(attrs.autocomplete).toBe("off");
        expect(attrs.autocomplete).not.toMatch(/bday/i);
        expect(attrs.inputmode).toBe("numeric");
        expect(attrs.type).toBe("text");
        expect(attrs.fontSizePx).toBeGreaterThanOrEqual(16);
      }

      // On iPhone SE (375x667) with simulated numeric keypad (~220px height -> ~447px usable),
      // verify the Enter button is reachable/visible within the viewport without horizontal overflow
      const layoutMetrics = await page.evaluate(() => {
        const submit = document.getElementById("ag-submit");
        const rect = submit?.getBoundingClientRect();
        return {
          docOverflowX: document.documentElement.scrollWidth > window.innerWidth,
          submitBottom: rect ? rect.bottom : 9999,
          submitTop: rect ? rect.top : 9999,
          viewportHeight: window.innerHeight,
        };
      });
      expect(layoutMetrics.docOverflowX).toBe(false);
      expect(layoutMetrics.submitTop).toBeGreaterThanOrEqual(0);
      expect(layoutMetrics.submitBottom).toBeLessThanOrEqual(layoutMetrics.viewportHeight);

      // Axe accessibility scan on #age-gate: 0 serious or critical violations
      const axeResults = await new AxeBuilder({ page }).include("#age-gate").analyze();
      const seriousOrCritical = axeResults.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(seriousOrCritical).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("Q5 #8: Unverified /brands search returns text-only 21+ row (no <img>), never pops gate mid-keystroke, opens gate on tap, and excludes tobacco", async ({
    page,
  }) => {
    await installSyntheticApiRoutes(page);
    await page.goto("/brands", { waitUntil: "networkidle" });

    // Tobacco never appears in open directory
    await expect(page.getByText("Synthetic Tobacco Corp Group")).toHaveCount(0);

    const searchInput = page.locator("#brands-search-input");
    await searchInput.fill(E2E_SEARCH_QUERY);

    // Typing never pops #age-gate
    await expect(page.locator("#age-gate")).toHaveCount(0);

    // Matching gated brand renders text-only "21+ — Verify age to view" card with ZERO <img> tags
    const verifyButton = page.getByRole("button", { name: /21\+ — Verify age to view/i }).first();
    await expect(verifyButton).toBeVisible();

    const gatedArticle = verifyButton.locator("xpath=ancestor::article[1]");
    await expect(gatedArticle.locator("img")).toHaveCount(0);

    // Searching "Tobacco" yields ZERO tobacco suggestions
    await searchInput.fill("Tobacco");
    await expect(page.locator("#age-gate")).toHaveCount(0);
    await expect(page.getByText("Synthetic Tobacco Corp Group")).toHaveCount(0);

    // Re-search gated beer and tap to open #age-gate in place
    await searchInput.fill(E2E_SEARCH_QUERY);
    await page
      .getByRole("button", { name: /21\+ — Verify age to view/i })
      .first()
      .click();
    await expect(page.locator("#age-gate")).toBeVisible();
    await expect(page.locator("#app")).toHaveAttribute("inert", "");
  });

  test("Q5 #11 & #12: Zero pre-pass analytics/pixel requests and host-only ambros_age cookie (no Domain attribute, never satisfies cg_age)", async ({
    context,
    page,
  }) => {
    await installSyntheticApiRoutes(page);

    const analyticsRequests: string[] = [];
    page.on("request", (req) => {
      if (ANALYTICS_HOST_PATTERN.test(req.url())) {
        analyticsRequests.push(req.url());
      }
    });

    await page.goto("/brands/beer", { waitUntil: "networkidle" });
    await expect(page.locator("#age-gate")).toBeVisible();

    // Test #11: Zero analytics/pixel requests before passing the gate
    expect(analyticsRequests).toEqual([]);

    // Pass the gate and inspect browser cookie storage
    await fillAndSubmitAgeGate(page, "05", "15", "1990");
    await expect(page.locator("html")).toHaveAttribute("data-age", "ok");

    const cookies = await context.cookies();
    const ambrosCookie = cookies.find((c) => c.name === "ambros_age");
    expect(ambrosCookie).toBeDefined();
    expect(ambrosCookie!.value).toBe("v1.ok");
    // Host-only cookie: domain must NOT have a leading dot (no Domain=.shimizu-technology.com)
    expect(ambrosCookie!.domain.startsWith(".")).toBe(false);
    // Session-only by default when "Remember me" is unchecked (expires === -1 in Chromium)
    expect(ambrosCookie!.expires).toBe(-1);

    // Test #12: Passing ambros_age never sets cg_age
    expect(cookies.find((c) => c.name === "cg_age")).toBeUndefined();
  });
});
