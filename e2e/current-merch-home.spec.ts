import { expect, test } from "@playwright/test";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
import { feedRow, guamTime, stubEventsFeed } from "./fixtures/current-events";
import { dropPhoto, stubPromotionsFeed } from "./fixtures/current-promotions";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/media\.current-e2e\.invalid/, (route) =>
    route.fulfill({ path: "apps/current/public/favicon.svg", contentType: "image/svg+xml" }),
  );
  await stubEventsFeed(page, []);
  await stubPromotionsFeed(page, []);
});

test.describe("between drops on a 3x phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });

  test("requests the medium reward photo and keeps the header dark through the first scroll", async ({
    page,
  }) => {
    const photo = dropPhoto("https://media.current-e2e.invalid");
    const items = catalogItems().map((item) =>
      item.id === "fokai-towel"
        ? { ...item, image: { ...item.image, ...photo, path: null, framed: true } }
        : item,
    );
    await stubCatalog(page, () => catalogBody(items));
    const files: string[] = [];
    await page.route("**/drop-photo/*.webp", (route) => {
      const file = new URL(route.request().url()).pathname;
      files.push(file);
      return route.fulfill({ path: `e2e/fixtures${file}` });
    });
    await page.goto("/?drop=over");
    const hero = page.getByTestId("drop-hero").locator("img");
    await expect
      .poll(() => hero.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect(files).toEqual(["/drop-photo/medium.webp"]);
    const header = page.getByTestId("site-header");
    for (const y of [1, 24, 25]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
      await expect(header).toHaveCSS(
        "background-color",
        y === 25 ? "rgb(255, 255, 255)" : "rgb(22, 22, 22)",
      );
    }
  });
});

test("six rewards fit in a single ascending row at narrow desktop widths", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/rewards");
  const cards = page.getByTestId("ladder").getByRole("button");
  await expect(cards).toHaveCount(6);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1024, 1100, 1160]) {
    await page.setViewportSize({ width, height: 900 });
    const steps = await cards.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { left, top, right } = node.getBoundingClientRect();
        return { left, top, right, overflow: node.scrollWidth - node.clientWidth };
      }),
    );
    for (const [index, step] of steps.entries()) {
      expect(step.overflow).toBe(0);
      expect(step.right).toBeLessThanOrEqual(width);
      if (index > 0) {
        expect(step.left).toBeGreaterThan(steps[index - 1]!.right);
        expect(step.top).toBeLessThan(steps[index - 1]!.top);
      }
    }
  }
});

for (const width of [320, 390, 1280, 1536]) {
  test(`between drops, the featured reward opens from photo and price at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(guamTime(2026, 12, 11, 12));
    await stubEventsFeed(page, [
      feedRow(1, guamTime(2026, 12, 11, 20)),
      feedRow(2, guamTime(2026, 12, 14, 0)),
      feedRow(3, guamTime(2026, 12, 15, 9)),
      feedRow(4, guamTime(2026, 12, 16, 9)),
    ]);
    const catalog = catalogBody(catalogItems().filter((item) => item.kind === "merch"));
    catalog.items[0]!.image.framed = true;
    await stubCatalog(page, () => catalog);
    await page.route("**/merch/fokai-towel.webp", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="teal"/></svg>',
      }),
    );
    await page.goto("/?drop=over");
    const hero = page.getByTestId("drop-hero");
    const photo = hero.locator(".merch-feature img");
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(200);
    await page.evaluate(() => document.fonts.ready);
    expect((await photo.boundingBox())!.width).toBeLessThanOrEqual(200);
    const ladder = page.getByTestId("ladder").getByRole("button");
    await expect(ladder).toHaveCount(4);
    const first = (await ladder.first().boundingBox())!;
    const last = (await ladder.last().boundingBox())!;
    expect(last.x).toBeGreaterThan(first.x);
    if (width >= 1024) expect(last.y).toBeLessThan(first.y);
    else expect(last.y).toBeGreaterThan(first.y);
    for (const target of [photo, hero.locator(".merch-feature .price-points")]) {
      await target.click();
      const detail = page.getByTestId("item-detail");
      await expect(detail).toContainText(catalog.items[0]!.title);
      await detail.locator(".pickup-locations summary").click();
      await expect(detail.locator("dt").first()).toContainText(catalog.stores[0]!.name);
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(/\/\?drop=over$/);
      await expect(hero.locator(".merch-feature")).toBeFocused();
    }
    const upcoming = page.getByRole("region", { name: "Coming up" });
    await expect(upcoming.getByRole("button")).toHaveCount(2);
    await expect(upcoming.getByTestId("event-row-2")).toBeVisible();
    await expect(page.getByTestId("event-row-4")).toHaveCount(0);
    await expect(page.locator(".ev-when span").first()).toHaveText("Tonight");
    for (const label of await page.locator(".tab:visible, .ev-when span").all()) {
      await expect(label).toHaveCSS("font-size", "13px");
      expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await hero.getByRole("link", { name: "Browse Rewards" }).click();
    const categories = page.getByTestId("shop-categories");
    await expect(categories.locator("img")).toHaveCount(6);
    const shirts = categories.getByRole("link", { name: /^Shirts/ });
    await expect(shirts.locator("img")).toHaveAttribute("src", /bl-summer-tee.webp$/);
    const columns = await categories.evaluate(
      (el) => new Set([...el.children].map((tile) => tile.getBoundingClientRect().left)).size,
    );
    expect(columns).toBe(width >= 1024 ? 3 : 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await shirts.click();
    const tee = page.getByTestId("tile-bl-summer-tee");
    await expect(tee.locator("img")).toHaveCSS("object-fit", "contain");
    await expect(tee.locator("img")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await tee.click();
    await expect(page.locator(".p-mat img")).toHaveCSS("border-top-width", "1px");
  });
}
