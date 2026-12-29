import { expect, test, type Page } from "@playwright/test";

// p1.14: the "Who to contact for what" desk directory and the heritage road's Oceania map
// journey. Hermetic: the public API is stubbed with synthetic data. Desk numbers use the
// never-assigned 000 exchange (they are not real lines).

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());

const DESKS = [
  {
    id: 1,
    slug: "synthetic-beer-wine",
    name: "Beer & Wine",
    description: "Synthetic beer desk.",
    hours_text: null,
    branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
    brand_category_slugs: ["beer", "wine", "liquor"],
    phone: "+1 671 000 0101",
    whatsapp_e164: "+16710000101",
    email: null,
    main_line_phone: "+1 (671) 000-1949",
    display_contact_name: null,
    is_demo_placeholder: true,
    position: 10,
  },
  {
    id: 2,
    slug: "synthetic-new-accounts",
    name: "New Accounts",
    description: "Synthetic accounts desk.",
    hours_text: "Synthetic hours",
    branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
    brand_category_slugs: [],
    phone: null,
    whatsapp_e164: null,
    email: "accounts@example.test",
    main_line_phone: "+1 (671) 000-1949",
    display_contact_name: null,
    is_demo_placeholder: false,
    position: 20,
  },
];

function stop(
  id: number,
  era_slug: string,
  year_label: string,
  stop_location: string,
  map_stop: string,
) {
  return {
    id,
    era_slug,
    year_label,
    stop_location,
    title: `Synthetic ${year_label} stop`,
    body: "Synthetic body.",
    sort_order: id * 10,
    media: null,
    photo: null,
    facts: [],
    map_stop,
  };
}

const ROAD = [
  stop(1, "1949-guam-founding", "1949", "East Hagåtña, Guam", "east_hagatna"),
  stop(2, "1974-marpac-saipan", "1974", "Saipan, CNMI", "saipan"),
  stop(3, "1982-one-million-cases", "1977–1983", "Guam & Chuuk (FSM)", "micronesia"),
  stop(4, "1984-export-wholesaler-of-the-year", "1984", "Anigua, Guam", "anigua"),
  stop(5, "1990-shimbros-palau", "1990", "Malakal, Koror, Palau", "palau"),
  stop(
    6,
    "2014-harmon-hq-and-sopac",
    "2014",
    "Harmon, Guam & Pago Pago, AS",
    "harmon_american_samoa",
  ),
  stop(7, "2023-2024-mawar-and-75th", "2023–2024", "All Four Island Hubs", "all_islands"),
];
const BRAND_DETAIL = {
  brand: {
    id: 9,
    slug: "synthetic-juice",
    name: "Synthetic Island Juice",
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    summary: "Synthetic summary.",
    is_tobacco_corporate_only: false,
    is_new_arrival: true,
    territory_slugs: ["guam-hq", "saipan-marpac", "palau-shimbros", "american-samoa-sopac"],
    service_market_ids: [1, 2, 3, 4, 5],
    featured: false,
    sort_order: 1,
  },
  og: {
    title: "Synthetic",
    description: "Synthetic",
    image_url: null,
    og_title: "Synthetic",
    og_description: "Synthetic",
    og_image: null,
  },
  territories: [
    { id: 1, slug: "guam-hq", name: "Ambros Inc. — Guam HQ", territory_code: "GU" },
    { id: 2, slug: "saipan-marpac", name: "MarPac — Saipan (CNMI)", territory_code: "MP" },
    { id: 3, slug: "palau-shimbros", name: "Shimbros International — Palau", territory_code: "PW" },
    {
      id: 4,
      slug: "american-samoa-sopac",
      name: "SoPac Inc. — American Samoa",
      territory_code: "AS",
    },
  ],
  service_markets: [
    { id: 1, slug: "fsm-yap", name: "Yap", region_group: "fsm" },
    { id: 2, slug: "fsm-chuuk", name: "Chuuk", region_group: "fsm" },
    { id: 3, slug: "fsm-pohnpei", name: "Pohnpei", region_group: "fsm" },
    { id: 4, slug: "fsm-kosrae", name: "Kosrae", region_group: "fsm" },
    { id: 5, slug: "rmi-majuro", name: "Majuro / Kwajalein", region_group: "marshall_islands" },
  ],
};

const KINDS = ["guam", "saipan", "export", "guam", "palau", "samoa", "today"];

