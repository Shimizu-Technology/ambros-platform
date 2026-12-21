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
    .map((item) => ({ ...item, title, on_ladder: true }));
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

async function checkWidth(page: Page, selector: string) {
  const label = page.locator(selector).first();
  await expect(label).toHaveText(title);
  await page.evaluate(() => document.fonts.ready);
  expect(
    await label.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
    selector,
  ).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    page.url(),
  ).toBe(true);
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
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/events");
    await checkWidth(page, ".ev-m b");
    await page.goto("/rewards");
    await expect(page.getByTestId("rewards-points")).toBeVisible();
    await checkWidth(page, ".rc-name");
    await expect(page.locator(".slim-n")).toHaveText("1,234,567,890");
    await expect(page.locator(".ptschip b")).toHaveText("1,234,567,890");
    expect(
      await page.getByTestId("rewards-points").evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    const rows = await page
      .locator(".lad-a li")
      .evaluateAll((items) => new Set(items.map((item) => (item as HTMLElement).offsetTop)).size);
    expect(rows).toBeGreaterThan(1);
    await page.goto("/rewards/shop/all");
    await checkWidth(page, ".tile-n");
    await stubCatalog(page, () => catalogBody([]));
    await page.goto("/rewards");
    await expect(page.getByTestId("rewards-to-next")).toHaveText("Rewards coming soon");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
