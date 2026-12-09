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
    age_restricted: true,
    phone: "+1 671 000 0101",
    whatsapp_e164: "+16710000101",
    email: null,
    main_line_phone: null,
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
    age_restricted: false,
    phone: null,
    whatsapp_e164: null,
    email: "accounts@example.test",
    main_line_phone: "+1 (671) 000-1949",
    display_contact_name: null,
    is_demo_placeholder: false,
    position: 20,
  },
];

function stop(id: number, era_slug: string, year_label: string, stop_location: string) {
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
  };
}

const ROAD = [
  stop(1, "1949-guam-founding", "1949", "East Hagåtña, Guam"),
  stop(2, "1974-marpac-saipan", "1974", "Saipan, CNMI"),
  stop(3, "1982-one-million-cases", "1977–1983", "Guam & Chuuk (FSM)"),
  stop(4, "1984-export-wholesaler-of-the-year", "1984", "Anigua, Guam"),
  stop(5, "1990-shimbros-palau", "1990", "Malakal, Koror, Palau"),
  stop(6, "2014-harmon-hq-and-sopac", "2014", "Harmon, Guam & Pago Pago, AS"),
  stop(7, "2023-2024-mawar-and-75th", "2023–2024", "All Four Island Hubs"),
];
const KINDS = ["guam", "saipan", "export", "guam", "palau", "samoa", "today"];

async function installRoutes(page: Page) {
  await page.route("**/api/v1/public/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/contact_desks")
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

  for (const viewport of VIEWPORTS) {
    test(`renders only set channels as working links, labels demo numbers, no gate, no horizontal scroll at ${viewport.width}px`, async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await installRoutes(page);
      await page.goto(`${baseURL}/contact`, { waitUntil: "load" });

      const directory = page.getByTestId("contact-desk-directory");
      await expect(directory).toBeVisible();
      const beer = page.getByTestId("desk-synthetic-beer-wine");
      await expect(beer.getByText("21+")).toBeVisible();
      await expect(page.getByTestId("desk-demo-synthetic-beer-wine")).toBeVisible();
      await expect(beer.locator('a[href="tel:+16710000101"]')).toBeVisible();
      await expect(beer.locator('a[href="https://wa.me/16710000101"]')).toBeVisible();
      await expect(beer.locator('a[href^="mailto:"]')).toHaveCount(0);

      const accounts = page.getByTestId("desk-synthetic-new-accounts");
      await expect(accounts.locator('a[href="mailto:accounts@example.test"]')).toBeVisible();
      await expect(accounts.locator('a[href="tel:+16710001949"]')).toBeVisible();
      await expect(accounts.locator('a[href^="https://wa.me"]')).toHaveCount(0);
      await expect(page.getByTestId("desk-demo-synthetic-new-accounts")).toHaveCount(0);

      // Text only: the 21+ desk carries no imagery and never opens the age gate.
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
  const state = await mapState(page);
  expect(state.layer).toBe(KINDS[index] === "guam" ? "guam" : "oceania");
  if (state.layer === "oceania") {
    // Every label and pin sits inside the map stage (none clipped).
    const clipped = await page.evaluate(() => {
      const stage = document.querySelector(".oc-stage")!.getBoundingClientRect();
      return Array.from(document.querySelectorAll(".oc-stage .oc-label, .oc-stage .oc-pin"))
        .map((el) => el.getBoundingClientRect())
        .filter(
          (r) =>
            r.left < stage.left - 1 ||
            r.right > stage.right + 1 ||
            r.top < stage.top - 1 ||
            r.bottom > stage.bottom + 1,
        ).length;
    });
    expect(clipped, `labels clipped at stop ${index}`).toBe(0);
  }
}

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
      await page.goto(`${baseURL}/`, { waitUntil: "load" });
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
    await page.goto(`${baseURL}/`, { waitUntil: "load" });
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