async function installRoutes(page: Page) {
  await page.route("**/api/v1/public/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/brands/synthetic-juice")
      ? BRAND_DETAIL
      : path.endsWith("/contact_desks")
        ? { contact_desks: DESKS }
        : path.endsWith("/history_milestones")
          ? { history_milestones: ROAD }
          : path.endsWith("/leadership_profiles")
            ? { leadership_profiles: [] }
            : path.endsWith("/branches")
              ? { branches: [] }
              : path.endsWith("/jobs")
                ? { jobs: [], departments: [], platform_mode: "preview" }
                : path.endsWith("/community_initiatives")
                  ? { community_initiatives: [] }
                  : path.endsWith("/events")
                    ? { events: [] }
                    : path.endsWith("/site_settings")
                      ? { site_settings: { hero_mosaic: { target: null, tiles: [] } } }
                      : { announcements: [] };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

test.describe("Who to contact for what (p1.14)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic desk checks run against the local build only.");

  for (const viewport of [
    ...VIEWPORTS,
    { width: 320, height: 680 },
    { width: 1280, height: 820 },
    { width: 1536, height: 900 },
  ]) {
    test(`renders only set channels as working links, labels demo numbers, no gate, no horizontal scroll at ${viewport.width}px`, async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await installRoutes(page);
      await page.goto(`${baseURL}/contact`, { waitUntil: "load" });

      await expect(page.getByTestId("contact-path-desks")).toHaveAccessibleName(
        "Find the right desk",
      );
      const directory = page.getByTestId("contact-desk-directory");
      await expect(directory).toBeVisible();
      const beer = page.getByTestId("desk-synthetic-beer-wine");
      // Spec v8 §4.0: no 21+ tag on any desk.
      await expect(beer.locator(".tag21")).toHaveCount(0);
      await expect(beer).not.toContainText("21+");
      await expect(page.getByTestId("desk-demo-synthetic-beer-wine")).toBeVisible();
      await expect(beer.locator('a[href="tel:+16710000101"]')).toBeVisible();
      await expect(beer.locator('a[href="https://wa.me/16710000101"]')).toBeVisible();
      await expect(beer.locator('a[href^="mailto:"]')).toHaveCount(0);

      const accounts = page.getByTestId("desk-synthetic-new-accounts");
      await expect(accounts.locator('a[href="mailto:accounts@example.test"]')).toBeVisible();
      const mainLine = directory.locator('a[href="tel:+16710001949"]');
      await expect(mainLine).toHaveCount(1);
      await expect(mainLine).toBeVisible();
      await expect(accounts).toContainText("Ask for the New Accounts desk");
      await expect(beer).toContainText("Ask for the Beer & Wine desk");
      await expect(directory).toContainText("infant formula, jerky or tobacco");
      await expect(accounts.locator('a[href^="https://wa.me"]')).toHaveCount(0);
      await expect(page.getByTestId("desk-demo-synthetic-new-accounts")).toHaveCount(0);

      // Text only: desks carry no imagery, and there is no age gate.
      await expect(directory.locator("img")).toHaveCount(0);
      await expect(page.locator("#age-gate")).toHaveCount(0);

      const tapTargets = await directory
        .locator("a.desk-link")
        .evaluateAll((links) => links.map((a) => a.getBoundingClientRect().height));
      expect(Math.min(...tapTargets)).toBeGreaterThanOrEqual(44);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
      await context.close();
    });
  }
});

async function mapState(page: Page) {
  const map = page.getByTestId("heritage-journey-map");
  return {
    kind: await map.getAttribute("data-journey-kind"),
    layer: await map.getAttribute("data-journey-layer"),
  };
}

