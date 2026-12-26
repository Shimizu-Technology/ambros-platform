import { expect, test } from "@playwright/test";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
import { stubEventsFeed } from "./fixtures/current-events";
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
    await expect(page.getByTestId("drop-hero")).toContainText(
      "Bud Family and Michelob Ultra 12-packs",
    );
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
  await expect(page.getByText("Save points, then trade them for gear.")).toBeVisible();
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
