import { expect, test, type Page } from "@playwright/test";
import { comparisonPhotos, stubComparisonPhotos } from "./fixtures/ambros-comparison";

// Slices W2/W3 on the public site, at 390px and 1280px (Chromium, and WebKit with E2E_WEBKIT=1).
// The admin half (e2e/admin-homepage-history.spec.ts) saves a new Then and now heading and marks a
// history stop as on the map; this half serves those same saved values from the public API and
// checks the homepage and the History road show them. Hermetic: API and media are stubbed.

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());

// The values the admin half saves.
const SAVED_HEADING = "Two homes, one family.";
const SAVED_MAP_STOP = "palau";

function siteSettings() {
  return {
    age_gate_copy_version: 1,
    hero_eyebrow: "A Guam family business, founded 1949",
    hero_headline: "Generations serving Micronesia.",
    hero_subheadline: "Synthetic support line for the W2/W3 check.",
    hero_then_label: "Synthetic Road · 1960s",
    hero_now_label: "Synthetic Park · Today",
    ...comparisonPhotos,
    team_media: comparisonPhotos.hero_then_media,
    brands_door_media: comparisonPhotos.hero_now_media,
    hero_mosaic: { target: null, tiles: [] },
    then_now_heading: SAVED_HEADING,
    then_now_lede: "Synthetic line under the heading.",
    then_caption_title: "Then · Synthetic Road",
    then_caption_text: "Synthetic then caption.",
    now_caption_title: "Now · Synthetic Park",
    now_caption_text: "Synthetic now caption.",
    company_cards: [
      { branch_slug: "guam-hq", name: "Ambros Inc.", detail: "Synthetic HQ", label: "Guam" },
      { branch_slug: "saipan-marpac", name: "MarPac", detail: "Synthetic", label: "Saipan" },
      { branch_slug: "palau-shimbros", name: "Shimbros", detail: "Synthetic", label: "Palau" },
      {
        branch_slug: "american-samoa-sopac",
        name: "SoPac",
        detail: "Synthetic",
        label: "Synthetic label that spans two lines on desktop",
      },
    ],
    headquarters: {
      name: "Synthetic Guam HQ",
      address: "Sample address, Harmon\nTamuning, Guam 96913",
      phone: "(671) 000-0100",
      map_url: null,
    },
    brand_count: 42,
    home_brand_names: ["Synthetic brand"],
    responsible_drinking_notice: "21+ · Enjoy responsibly",
    terms_markdown: "# Terms",
    privacy_markdown: "# Privacy",
    applicant_privacy_notice: "Synthetic applicant notice.",
    footer_greeting: "Håfa adai.",
  };
}

function stop(id: number, year: string, place: string, mapStop: string | null) {
  return {
    id,
    era_slug: `synthetic-${id}`,
    year_label: year,
    stop_location: place,
    title: `Synthetic stop ${year}`,
    body: "Synthetic body.",
    sort_order: id * 10,
    media: null,
    map_stop: mapStop,
    big_number: null,
    big_number_caption: null,
  };
}

// A brand-new stop (2027, Dededo) that no old slug guess knew, marked on the map by staff.
const MILESTONES = [
  {
    ...stop(1, "1949", "East Hagåtña, Guam", "east_hagatna"),
    media: { ...comparisonPhotos.hero_then_media, usage_scope: "archival_corporate" },
  },
  stop(2, "1974", "Saipan, CNMI", "saipan"),
  stop(3, "2027", "Dededo, Guam", SAVED_MAP_STOP),
];

