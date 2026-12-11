import { expect, test, type Page } from "@playwright/test";

// Slice R5 in a real browser, at 390px (a phone) and 1280px (a desktop): staff filter the Pickups
// list by store and member code, print the warehouse's "To send to stores" pick list (the sheet
// alone, without the admin around it), mark a line sent, and see "Sent from Harmon" on the pickup
// desk. Every target is 44px or more and nothing scrolls sideways. Synthetic harness data only.

const HARNESS = "/e2e-harness.html";

async function openShop(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_shop`);
  await page.getByTestId("rewards-shop-view").waitFor();
}

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, a[href], input:not([type="hidden"]):not([type="checkbox"])',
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

/** True for a dark colour, from either rgb() or the oklch() Tailwind 4 computes to. */
function isDark(color: string): boolean {
  const oklch = /^oklch\(([\d.]+)(%?)/.exec(color);
  if (oklch) return Number(oklch[1]) / (oklch[2] ? 100 : 1) < 0.4;
  const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(color);
  if (!rgb) return false;
  if (rgb[4] !== undefined && Number(rgb[4]) === 0) return false; // transparent shows white paper
  return Number(rgb[1]) + Number(rgb[2]) + Number(rgb[3]) < 200;
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function goToSection(page: Page, label: string) {
  const nav = page.getByRole("navigation", { name: "Admin sections" });
  const item = nav.getByRole("button", { name: label, exact: true });
  if (!(await item.isVisible())) await page.getByRole("button", { name: "Menu" }).first().click();
  await item.click();
}

for (const width of [390, 1280]) {
  test.describe(`Rewards who got what at ${width}px`, () => {
    test("filters pickups by status, store and an exact member code", async ({ page }) => {
      await openShop(page, width);
      await page.getByRole("button", { name: "Pickups", exact: true }).click();
      const panel = page.getByTestId("reward-redemptions-panel");
      const rows = panel.getByTestId("reward-redemption-row");
      // Waiting pickups first, with a count on each status chip.
      const chips = panel.getByTestId("pickup-status-chips");
      await expect(chips.getByRole("button", { name: /^Waiting \d/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(rows.first()).toBeVisible();
      await expect(rows.first().getByText(/^Booked /)).toBeVisible();

      await chips.getByRole("button", { name: /^All \d/ }).click();
      await panel.getByLabel("Store").selectOption({ label: "Synthetic Store B" });
      await expect(rows).toHaveCount(3);
      await expect(panel).toContainText("CG-BAG678");
      await expect(panel).not.toContainText("CG-MUG567");

      // The member's whole code narrows it to their own pickups; a phone number is refused.
      await panel.getByLabel(/Member code/).fill(`671 555 ${["01", "42"].join("")}`);
      await panel.getByRole("button", { name: "Find" }).click();
      await expect(panel.getByText(/Type the whole member code/)).toBeVisible();
      await panel.getByLabel(/Member code/).fill("cgr-synth00q7z");
      await panel.getByRole("button", { name: "Find" }).click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("CG-HAT892");
      await expect(rows.first()).toContainText("CGR-•••••Q7Z");
      // Thumbnails and plain chips on each row.
      await expect(rows.first().getByTestId("list-thumb").locator("img")).toBeVisible();
      await expect(rows.first()).toContainText("Waiting");

      await panel.getByRole("button", { name: "Clear filters" }).click();
      await expect(rows).toHaveCount(4);
      await expect(panel.getByRole("button", { name: "Show more" })).toBeVisible();
      await panel.getByRole("button", { name: "Show more" }).click();
      await expect(rows).toHaveCount(7);

      expect(await undersized(page, "[data-testid='reward-redemptions-panel']")).toEqual([]);
      expect(await sideways(page)).toBe(0);
    });

    test("prints the pick list as the sheet alone, stamped and still-to-send only", async ({
      page,
    }) => {
      await openShop(page, width);
      await page.getByRole("button", { name: "To send to stores" }).click();
      const panel = page.getByTestId("pick-list-panel");
      const stores = panel.getByTestId("pick-list-store");
      await expect(stores).toHaveCount(2);
      await expect(stores.first()).toContainText("Synthetic Store A");
      await expect(stores.nth(1)).toContainText("2 to send · Synthetic Trucker Hat");
      await expect(panel.getByRole("switch", { name: "Still to send only" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      expect(await undersized(page, "[data-testid='pick-list-panel']")).toEqual([]);
      expect(await sideways(page)).toBe(0);

      await page.emulateMedia({ media: "print" });
      await expect(panel.getByTestId("pick-list-controls")).toBeHidden();
      await expect(panel.getByRole("button", { name: /Mark/ }).first()).toBeHidden();
      await expect(page.getByRole("button", { name: "Items", exact: true })).toBeHidden();
      await expect(
        page.getByRole("heading", { name: /^To send from Harmon: pickups for / }),
      ).toBeVisible();
      await expect(panel.getByTestId("pick-list-printed")).toHaveText(
        /^Printed [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M · Still to send only$/,
      );
      await expect(stores.first().getByTestId("pick-list-line").first()).toBeVisible();
      await expect(stores.first().getByTestId("pick-list-check").first()).toBeVisible();
      // The sheet starts at the top-left of the page, in normal flow (not lifted out of it).
      const sheet = panel.getByTestId("pick-list-sheet");
      const box = (await sheet.boundingBox())!;
      expect(box.x).toBeLessThan(2);
      expect(box.y).toBeLessThan(2);
      await expect(sheet).toHaveCSS("position", "static");
      await page.emulateMedia({ media: "screen" });
      await expect(panel.getByTestId("pick-list-controls")).toBeVisible();
    });

    test("marks a line sent, and the pickup desk shows it", async ({ page }) => {
      await openShop(page, width);
      await page.getByRole("button", { name: "To send to stores" }).click();
      const panel = page.getByTestId("pick-list-panel");
      const storeA = panel.getByTestId("pick-list-store").filter({ hasText: "Synthetic Store A" });
      const mug = storeA.getByTestId("pick-list-line").filter({ hasText: "Synthetic Mug" });
      await expect(mug).toContainText("Not sent yet");
      await expect(storeA.getByTestId("pick-list-store-summary")).toHaveText(
        "2 still to send · 2 items in all",
      );
      await mug
        .getByRole("button", { name: "Mark Synthetic Mug sent to Synthetic Store A" })
        .click();
      await expect(panel.getByText("Marked 1 pickup as sent to Synthetic Store A.")).toBeVisible();
      // Still to send only: the sent line leaves the list, so a reprint can't ship it twice.
      await expect(mug).toHaveCount(0);
      await expect(storeA.getByTestId("pick-list-store-summary")).toHaveText(
        "1 still to send · 2 items in all",
      );
      // Every line: the sent one is ticked.
      await panel.getByRole("switch", { name: "Still to send only" }).click();
      await expect(mug).toHaveAttribute("data-sent", "true");
      await expect(mug.getByTestId("pick-list-line-count")).toHaveText("All 1 sent");
      await expect(mug.getByTestId("pick-list-line-status")).toContainText(/^Sent /);
      await expect(mug.getByTestId("pick-list-check").locator("svg")).toHaveCount(1);

      await goToSection(page, "Rewards pickup");
      await page.getByTestId("rewards-pickup-view").waitFor();
      await page
        .getByLabel("Which store are you at?")
        .selectOption({ label: "Synthetic Store A (Tamuning)" });
      const today = page.getByTestId("pickup-today");
      const mugRow = today.getByTestId("pickup-row").filter({ hasText: "CG-MUG567" });
      await expect(mugRow.getByTestId("pickup-sent-badge")).toHaveText(/^Sent from Harmon /);
      const hatRow = today.getByTestId("pickup-row").filter({ hasText: "CG-HAT234" });
      await expect(hatRow.getByTestId("pickup-sent-badge")).toHaveText("Not sent from Harmon yet");
      await expect(hatRow.getByTestId("list-thumb").locator("img")).toBeVisible();

      await page.getByLabel("Pickup code or phone number").fill("CG-MUG567");
      await page.getByRole("button", { name: "Find pickup" }).click();
      const card = page.getByTestId("pickup-card");
      await expect(card.getByTestId("pickup-sent-badge")).toHaveText(/^Sent from Harmon /);
      // The mug has no photo: a placeholder says so. The hat's card shows its photo.
      await expect(card.getByTestId("pickup-photo")).toHaveAttribute("data-empty", "true");
      await page.getByLabel("Pickup code or phone number").fill("CG-HAT234");
      await page.getByRole("button", { name: "Find pickup" }).click();
      await expect(
        page.getByTestId("pickup-card").getByRole("img", { name: "Synthetic Trucker Hat" }),
      ).toBeVisible();
      expect(await sideways(page)).toBe(0);
    });

    test("one-store pickup staff see their store's pick list, read-only", async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=rewards_pickup&as=pickup`);
      await page.getByTestId("rewards-pickup-view").waitFor();
      await page.getByRole("button", { name: "Coming from Harmon" }).click();
      const panel = page.getByTestId("pick-list-panel");
      await expect(panel.getByTestId("pick-list-store")).toHaveCount(1);
      await expect(panel.getByTestId("pick-list-store")).toContainText("Synthetic Store A");
      await expect(panel.getByRole("button", { name: /^Mark|^Undo/ })).toHaveCount(0);
      // Their one store is shown, not offered as a choice, and nothing asks them to mark lines.
      await expect(panel.getByTestId("pick-list-store-fixed")).toHaveText("Synthetic Store A");
      await expect(panel.getByRole("combobox", { name: "Store", exact: true })).toHaveCount(0);
      await expect(panel.getByTestId("pick-list-intro")).not.toContainText("mark each line");
      await expect(page.getByTestId("pickup-desk-view")).toBeHidden();
      await page.getByRole("button", { name: "Pickup desk", exact: true }).click();
      await expect(page.getByTestId("pickup-desk-view")).toBeVisible();
      await expect(page.getByTestId("pick-list-panel")).toHaveCount(0);
      expect(await sideways(page)).toBe(0);
    });
  });
}

