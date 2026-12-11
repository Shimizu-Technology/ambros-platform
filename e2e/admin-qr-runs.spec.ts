import { expect, test, type Page } from "@playwright/test";

// Slice Q6 in a real browser, at 390px (a phone) and 1280px (a desktop): staff see each QR batch's
// claim pace and note, download its card file once (after a confirm), and can add a note or give
// the batch more time. Every target is 44px or more and nothing scrolls sideways. Synthetic
// harness data only.

const HARNESS = "/e2e-harness.html?section=rewards_qr";

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, a[href], input:not([type="hidden"]):not([type="checkbox"]), textarea',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 44 - 0.5 || box.width < 44 - 0.5) {
          out.push(
            `${node.tagName.toLowerCase()} "${node.getAttribute("aria-label") ?? node.textContent?.trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`,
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
  test.describe(`QR cards at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    test("shows claim pace, downloads the card file once, and fits the screen", async ({
      page,
    }) => {
      await page.goto(HARNESS);
      await expect(page.getByRole("heading", { level: 1, name: "QR cards" })).toBeVisible();
      const rows = page.getByTestId("qr-batch-row");
      await expect(rows).toHaveCount(2);
      const first = rows.first();
      await expect(first.getByTestId("qr-batch-pace")).toHaveText(
        /1,250 of 5,000 claimed · 31,250 points given · 340 in the last 7 days · last claim/,
      );
      await expect(first).toContainText("Note: Synthetic warehouse, pallet 3");
      await expect(rows.nth(1).getByTestId("qr-batch-file")).toContainText(
        "by Synthetic Marketing Lead With A Long Name",
      );

      expect(await undersized(page, '[data-testid="reward-qr-batches-view"]')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      // The download asks first, then hands over the file once.
      await first.getByRole("button", { name: "Download card file" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText("It downloads once");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const download = page.waitForEvent("download");
      await dialog.getByRole("button", { name: "Download now" }).click();
      expect((await download).suggestedFilename()).toBe(
        "current-guam-qr-cards-qrb-20261209-synth1.pdf",
      );
      await expect(first.getByTestId("qr-batch-file")).toContainText("can't be downloaded again");
      await expect(first.getByRole("button", { name: "Download card file" })).toHaveCount(0);

      // More time: the date can only move later.
      await first.getByRole("button", { name: "More time" }).click();
      const day = first.getByLabel("New last day to claim (Guam)");
      await expect(day).toHaveAttribute("min", "2027-03-01");
      await day.fill("2027-06-01");
      expect(await undersized(page, '[data-testid="reward-qr-batches-view"]')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await first.getByRole("button", { name: "Save last day" }).click();
      await expect(first).toContainText("last day Jun 1, 2027");
    });

    test("the make-a-batch form offers a PDF up to 1,000 cards or a print shop CSV up to 5,000", async ({
      page,
    }) => {
      await page.goto(HARNESS);
      const form = page.getByRole("form", { name: "Make a batch of QR cards" });
      await expect(form).toContainText(
        "Up to 1,000 cards as a printable PDF, or up to 5,000 as a file for a print shop.",
      );
      await expect(form.getByLabel("Number of cards")).toHaveAttribute("max", "1000");
      await form.getByRole("radio", { name: "Print shop CSV" }).click();
      await expect(form.getByLabel("Number of cards")).toHaveAttribute("max", "5000");
      await expect(form).toContainText("for a print shop to print from");
      await expect(form.getByRole("button", { name: "Print a sample card" })).toBeVisible();
      expect(await undersized(page, '[data-testid="reward-qr-batches-view"] form')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  });
}
