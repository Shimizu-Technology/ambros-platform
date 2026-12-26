import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";
import { API_ORIGIN, relativeFeed, stubEventsFeed } from "./fixtures/current-events";
import { promotionRow, stubPromotionsFeed } from "./fixtures/current-promotions";

const external = "https://rewards.example.invalid/start?from=events";
const media = "https://media.current-e2e.invalid";

test("unknown documents return 404 with working SPA navigation", async ({ page }) => {
  await page.route(/current-e2e\.invalid/, (route) => route.abort());
  await stubEventsFeed(page, relativeFeed());
  for (const path of ["/missing-page", "/events/not/a/route", "/rewards/unknown"]) {
    expect((await page.goto(path))?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Not here" })).toBeVisible();
  }
  await page.locator(".dnav").getByText("Events").click();
  await expect(page.getByTestId("events-chips")).toBeVisible();
  expect((await page.goto("/events/synthetic-201"))?.status()).toBe(200);
  await expect(page.getByTestId("event-sheet")).toContainText("Synthetic Friday night out");
  await expect(page).toHaveURL(/\/events\/synthetic-201$/);
  await page.reload();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/\/events\/synthetic-201$/);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/events$/);
  await expect(page.getByTestId("screen")).not.toHaveClass(/screen-in/);
});

test("native member and item deep links open under the Rewards tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
  for (const [path, view] of [
    ["/join", "join-form"],
    ["/member", "rewards-pitch"],
    ["/member/preferences", "prefs-signed-out"],
    ["/items/bl-trucker", "item-detail"],
    ["/rewards/items/fokai-towel", "item-detail"],
  ] as const) {
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.getByTestId(view)).toBeVisible();
    await expect(page.getByTestId("tab-rewards")).toHaveAttribute("aria-current", "page");
    await expect(page.locator("body")).toHaveAttribute("data-view", "rewards");
  }
});