test("a long pick list flows onto several printed pages", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_shop&picklist=big`);
  await page.getByRole("button", { name: "To send to stores" }).click();
  const panel = page.getByTestId("pick-list-panel");
  await expect(panel.getByTestId("pick-list-store")).toHaveCount(12);
  // Every line, so the already-sent ones print with their tick.
  await panel.getByRole("switch", { name: "Still to send only" }).click();

  await page.emulateMedia({ media: "print" });
  // The tick is dark ink on white paper: it stays visible with background graphics off (the
  // browser default when printing).
  const tick = panel
    .locator("[data-testid='pick-list-line'][data-sent='true'] [data-testid='pick-list-check']")
    .first();
  await expect(tick.locator("svg")).toBeVisible();
  const ink = await tick.evaluate((box) => {
    const svg = box.querySelector("svg")!;
    return { stroke: getComputedStyle(svg).color, paper: getComputedStyle(box).backgroundColor };
  });
  expect(isDark(ink.stroke)).toBe(true);
  expect(isDark(ink.paper)).toBe(false);
  // Nothing clips the sheet: the last line sits far below the first page and the document is
  // as tall as the sheet, so the printer can carry on to the next pages.
  const last = panel.getByTestId("pick-list-line").last();
  await expect(last).toBeVisible();
  const lastBox = (await last.boundingBox())!;
  expect(lastBox.y).toBeGreaterThan(3 * 1000);
  const docHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(docHeight).toBeGreaterThanOrEqual(lastBox.y + lastBox.height - 1);
  // Lines never split across a page; a store's heading stays with its first line.
  await expect(last).toHaveCSS("break-inside", "avoid");
  await expect(panel.locator(".pick-list-store-header").first()).toHaveCSS("break-after", "avoid");

  // Chromium can print to PDF: the 12 stores take several pages.
  if (browserName === "chromium") {
    const pdf = await page.pdf({ format: "Letter", printBackground: false });
    const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    expect(pages).toBeGreaterThanOrEqual(4);
  }
});