async function expectLanded(page: Page, index: number) {
  const map = page.getByTestId("heritage-journey-map");
  await expect(map).toHaveAttribute("data-journey-kind", KINDS[index]!);
  await expect(map).toHaveAttribute("data-journey-settled", "true", { timeout: 6000 });
  if (KINDS[index] === "export") {
    await expect(page.getByRole("tab", { selected: true })).toContainText("Guam & Micronesia");
    await expect(page.getByTestId("heritage-active-card")).toContainText("Guam & Micronesia");
    await expect(map).toContainText("Guam & Micronesia");
  }
  const state = await mapState(page);
  expect(state.layer).toBe(KINDS[index] === "guam" ? "guam" : "oceania");
  if (state.layer === "oceania") {
    const geometry = await page.evaluate(() => {
      const stage = document.querySelector(".oc-stage")!.getBoundingClientRect();
      const panelEl = document.querySelector<HTMLElement>("[data-testid=heritage-stop-panel]")!;
      const panel = panelEl.getBoundingClientRect();
      // What the visitor can actually see: stage ∩ panel ∩ viewport.
      const visible = {
        left: Math.max(stage.left, panel.left, 0),
        right: Math.min(stage.right, panel.right, window.innerWidth),
        top: Math.max(stage.top, panel.top),
        bottom: Math.min(stage.bottom, panel.bottom),
      };
      const clipped = Array.from(
        document.querySelectorAll(".oc-stage .oc-label, .oc-stage .oc-pin"),
      )
        .map((el) => ({ text: el.textContent ?? "pin", r: el.getBoundingClientRect() }))
        .filter(
          ({ r }) =>
            r.left < visible.left - 1 ||
            r.right > visible.right + 1 ||
            r.top < visible.top - 1 ||
            r.bottom > visible.bottom + 1,
        )
        .map(({ text }) => text);
      return {
        stageRight: stage.right,
        panelRight: panel.right,
        innerWidth: window.innerWidth,
        panelScroll: panelEl.scrollWidth,
        panelClient: panelEl.clientWidth,
        clipped,
      };
    });
    expect(geometry.stageRight, `stage overflows the panel at stop ${index}`).toBeLessThanOrEqual(
      geometry.panelRight + 1,
    );
    expect(
      geometry.stageRight,
      `stage overflows the viewport at stop ${index}`,
    ).toBeLessThanOrEqual(geometry.innerWidth + 1);
    expect(
      geometry.panelScroll,
      `panel content wider than the panel at stop ${index}`,
    ).toBeLessThanOrEqual(geometry.panelClient + 1);
    expect(geometry.clipped, `labels clipped at stop ${index}`).toEqual([]);
  }
}

/**
 * Generic clip check: no element whose overflow is hidden (or clip) has content wider than
 * itself, unless it deliberately frames wider content (a ChipRow, the road, the map stage,
 * the hero frame or the then/now slider), and the page itself never scrolls sideways.
 */
async function expectNothingClipped(page: Page, route: string) {
  const result = await page.evaluate(() => {
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const clipsX = ["hidden", "clip"].includes(style.overflowX);
      if (!clipsX) continue;
      if (
        el.closest(
          "[data-chip-row], .road-view, .oc-stage, .hero-frame, .mosaic, .archival, .tn, svg",
        )
      )
        continue;
      // Deliberate one-line text that ends in an ellipsis.
      if (
        el.matches(
          ".sr-only, .hero-cap, .desk-link-value, .truncate, .card-badges, .logo-territories",
        )
      )
        continue;
      if (el.scrollWidth > el.clientWidth + 1) {
        offenders.push(
          `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} ${el.scrollWidth}>${el.clientWidth}`,
        );
      }
    }
    return {
      offenders: offenders.slice(0, 10),
      pageWide: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  expect(result.pageWide, `${route} scrolls sideways`).toBe(false);
  expect(result.offenders, `${route} clips content`).toEqual([]);
}

test.describe("No clipped content at narrow widths (p1.14 ChipRow sweep)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic layout checks run against the local build only.");

  const SWEEP: [string, number][] = [
    ["/", 390],
    ["/", 320],
    ["/about", 390],
    ["/about", 320],
    ["/contact", 390],
    ["/brands", 390],
    ["/brands/synthetic-juice", 390],
    ["/careers", 390],
    ["/events", 390],
    ["/oceania/not-a-hub", 390],
  ];

  for (const [route, width] of SWEEP) {
    test(`${route} clips nothing at ${width}px`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      await installRoutes(page);
      await page.goto(`${baseURL}${route}`, { waitUntil: "load" });
      await page.waitForTimeout(600);
      if (route === "/brands/synthetic-juice") {
        await expect(page.getByTestId("brand-detail-content")).toBeVisible();
        await expect(page.getByText("New arrival", { exact: true })).toBeVisible();
      }
      if (route === "/about") {
        // The 2014 stop has the most map UI: the Samoa view, the Harmon/Samoa view toggle
        // and the island quick-jumps.
        await page.locator("#road").scrollIntoViewIfNeeded();
        await page.getByRole("tab", { name: /2014/ }).dispatchEvent("click");
        await expect(page.getByTestId("heritage-journey-map")).toHaveAttribute(
          "data-journey-settled",
          "true",
          { timeout: 6000 },
        );
        await expect(page.getByTestId("journey-view-toggle")).toBeVisible();
        const toggle = await page.getByTestId("journey-view-toggle").evaluate((el) => ({
          chipRow: el.getAttribute("data-chip-row"),
          overflow: el.scrollWidth - el.clientWidth,
        }));
        expect(toggle).toEqual({ chipRow: "true", overflow: 0 });
      }
      await expectNothingClipped(page, `${route} at ${width}px`);
      await context.close();
    });
  }
});

