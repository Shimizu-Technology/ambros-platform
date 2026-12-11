import { expect, test, type Page } from "@playwright/test";

// Slice D1 in a real browser, at 390px (a phone) and 1280px (a desktop): the Rewards shop's
// Drawings tab. Staff see entries in plain words, draw winners only after a confirm step, draw
// someone else with a reason, and call a drawing off. Every target is 44px or more and nothing
// scrolls sideways. Synthetic harness data only.

const HARNESS = "/e2e-harness.html";

async function openDrawings(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_shop`);
  await page.getByTestId("rewards-shop-view").waitFor();
  await page.getByRole("button", { name: "Drawings", exact: true }).click();
  await page.getByTestId("drawings-panel").waitFor();
}

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      for (const node of root.querySelectorAll<HTMLElement>("button, select, a[href]")) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 43.5 || box.width < 43.5) {
          out.push(
            `${node.tagName.toLowerCase()} "${node.textContent?.trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`,
          );
        }
      }
    }
    return out;
  }, scope);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const width of [390, 1280]) {
  test.describe(`Prize drawings at ${width}px`, () => {
    test("draws winners after a confirm, then redraws one with a reason", async ({ page }) => {
      await openDrawings(page, width);
      const rows = page.getByTestId("drawing-row");
      const cooler = rows.filter({ hasText: "Synthetic Island Cooler" });
      await expect(cooler).toContainText("148 entries from 37 members");
      await expect(cooler).toContainText("1 member is paused or closed and can't win.");
      await expect(rows.filter({ hasText: "Synthetic Cooler Bag" })).toContainText(
        "You can draw winners from",
      );
      expect(await undersized(page, "[data-testid=drawings-panel]")).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      await cooler.getByRole("button", { name: "Draw winners" }).click();
      const dialog = page.getByTestId("draw-dialog");
      await expect(dialog).toContainText("This can't be undone");
      await dialog.getByLabel("How many winners?").selectOption("6");
      await dialog.getByRole("button", { name: "Draw 6 winners" }).click();
      await expect(page.getByTestId("drawings-notice")).toContainText(
        "Drew 6 winners for Synthetic Island Cooler.",
      );
      await expect(cooler.getByTestId("winner-row")).toHaveCount(6);
      // Six different members: nobody wins the same drawing twice.
      const codes = await cooler.getByTestId("winner-row").locator(".font-mono").allTextContents();
      expect(new Set(codes).size).toBe(6);
      await expect(cooler.getByTestId("winner-row").first()).toContainText(
        "Hasn't booked a pickup yet.",
      );

      await cooler.getByRole("button", { name: "Draw someone else" }).first().click();
      const redraw = page.getByTestId("redraw-dialog");
      await expect(redraw.getByRole("radio", { name: /didn't claim/ })).toBeDisabled();
      await redraw.getByRole("radio", { name: /can't win/ }).check();
      await redraw.getByLabel("Why can't they win?").fill("Lives off island");
      await redraw.getByRole("button", { name: "Draw someone else" }).click();
      await expect(page.getByTestId("drawings-notice")).toContainText(
        "Drew a new winner for prize 1",
      );
      await expect(cooler).toContainText("this member couldn't win");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("shows a booked prize pickup and calls a drawing off only after confirming", async ({
      page,
    }) => {
      await openDrawings(page, width);
      const canopy = page.getByTestId("drawing-row").filter({ hasText: "Synthetic Beach Canopy" });
      await expect(canopy).toContainText("Pickup booked: CG-WIN234 at Synthetic Store A");
      await expect(canopy).toContainText("“You won” email sent.");

      await canopy.getByRole("button", { name: "Call off and refund" }).click();
      const confirm = page.getByRole("alertdialog");
      await expect(confirm).toContainText(
        "Every entry is cancelled and its points go back to the member",
      );
      await confirm.getByRole("button", { name: "Keep the drawing" }).click();
      await expect(canopy).not.toContainText("Called off");

      await canopy.getByRole("button", { name: "Call off and refund" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Call off and refund" })
        .click();
      await expect(page.getByTestId("drawings-notice")).toContainText(
        "Synthetic Beach Canopy is called off. 62 entries refunded",
      );
      await expect(canopy.getByRole("button", { name: "Call off and refund" })).toHaveCount(0);
    });
  });
}
