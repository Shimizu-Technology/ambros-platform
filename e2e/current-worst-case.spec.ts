import { expect, test, type Page } from "@playwright/test";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
import { feedRow, stubEventsFeed } from "./fixtures/current-events";

const title = "WesternPacificIslandChampionshipCommemorativeLimitedEditionPerformanceCollection";
const balance = 1_234_567_890;

test.beforeEach(async ({ page }) => {
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/media\.current-e2e\.invalid/, (route) =>
    route.fulfill({ path: "apps/current/public/favicon.svg", contentType: "image/svg+xml" }),
  );
  const items = catalogItems()
    .filter((item) => item.kind === "merch")
    .map((item) => ({ ...item, title, points_cost: 1_200, on_ladder: true }));
  await stubCatalog(page, () => catalogBody(items));
  await stubEventsFeed(page, [feedRow(301, Date.now() + 3_600_000, { title, age_gate_21: true })]);
  await page.addInitScript(() => localStorage.setItem("cg_rewards_member_v1", "1"));
  await page.route("**/api/v1/rewards/token/refresh", (route) =>
    route.fulfill({
      json: {
        session: {
          token_type: "Bearer",
          access_token: "synthetic-access-1",
          access_token_expires_at: "2099-01-01T00:00:00Z",
          expires_in: 900,
          refresh_token_expires_at: "2099-01-01T00:00:00Z",
        },
      },
    }),
  );
  await page.route("**/api/v1/rewards/me", (route) =>
    route.fulfill({
      json: {
        consumer: {
          public_reference: "CGR-SYNTHETIC1",
          status: "active",
          phone_masked: "•••-•••-0000",
          age_verified: true,
          sms_marketing_opt_in: false,
        },
        age_verified: true,
        points_balance: balance,
      },
    }),
  );
  await page.route("**/api/v1/rewards/redemptions", (route) =>
    route.fulfill({ json: { redemptions: [], points_balance: balance } }),
  );
});

// The page clips overflow, so also check the actual rows and the text inside each card.
async function checkWidth(page: Page, selector: string) {
  await page.evaluate(() => document.fonts.ready);
  const rows = page.locator(selector);
  await expect(rows.first()).toBeVisible();
  const failures = await rows.evaluateAll((elements) =>
    elements.flatMap((el) => {
      const { left, right } = el.getBoundingClientRect();
      const problems: string[] = [];
      if (left < 0 || right > innerWidth || el.scrollWidth > el.clientWidth)
        problems.push("outside row or viewport");
      const name = el.querySelector(".ev-m b, .rc-name, .tile-n, .p-title");
      if (name) {
        const text = document.createRange();
        text.selectNodeContents(name);
        const bounds = text.getBoundingClientRect();
        if (
          bounds.left < left ||
          bounds.right > right ||
          name.scrollWidth > name.clientWidth ||
          (getComputedStyle(name).overflowY !== "visible" && name.scrollHeight > name.clientHeight)
        )
          problems.push("title clipped or outside row");
        const points = el.querySelector(".rc-n, .tile-p, .p-pts")?.getBoundingClientRect();
        if (points && (el.matches(".rc") ? points.bottom > bounds.top : bounds.bottom > points.top))
          problems.push("title overlaps points");
      }
      return problems.map(
        (problem) => (el.getAttribute("data-testid") ?? el.className) + ": " + problem,
      );
    }),
  );
  expect.soft(failures, selector).toEqual([]);
  expect
    .soft(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url())
    .toBe(true);
}

test("Shop back link accepts a mouse click at its center", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/rewards/shop/all");
  const back = page.locator(".shop .back");
  await expect(back).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const center = await back.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await page.mouse.click(center.x, center.y);
  await expect(page).toHaveURL(/\/rewards$/);
});

for (const width of [390, 1280, 1440]) {
  test(`long titles and a large member balance fit at ${width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/events");
    await expect(page.locator(".ev-m b").first()).toHaveText(title);
    await checkWidth(page, ".ev");
    await page.locator(".ev").first().click();
    await expect(page.locator(".p-in .p-title")).toHaveText(title);
    await checkWidth(page, ".p-in");
    await page.goto("/rewards");
    await expect(page.getByTestId("rewards-points")).toBeVisible();
    await expect(page.getByTestId("rewards-to-next")).toHaveText("Top of the ladder");
    await expect(page.locator(".rc-name").first()).toHaveText(title);
    await expect(page.locator(".rc-n b").first()).toHaveText("1,200");
    await checkWidth(page, ".rc, .slim");
    await expect(page.locator(".slim-n")).toHaveText("1,234,567,890");
    await expect(page.locator(".ptschip b")).toHaveText("1,234,567,890");
    const rows = await page
      .locator(".lad-a li")
      .evaluateAll((items) => new Set(items.map((item) => (item as HTMLElement).offsetTop)).size);
    expect.soft(rows).toBeGreaterThan(1);
    await page.goto("/rewards/shop/all");
    await expect(page.locator(".tile-n").first()).toHaveText(title);
    await expect(page.locator(".tile-p b").first()).toHaveText("1,200");
    await checkWidth(page, ".tile");
    await page.locator(".tile").first().click();
    await expect(page.locator(".p-in .p-title")).toHaveText(title);
    await expect(page.locator(".p-pts b")).toHaveText("1,200");
    await checkWidth(page, ".p-in");
  });

  // Start with an empty catalog so WebKit can't reuse the previous page's preloaded feed.
  test(`an empty ladder and a large member balance fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await stubCatalog(page, () => catalogBody([]));
    await page.goto("/rewards");
    await expect(page.getByTestId("rewards-to-next")).toHaveText("Rewards coming soon");
    await expect(page.locator(".slim-n")).toHaveText("1,234,567,890");
    await checkWidth(page, ".slim");
  });
}