test.describe("Heritage road Oceania journey (p1.14)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic journey checks run against the local build only.");

  for (const viewport of VIEWPORTS) {
    test(`arrows, taps, keyboard and swipe land every stop forward and back at ${viewport.width}px`, async ({
      browser,
      baseURL,
    }) => {
      test.setTimeout(120_000);
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await installRoutes(page);
      await page.goto(`${baseURL}/about`, { waitUntil: "load" });
      await page.locator("#road").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("heritage-journey-map")).toBeVisible();

      const next = page.getByRole("button", { name: "Next milestone" });
      const prev = page.getByRole("button", { name: "Previous milestone" });
      for (let i = 1; i < ROAD.length; i += 1) {
        await next.click();
        await expectLanded(page, i);
      }
      for (let i = ROAD.length - 2; i >= 0; i -= 1) {
        await prev.click();
        await expectLanded(page, i);
      }

      // Tap a stop, then keyboard arrows.
      // The road pans with the truck, so a far stop can sit outside the visible road strip;
      // tap it the way the road delivers the tap (a click on the stop button).
      await page.getByRole("tab", { name: /1990/ }).dispatchEvent("click");
      await page.getByRole("tab", { name: /1990/ }).focus();
      await expectLanded(page, 4);
      await page.keyboard.press("ArrowRight");
      await expectLanded(page, 5);
      await page.keyboard.press("ArrowLeft");
      await expectLanded(page, 4);

      // Swipe the road (touch pointer) left = next stop, right = previous stop.
      const view = page.locator(".road-view");
      const box = (await view.boundingBox())!;
      const y = box.y + box.height / 2;
      const swipe = async (fromX: number, toX: number) => {
        await view.dispatchEvent("pointerdown", {
          pointerType: "touch",
          pointerId: 7,
          clientX: fromX,
          clientY: y,
        });
        await view.dispatchEvent("pointerup", {
          pointerType: "touch",
          pointerId: 7,
          clientX: toX,
          clientY: y,
        });
      };
      await swipe(box.x + box.width * 0.7, box.x + box.width * 0.2);
      await expectLanded(page, 5);
      await swipe(box.x + box.width * 0.2, box.x + box.width * 0.7);
      await expectLanded(page, 4);
      await context.close();
    });
  }

  test("the map starts with the truck's current duration, including the first drive", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);
    await page.goto("/about");
    const truck = page.getByTestId("heritage-truck-track");
    await expect(page.getByTestId("oceania-camera")).toBeAttached();
    const durations = [];
    for (const year of ["1974", "2014"]) {
      await page.getByRole("tab", { name: new RegExp(year) }).dispatchEvent("click");
      await expect(truck).toHaveClass(/moving/);
      const duration = await truck.evaluate(
        (el) => parseFloat(getComputedStyle(el).transitionDuration) * 1000,
      );
      durations.push(duration);
      const camera = page.getByTestId("oceania-camera");
      await expect
        .poll(() =>
          camera.evaluate((el) =>
            el.getAnimations().map((anim) => anim.effect?.getTiming().duration),
          ),
        )
        .toContain(Math.round(duration));
      await expect(truck).not.toHaveClass(/moving/);
    }
    expect(durations[1]).toBeGreaterThan(durations[0]!);
  });

  test("reduced motion cuts straight to each view without animating", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await installRoutes(page);
    await page.goto(`${baseURL}/about`, { waitUntil: "load" });
    await page.locator("#road").scrollIntoViewIfNeeded();
    for (let i = 1; i < ROAD.length; i += 1) {
      await page.getByRole("button", { name: "Next milestone" }).click();
      const map = page.getByTestId("heritage-journey-map");
      // Settled synchronously: no camera animation is ever started.
      expect(await map.getAttribute("data-journey-settled")).toBe("true");
      expect(await map.getAttribute("data-journey-kind")).toBe(KINDS[i]);
      // Script-driven (Web Animations) moves only; CSS transitions are already 0.01ms here.
      const running = await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                !(a instanceof CSSTransition) &&
                !(a instanceof CSSAnimation) &&
                (a.effect as KeyframeEffect | null)?.target?.closest?.(".journey"),
            ).length,
      );
      expect(running).toBe(0);
    }
    await context.close();
  });
});