for (const mode of ["off", "external"]) {
  test.describe(`standalone ${mode}`, () => {
    let dir: string;

    // Build each mode once without replacing the native dist used by the rest of the suite.
    test.beforeAll(() => {
      const info = test.info();
      info.setTimeout(90_000);
      dir = info.outputPath("site");
      execFileSync(
        "pnpm",
        ["--filter", "@ambros/current", "exec", "vite", "build", "--outDir", dir, "--emptyOutDir"],
        {
          env: {
            ...process.env,
            SITE_INDEXABLE: "false",
            PLATFORM_MODE: "preview",
            VITE_DEMO_CONTENT: "false",
            VITE_API_BASE_URL: API_ORIGIN,
            VITE_MEDIA_BASE_URL: media,
            VITE_CURRENT_REWARDS_MODE: mode,
            VITE_CURRENT_REWARDS_EXTERNAL_URL: external,
          },
        },
      );
      expect(readFileSync(join(dir, "_redirects"), "utf8")).toContain(
        "/events/:slug /index.html 200",
      );
    });

    test.beforeEach(async ({ page, baseURL }) => {
      // Use the suite's server for routing and headers, substituting the mode's compiled assets.
      await page.route(`${baseURL}/**`, async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (request.isNavigationRequest()) {
          const response = await route.fetch();
          await route.fulfill({ response, path: join(dir, "index.html") });
        } else if (path.startsWith("/assets/")) {
          await route.fulfill({ path: join(dir, path) });
        } else await route.continue();
      });
      await page.addInitScript(() => localStorage.setItem("cg_rewards_member_v1", "1"));
      await page.route(`${media}/**`, (route) => route.abort());
      await page.route(`${API_ORIGIN}/**`, (route) => route.abort());
      await page.route("**/api/v1/public/promotions", (route) =>
        route.fulfill({ json: { promotions: [] } }),
      );
      await stubEventsFeed(page, relativeFeed());
      await page.route("https://rewards.example.invalid/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "External Rewards" }),
      );
    });

    if (mode === "off") {
      test("a live promotion keeps free entry without Rewards copy", async ({ page }) => {
        await stubPromotionsFeed(page, [promotionRow(701)]);
        await page.goto("/promos/synthetic-promo-701");
        const sheet = page.getByTestId("promo-sheet");
        await expect(sheet).toContainText("No purchase necessary.");
        await expect(sheet).not.toContainText("Rewards are for");
      });
    }

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      test(`public menus, Drop and filters at ${viewport.width}px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const memberRequests: string[] = [];
        page.on("request", (request) => {
          if (/\/api\/v1\/(rewards\/|public\/rewards_catalog)/.test(request.url()))
            memberRequests.push(request.url());
        });
        await page.goto("/?as=member");
        await expect(page.getByTestId("drop-hero")).toBeVisible();
        await expect(page.getByTestId("points-strip")).toHaveCount(0);
        await expect(page.getByTestId("site-footer")).not.toContainText(
          /Sign out|Preferences|Member view/,
        );
        const nav = page.getByRole("navigation", {
          name: viewport.width === 390 ? "Tabs" : "Main",
        });
        if (mode === "off") {
          await expect(nav.getByRole("link")).toHaveCount(2);
          await expect(page.getByText(/join|scan|rewards|sign in|member|points/i)).toHaveCount(0);
          // The support contact stays, worded without loyalty terms.
          await expect(page.getByTestId("footer-member-support")).toHaveText(
            "Contact Current Guam: info@ambrosguam.com",
          );
        } else {
          const strip = page.locator(".b-low .pr").filter({ hasText: "Join Rewards" });
          await expect(strip).toBeVisible();
          expect(
            await strip.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop)),
          ).toBeGreaterThan(0);
          for (const label of ["Join", "Sign in", "Join Rewards", "Scan", "Rewards"]) {
            await expect(page.getByRole("link", { name: label, exact: true })).toHaveAttribute(
              "href",
              external,
            );
          }
        }
        await nav.getByText("Events").click();
        const chips = page.getByTestId("events-chips");
        await expect(chips).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        if (viewport.width >= 1024) {
          for (const width of [1024, 1440, viewport.width]) {
            await page.setViewportSize({ ...viewport, width });
            await expect(chips).toHaveCSS("flex-direction", "column");
            await expect(chips).toHaveCSS("flex-wrap", "nowrap");
            await expect(chips).toHaveCSS("mask-image", "none");
            expect(
              await chips.evaluate((el) =>
                [el, ...el.children].every((item) => item.scrollWidth <= item.clientWidth),
              ),
            ).toBe(true);
          }
        }
        await chips.getByRole("button", { name: "HafaGolf" }).click();
        await expect(page.getByTestId("event-row-202")).toBeVisible();
        expect(memberRequests).toEqual([]);
        if (mode === "external") {
          await nav.getByText("Scan").click();
          await expect(page).toHaveURL(external);
        }
      });
    }

    test("direct links bypass native screens and preserve printed codes", async ({ page }) => {
      for (const path of [
        "/join",
        "/scan",
        "/scan?code=++",
        "/scan?code=A%2BB&other=ignore",
        "/scan#code=A%2BB",
        "/s/A%2BB",
        "/rewards",
        "/rewards/shop/hats",
        "/rewards/preferences",
        "/items/cap",
        "/rewards/items/cap",
        "/member",
        "/member/preferences",
      ]) {
        const url = external + (path.includes("A%2BB") ? "&code=A%2BB" : "");
        // Start a new document even for #code= after the previous visit stripped its code.
        await page.goto("about:blank");
        expect((await page.goto(path, { waitUntil: "commit" }))?.status()).toBe(200);
        if (mode === "external") await expect(page).toHaveURL(url);
        else {
          await expect(
            page.getByText("Current Guam Rewards is still on the main Current Guam site."),
          ).toBeVisible();
          await expect(page.getByRole("link", { name: "Go to Rewards" })).toHaveAttribute(
            "href",
            url,
          );
        }
      }
    });
  });
}
