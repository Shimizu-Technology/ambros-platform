import { expect, test, type Page } from "@playwright/test";

// Slice R1a: "How members will see it" on the Rewards item editor, on a 390px phone and a 1280px
// desktop. The preview is Current Guam's own tile and item sheet (@ambros/current-cards), drawn
// from the unsaved form and restyled with Current's fonts and tokens, and it never makes the page
// wider than the screen. The harness API is synthetic (apps/admin/src/e2e-harness).

const HARNESS = "/e2e-harness.html";

async function openEditor(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_shop`);
  const items = page.getByTestId("reward-items-panel");
  await items.getByRole("button", { name: /^Edit/ }).first().click();
  const preview = page.getByTestId("reward-item-preview");
  await expect(preview).toBeVisible();
  return preview;
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test("the preview follows the form as staff type, in Current Guam's look", async ({ page }) => {
      const preview = await openEditor(page, width);
      const tile = preview.getByTestId("reward-item-preview-tile");
      const sheet = preview.getByTestId("reward-item-preview-sheet");
      await expect(tile).toContainText("Synthetic embroidered island cap");
      await expect(tile).toContainText("120 pts");
      await expect(tile).toContainText("New");

      await page.getByLabel("Name", { exact: true }).fill("Synthetic sunset trucker cap");
      await page.getByLabel(/^Points/).fill("95");
      await page.getByLabel(/^In stock/).fill("4");
      await expect(tile).toContainText("Synthetic sunset trucker cap");
      await expect(tile).toContainText("95 pts");
      await expect(sheet.locator("h2")).toHaveText("Synthetic sunset trucker cap");
      await expect(sheet.getByTestId("item-low-stock")).toHaveText("Only 4 left");

      // Current Guam's styles and fonts reach the preview, and only the preview.
      const looks = await page.evaluate(() => {
        const points = document.querySelector('[data-testid="reward-item-preview-tile"] .tile-p b');
        const photo = document.querySelector('[data-testid="reward-item-preview-tile"] .tile-ph');
        const title = document.querySelector('[data-testid="reward-item-preview-sheet"] .p-title');
        return {
          pointsFont: points ? getComputedStyle(points).fontFamily : "",
          photoRadius: photo ? getComputedStyle(photo).borderTopLeftRadius : "",
          titleTransform: title ? getComputedStyle(title).textTransform : "",
          adminBodyFont: getComputedStyle(document.body).fontFamily,
        };
      });
      expect(looks.pointsFont).toContain("Oswald");
      expect(looks.photoRadius).toBe("10px");
      expect(looks.titleTransform).toBe("uppercase");
      expect(looks.adminBodyFont).not.toContain("Oswald");
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.fonts.check('600 17px "Oswald"'))).toBe(true);

      // Phone-width frame, and nothing pushes the page sideways.
      const frame = await preview.getByTestId("reward-item-preview-frame").boundingBox();
      expect(frame!.width).toBeLessThanOrEqual(360);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test("the tile and sheet show the shirt cutout on sand", async ({ page }) => {
      const preview = await openEditor(page, width);
      const editor = page.getByTestId("reward-item-editor");
      await editor.getByTestId("reward-item-framed").check();
      const tile = preview.locator(".tile-ph.fr img");
      await expect(tile).toHaveCSS("object-fit", "cover");
      await editor.getByLabel("Category", { exact: true }).selectOption({ label: "Shirts" });
      for (const photo of [tile, preview.locator(".p-mat.fr img")]) {
        await expect(photo).toHaveCSS("object-fit", "scale-down");
        await expect(photo).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await expect(photo).toHaveCSS("border-top-width", "0px");
        await expect(photo).toHaveCSS("filter", /drop-shadow/);
      }
    });

    test("a prize drawing shows per entry with its demo notice", async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=rewards_shop`);
      await page.getByRole("button", { name: "Add prize drawing" }).click();
      const preview = page.getByTestId("reward-item-preview");
      await page.getByLabel("Points per entry").fill("120");
      await page.getByLabel("Draw date").fill("2026-12-19");
      await expect(preview.getByTestId("reward-item-preview-tile")).toContainText(
        "120 pts an entry",
      );
      const sheet = preview.getByTestId("reward-item-preview-sheet");
      await expect(sheet).toContainText("Prize drawing · drawn Sat, Dec 19");
      await expect(sheet).toContainText("Synthetic demo notice");
      await expect(sheet.locator(".p-text")).not.toContainText(/raffle/i);
    });
  });
}
