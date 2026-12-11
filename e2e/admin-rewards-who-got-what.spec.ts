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

    test("prints the pick list as the sheet alone", async ({ page }) => {
      await openShop(page, width);
      await page.getByRole("button", { name: "To send to stores" }).click();
      const panel = page.getByTestId("pick-list-panel");
      const stores = panel.getByTestId("pick-list-store");
      await expect(stores).toHaveCount(2);
      await expect(stores.first()).toContainText("Synthetic Store A");
      await expect(stores.nth(1)).toContainText("2 × Synthetic Trucker Hat");
      expect(await undersized(page, "[data-testid='pick-list-panel']")).toEqual([]);
      expect(await sideways(page)).toBe(0);

      await page.emulateMedia({ media: "print" });
      await expect(panel.getByTestId("pick-list-controls")).toBeHidden();
      await expect(panel.getByRole("button", { name: /Mark/ }).first()).toBeHidden();
      await expect(page.getByRole("button", { name: "Items", exact: true })).toBeHidden();
      await expect(
        page.getByRole("heading", { name: /^To send from Harmon: pickups for / }),
      ).toBeVisible();
      await expect(stores.first()).toBeVisible();
      await expect(stores.first().getByTestId("pick-list-line").first()).toBeVisible();
      // The sheet starts at the top-left of the page, not under the sidebar.
      const box = (await panel.getByTestId("pick-list-sheet").boundingBox())!;
      expect(box.x).toBeLessThan(2);
      expect(box.y).toBeLessThan(2);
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
      await mug
        .getByRole("button", { name: "Mark Synthetic Mug sent to Synthetic Store A" })
        .click();
      await expect(panel.getByText("Marked 1 pickup as sent to Synthetic Store A.")).toBeVisible();
      await expect(mug).toHaveAttribute("data-sent", "true");
      await expect(mug.getByTestId("pick-list-line-status")).toContainText(/^Sent /);
      await expect(storeA.getByTestId("pick-list-store-summary")).toHaveText(
        "2 items · 1 still to send",
      );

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
  });
}