async function installRoutes(page: Page) {
  await stubComparisonPhotos(page);
  await page.route("**/api/v1/public/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/site_settings")
      ? { site_settings: siteSettings() }
      : path.endsWith("/history_milestones")
        ? { history_milestones: MILESTONES }
        : path.endsWith("/jobs")
          ? { jobs: [], departments: [], platform_mode: "preview" }
          : path.endsWith("/branches")
            ? { branches: [] }
            : path.endsWith("/community_initiatives")
              ? { community_initiatives: [] }
              : path.endsWith("/events")
                ? { events: [] }
                : path.endsWith("/leadership_profiles")
                  ? { leadership_profiles: [] }
                  : { announcements: [] };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectCommunityGap(page: Page, selector: string) {
  const content = page.locator("#community").locator(selector);
  await expect(content).toBeVisible();
  const { gap, padding } = await content.evaluate((el) => ({
    gap:
      el.getBoundingClientRect().top -
      document.querySelector(".page-band")!.getBoundingClientRect().bottom,
    padding: parseFloat(getComputedStyle(el.closest("#community")!).paddingTop),
  }));
  expect(gap).toBeCloseTo(padding, 1);
}

test.describe("Home card grids", () => {
  test.skip(IS_LIVE_ENV, "Uses synthetic companies and community projects.");
  test.use({ reducedMotion: "reduce" });

  for (const width of [390, 700, 768, 899, 900, 1024, 1280, 1536]) {
    test(`company and community cards align at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installRoutes(page);
      await page.route("**/api/v1/public/community_initiatives", (route) =>
        route.fulfill({
          json: {
            community_initiatives: [1, 2, 3].map((id) => ({
              id,
              slug: `sample-${id}`,
              title: `Sample project ${id}`,
              body: "Synthetic example. ".repeat(id),
            })),
          },
        }),
      );
      await page.goto("/");
      await expect(page.locator(".give-item")).toHaveCount(3);
      await expect(page.locator(".co-link")).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      for (const [selector, desktop] of [
        [".co", 4],
        [".give-item", 3],
      ] as const) {
        const columns = width < 700 ? 1 : width < 900 ? 2 : desktop;
        const cards = await page.locator(selector).evaluateAll((items) =>
          items.map((el) => {
            const rect = el.getBoundingClientRect();
            const link = el.querySelector("a")?.getBoundingClientRect();
            return {
              top: rect.top,
              left: rect.left,
              right: rect.right,
              height: rect.height,
              overflow: el.scrollWidth - el.clientWidth,
              linkTop: link?.top,
              target: link?.height,
            };
          }),
        );
        for (const [i, card] of cards.entries()) {
          const first = cards[i - (i % columns)]!;
          expect(card.top).toBeCloseTo(first.top, 0);
          expect(card.height).toBeCloseTo(first.height, 0);
          expect(card.overflow).toBeLessThanOrEqual(1);
          if (i % columns) expect(card.left).toBeGreaterThanOrEqual(cards[i - 1]!.right);
          if (i >= columns) expect(card.top).toBeGreaterThan(cards[i - columns]!.top);
          if (selector === ".co") {
            expect(card.target).toBeGreaterThanOrEqual(44);
            expect(card.linkTop).toBeCloseTo(first.linkTop!, 0);
          }
        }
      }
      await noSidewaysScroll(page);
    });
  }
});

for (const width of [320, 390, 768, 1280, 1536]) {
  test.describe(`Homepage and History from data at ${width}px`, () => {
    test.skip(IS_LIVE_ENV, "Hermetic checks run against the local build only.");

    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await installRoutes(page);
    });

    test("Home keeps company links level and shows one contact section", async ({ page }) => {
      await page.goto("/");
      const links = page.locator(".co-link");
      await expect(links).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      if (width >= 900) {
        const tops = await links.evaluateAll((items) =>
          items.map((el) => el.getBoundingClientRect().top),
        );
        expect.soft(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
      }
      await expect(page.locator("#contact a[href='/contact']")).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Start here" })).toHaveCount(0);
      await noSidewaysScroll(page);
    });

    test("the brands door copy passes AA even over a white highlight", async ({ page }) => {
      await page.goto("/");
      const door = page.getByTestId("brands-door");
      await expect(door.locator("img")).toHaveCount(1);
      const samples = await door.evaluate((el) => {
        const ctx = document.createElement("canvas").getContext("2d")!;
        const paint = (color: string) => {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r = 0, g = 0, b = 0] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (channel) => {
            const c = channel / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const measure = (section: Element) =>
          Array.from(section.querySelectorAll("p, h2, a"), (line) => {
            paint("white");
            const background = paint(getComputedStyle(section, "::before").backgroundColor);
            const text = paint(getComputedStyle(line).color);
            return (text + 0.05) / (background + 0.05);
          });
        // Reproduce the prerendered paper → photo switch in one frame, even
        // when the API already answered before Playwright reached the page.
        const copy = el.cloneNode(true) as HTMLElement;
        copy.classList.add("door--plain");
        el.after(copy);
        void copy.offsetWidth;
        copy.classList.remove("door--plain");
        const firstFrame = measure(copy);
        copy.remove();
        return [measure(el), firstFrame];
      });
      for (const ratios of samples) {
        expect(ratios).toHaveLength(9);
        expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
      }
    });

    test("the team band keeps both rows of faces in view", async ({ page }) => {
      await page.setViewportSize({
        width,
        height: width === 1280 ? 800 : width === 768 ? 1024 : 844,
      });
      await page.route(comparisonPhotos.hero_then_media.url, (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="2200" height="1442"/>',
        }),
      );
      await page.goto("/");
      const team = page.locator(".team img");
      await team.scrollIntoViewIfNeeded();
      await expect(team).toHaveJSProperty("naturalWidth", 2200);
      await expect.soft(team).toHaveCSS("object-position", "50% 40%");
      const box = (await team.boundingBox())!;
      expect(box.height).toBeLessThanOrEqual(Math.min(540, page.viewportSize()!.height / 2));
      // Protect the full width and the band between 27% and 60% of the source height.
      const scaled = (box.width * 1442) / 2200;
      const trim = scaled - box.height;
      expect(trim).toBeGreaterThanOrEqual(-1);
      expect(trim * 0.4).toBeLessThan(scaled * 0.27);
      expect(trim * 0.4 + box.height).toBeGreaterThan(scaled * 0.6);
    });

    test("the truck is parked inside the road before scrolling on both pages", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      for (const path of ["/", "/about"]) {
        await page.goto(path);
        const truck = page.getByTestId("ambros-delivery-truck-svg");
        const inset = await truck.evaluate((svg) => {
          const box = svg.getBoundingClientRect();
          const road = svg.closest(".road-view")!.getBoundingClientRect();
          return Math.min(
            box.left - road.left,
            road.right - box.right,
            box.top - road.top,
            road.bottom - box.bottom,
          );
        });
        expect.soft(inset, path).toBeGreaterThanOrEqual(0);
      }
    });

    test("Home links its short road to the full interactive history", async ({ page }) => {
      await page.goto("/");
      const road = page.locator("#road");
      await expect(road.getByRole("tab")).toHaveCount(2);
      await expect(road).not.toContainText("1949");
      await expect(road.getByTestId("heritage-journey-map")).toHaveCount(0);
      await road.getByRole("button", { name: "Next milestone" }).click();
      await expect(road.getByRole("tabpanel")).toHaveText("Synthetic stop 2027");
      await noSidewaysScroll(page);
      if (process.env.E2E_SCREENSHOT_DIR && (width === 390 || width === 1280)) {
        await road.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/road-${width}.png` });
      }
      await road.getByRole("link", { name: "Explore the full timeline" }).click();
      await expect(page).toHaveURL(/\/about#road$/);
      await expect(road.getByRole("tab")).toHaveCount(3);
      await expect(road.getByRole("tab", { selected: true })).toHaveAccessibleName(/1949/);
      await expect(road.getByTestId("heritage-journey-map")).toBeVisible();
      await expect(road.getByText(/swipe the road/i)).toHaveCount(1);
      await expect(road.locator(".sec-head")).toContainText(
        "Tap a stop, use the arrows, or swipe the road.",
      );
      await noSidewaysScroll(page);
    });

    test("the homepage shows the Then and now heading staff saved, the live brand count and the HQ contact", async ({
      page,
    }) => {
      await page.goto("/");
      const heading = page.getByTestId("then-now-heading");
      await heading.scrollIntoViewIfNeeded();
      await expect(heading).toHaveText(SAVED_HEADING);
      await expect(page.locator("footer")).toContainText("A Guam family business, founded 1949");
      await expect(page.locator("#story").getByText(/500 cases sold out in two days/)).toHaveCount(
        0,
      );
      await expect(page.getByText("Same family. New address.")).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "42 brands in six divisions, plus tobacco." }),
      ).toBeVisible();
      await expect(page.getByTestId("home-phone-link")).toHaveAttribute("href", "tel:+16710000100");
      await expect(page.getByTestId("footer-headquarters")).toContainText("Tamuning, Guam 96913");
      await noSidewaysScroll(page);
      await page.getByRole("link", { name: "Read the full story" }).click();
      await expect(page).toHaveURL(/\/about#story$/);
      await expect(
        page.locator("#story").getByText(/500 cases sold out in two days/),
      ).toBeVisible();
      await noSidewaysScroll(page);
    });

    test("warehouse links open the chosen division by keyboard", async ({ page }) => {
      await page.goto("/");
      const door = page.getByTestId("brands-door");
      await expect(door.getByText("Synthetic brand")).toBeVisible();
      const links = door.getByRole("link");
      await expect(links).toHaveCount(6);
      for (const link of await links.all()) {
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await noSidewaysScroll(page);
      await door.getByRole("link", { name: "Household & Family" }).press("Enter");
      await expect(page).toHaveURL(/\/brands\?category=sweets-snacks$/);
    });

    test("community support uses dated examples", async ({ page }) => {
      await page.goto("/community");
      await expect(page.getByText(/In 2007, Ambros helped start/)).toContainText("In 2023");
      await expectCommunityGap(page, ".card");
      const actions = page.getByTestId("community-ctas");
      const link = actions.getByRole("link", { name: "Request sponsorship info" });
      expect((await actions.boundingBox())!.height).toBe((await link.boundingBox())!.height);
      await noSidewaysScroll(page);
    });

    if (width === 390 || width === 1280) {
      test("community stories keep just the section padding while loading, loaded or unavailable", async ({
        page,
      }) => {
        const endpoint = "**/api/v1/public/community_initiatives";
        let publish!: () => void;
        const ready = new Promise<void>((resolve) => {
          publish = resolve;
        });
        await page.route(
          endpoint,
          async (route) => {
            await ready;
            await route.fulfill({
              json: {
                community_initiatives: [
                  { id: 1, slug: "sample", title: "Sample project", body: "Synthetic example." },
                ],
              },
            });
          },
          { times: 1 },
        );
        await page.goto("/community");
        try {
          await expectCommunityGap(page, '[role="status"]');
        } finally {
          publish();
        }
        await expectCommunityGap(page, "ul.give");
        if (process.env.E2E_SCREENSHOT_DIR) {
          await page.screenshot({
            path: `${process.env.E2E_SCREENSHOT_DIR}/community-${width}.png`,
          });
        }
        await page.route(endpoint, (route) => route.fulfill({ status: 503 }));
        await page.reload();
        await expectCommunityGap(page, '[role="alert"]');
      });
    }

    test("Home and Community use plates for stories without a matching photo", async ({ page }) => {
      const water = {
        id: 1,
        slug: "emergency-typhoon-water-relief",
        title: "Emergency water",
        metric_highlight: "100,000+ Water Cans",
        body: "Water delivery.",
        sort_order: 10,
        media: null,
      };
      const veterans = {
        id: 2,
        slug: "veteran-island-community-support",
        title: "Veterans and island heritage",
        metric_highlight: null,
        body: "Fishing tournament.",
        sort_order: 20,
        media: null,
      };
      await page.route("**/api/v1/public/community_initiatives", (route) =>
        route.fulfill({ json: { community_initiatives: [water, veterans] } }),
      );
      for (const path of ["/", "/community"]) {
        await page.goto(path);
        for (const story of [water, veterans]) {
          const card = page.getByTestId(`community-card-${story.slug}`);
          await expect(card.getByTestId("impact-plate")).toBeVisible();
          await expect(card.locator("img, figcaption")).toHaveCount(0);
          await expect(card.getByText(story.title, { exact: true })).toHaveCount(1);
        }
        await expect(page.getByText("100,000+", { exact: true })).toHaveCount(1);
        await noSidewaysScroll(page);
      }
    });

    test("the main menu reaches the island directory and a short brand list", async ({ page }) => {
      const branch = {
        id: 1,
        slug: "guam-hq",
        name: "Synthetic Island Distribution Company — Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
        announcements: [],
        hours_json: {},
        service_markets: [],
      };
      await page.route("**/api/v1/public/branches", (route) =>
        route.fulfill({ json: { branches: [branch] } }),
      );
      await page.route("**/api/v1/public/branches/guam-hq", (route) =>
        route.fulfill({ json: { branch } }),
      );
      await page.route("**/api/v1/public/brands?*", (route) =>
        route.fulfill({
          json: {
            brands: Array.from({ length: 93 }, (_, i) => ({
              id: i + 1,
              slug: "sample-" + i,
              name: "Sample " + i,
              category_name: "Household",
              category_slug: "specialty-other",
              logo_media: i === 0 ? comparisonPhotos.hero_now_media : null,
            })),
          },
        }),
      );
      await page.goto("/about");
      const menu =
        width < 1024
          ? page.getByTestId("mobile-menu")
          : page.getByRole("navigation", { name: "Primary" });
      if (width < 1024) await page.getByRole("button", { name: "Open navigation menu" }).click();
      await menu.getByRole("link", { name: /Island companies/ }).click();
      const card = page.getByTestId("branch-card-guam-hq");
      await expect(card).toBeVisible();
      await expect(card.getByText("Call for hours")).toBeVisible();
      await noSidewaysScroll(page);
      await card.getByRole("link", { name: /Visit/ }).click();
      await expect(page.getByText("No special alerts posted.")).toBeVisible();
      await expect(page.getByTestId(/^branch-brand-open-/)).toHaveCount(8);
      await expect(page.getByText("Call for hours", { exact: true })).toHaveCount(2);
      await expect(page.getByRole("heading", { name: "Selected brands" })).toBeVisible();
      for (const section of await page.getByTestId(/^branch-(hours|location)-section$/).all()) {
        expect(
          await section.evaluate((el) => {
            const title = el.querySelector("h3")!;
            return (
              title.nextElementSibling!.getBoundingClientRect().top -
              title.getBoundingClientRect().bottom
            );
          }),
        ).toBeGreaterThanOrEqual(12);
      }
      const selection = page.getByTestId("branch-territory-brands-section");
      await expect(selection.locator('[data-plate="logo"] img')).toHaveCount(1);
      await expect(selection.locator('[data-plate="name"]')).toHaveCount(7);
      await expect(selection).not.toContainText("93");
      await expect(
        selection.getByRole("link", { name: "Ask what we carry for your island" }),
      ).toHaveAttribute("href", "/contact?door=general&branch=guam-hq#inquiry-form");
      await expect(selection.getByRole("link", { name: "See all brands" })).toHaveAttribute(
        "href",
        "/brands?territory=guam-hq",
      );
      await noSidewaysScroll(page);
    });

    test("the Guam callout clears the sea label and the photo frame fits its contents", async ({
      page,
    }) => {
      const portrait = {
        ...comparisonPhotos.hero_then_media,
        object_key: "archive/portrait.svg",
        url: "https://media.ambros-e2e.invalid/archive/portrait.svg",
      };
      await page.route(portrait.url, (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="160"/>',
        }),
      );
      const history_milestones = [
        MILESTONES[0],
        stop(2, "1950", "Asan", "asan"),
        { ...stop(3, "1962–1965", "Ypao Road, Tamuning", "tamuning"), media: portrait },
        stop(4, "1973", "Tamuning", "tamuning"),
        {
          ...stop(5, "1974", "Saipan", "saipan"),
          media: { ...portrait, object_key: "archive/marpac-logo.png" },
        },
        stop(6, "1977–1983", "Guam & Chuuk", "micronesia"),
        { ...stop(7, "1984", "Anigua", "anigua"), body: "The warehouse opened in 1984." },
      ];
      await page.route("**/api/v1/public/history_milestones", (route) =>
        route.fulfill({ json: { history_milestones } }),
      );
      await page.goto("/about");
      await expect(page.getByTestId("award-plaque")).toHaveCount(2);
      const map = page.getByTestId("guam-village-route-map");
      const photo = page.getByTestId("heritage-stop-photo");
      const next = page.getByRole("button", { name: "Next milestone" });
      await next.click();
      await next.click();
      await photo.scrollIntoViewIfNeeded();
      await expect(photo.locator("img")).toHaveJSProperty("naturalWidth", 80);
      await expect(photo.locator("img")).toHaveCSS("width", "80px");
      await expect(photo.locator(".print-mat")).toHaveCSS("width", "96px");
      for (const year of ["1962", "1973", "1974", "1977", "1984"]) {
        if (year !== "1962") await next.click();
        await expect(page.getByRole("tab", { selected: true })).toHaveAccessibleName(
          new RegExp(year),
        );
        if (year === "1974") {
          await expect(photo).toHaveCount(0);
          continue;
        }
        if (year === "1977") {
          const labels = page.getByTestId("oceania-labels");
          await expect(labels.locator(".oc-label")).toHaveText([
            "Guam",
            "Palau",
            "Yap",
            "Chuuk",
            "Pohnpei",
            "Majuro",
          ]);
          await expect(page.getByTestId("oceania-map-svg")).toHaveAccessibleName(
            /Palau, Yap, Chuuk, Pohnpei and Majuro/,
          );
          if (process.env.E2E_SCREENSHOT_DIR && (width === 390 || width === 1280)) {
            await page
              .getByTestId("heritage-journey-map")
              .screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/export-${width}.png` });
          }
          // The regional view opens first. Switch to the Guam side of this stop.
          await page.getByRole("button", { name: "Tamuning, Guam" }).click();
        }
        await expect(page.getByTestId("heritage-journey-map")).toHaveAttribute(
          "data-journey-layer",
          "guam",
        );
        const pill = map.locator("g > rect[rx]");
        await expect(map.locator("text").last()).toHaveText(
          year === "1984" ? "ANIGUA · OPENED 1984" : "YPAO RD · BY 1965",
        );
        const gap = await pill.evaluate((el) => {
          const sea = el.closest("svg")!.querySelector("text")!.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return Math.max(sea.top - box.bottom, box.top - sea.bottom);
        });
        expect(gap).toBeGreaterThan(2);
        if (process.env.E2E_SCREENSHOT_DIR && (width === 390 || width === 1280)) {
          await page
            .getByTestId("heritage-journey-map")
            .screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/map-${year}-${width}.png` });
        }
      }
      await noSidewaysScroll(page);
    });

    test("a stop marked on the map lights up its island on the History road", async ({ page }) => {
      await page.goto("/about");
      const map = page.getByTestId("heritage-journey-map");
      const pills = page.getByTestId("oceania-pills");
      const newStop = page.getByRole("tab", { name: /2027/ });
      const photo = page.getByTestId("heritage-stop-photo");
      // WebKit defers the lazy photo until the stop approaches the viewport.
      await photo.scrollIntoViewIfNeeded();
      await expect(photo.locator("img")).toHaveJSProperty("naturalWidth", 640);
      await expect(photo.locator("img")).toBeVisible();
      await expect(page.getByRole("button", { name: "Previous milestone" })).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Next milestone" })).toHaveCount(1);
      await pills.scrollIntoViewIfNeeded();
      expect(await pills.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      await expect(map).toHaveAttribute("data-journey-kind", "guam");
      // Only the islands a stop is marked on can be jumped to: Saipan and the new Palau stop.
      await expect(pills.getByRole("button", { name: /Am\. Samoa/ })).toBeDisabled();

      // The Palau quick-jump goes to the new stop, and the map shows Palau.
      await pills.getByRole("button", { name: /Palau/ }).click();
      await expect(newStop).toHaveAttribute("aria-selected", "true");
      await expect(map).toHaveAttribute("data-journey-kind", "palau");
      await expect(pills.getByRole("button", { name: /Palau/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Driving there with the arrows lands on the same picture.
      await page.getByRole("button", { name: "Previous milestone" }).click();
      await expect(map).toHaveAttribute("data-journey-kind", "saipan");
      await page.getByRole("button", { name: "Next milestone" }).click();
      await expect(newStop).toHaveAttribute("aria-selected", "true");
      await expect(map).toHaveAttribute("data-journey-kind", "palau");
      await noSidewaysScroll(page);
    });
  });
}

test("the drawer keeps Community at 900px and closes when desktop navigation takes over", async ({
  page,
}) => {
  test.skip(IS_LIVE_ENV, "Uses synthetic API responses.");
  await page.setViewportSize({ width: 900, height: 844 });
  await installRoutes(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  const drawer = page.getByTestId("mobile-menu");
  await expect(drawer.getByRole("link", { name: "Community" })).toBeVisible();
  await page.setViewportSize({ width: 1023, height: 844 });
  await expect(drawer).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(drawer).toHaveCount(0);
  await expect(page.locator("main")).not.toHaveAttribute("inert", "");
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
});

for (const width of [1024, 1179, 1180, 1200, 1280, 1536]) {
  test(`primary menu fits on one line with system and wide fallback fonts at ${width}px`, async ({
    page,
  }) => {
    test.skip(IS_LIVE_ENV, "Uses synthetic API responses.");
    await page.setViewportSize({ width, height: 844 });
    await installRoutes(page);
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Primary" });
    await expect(nav).toBeVisible();
    const community = nav.getByRole("link", { name: "Community" });
    await expect(community).toBeVisible({ visible: width >= 1180 });
    const links = nav.getByRole("link");
    await expect(links).toHaveCount(width >= 1180 ? 7 : 6);
    for (const font of ["", 'Verdana, "DejaVu Sans", sans-serif']) {
      await nav.evaluate((el, font) => {
        el.style.fontFamily = font;
      }, font);
      await page.evaluate(() => document.fonts.ready);
      const boxes = await links.evaluateAll((items) =>
        items.map((item) => {
          const range = document.createRange();
          range.selectNodeContents(item);
          const { height, left, right } = item.getBoundingClientRect();
          return {
            height,
            left,
            right,
            textHeight: range.getBoundingClientRect().height,
            fontSize: getComputedStyle(item).fontSize,
          };
        }),
      );
      const brand = await page.locator(".hdr .brand").boundingBox();
      expect(boxes[0]!.left - brand!.x - brand!.width).toBeGreaterThanOrEqual(40);
      for (const [i, box] of boxes.entries()) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.textHeight).toBeLessThan(32);
        expect(box.fontSize).toBe("16px");
        expect(box.right).toBeLessThan(width);
        if (i > 0)
          expect(box.left - boxes[i - 1]!.right).toBeGreaterThanOrEqual(
            Math.min(width * 0.02, 30) - 1,
          );
      }
      await noSidewaysScroll(page);
    }
    if (width >= 1180) {
      await community.click();
      await expect(page).toHaveURL(/\/community$/);
    } else {
      await expect(
        page.getByRole("contentinfo").getByRole("link", { name: "Community" }),
      ).toBeVisible();
    }
  });
}
