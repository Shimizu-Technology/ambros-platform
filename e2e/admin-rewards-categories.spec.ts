import { expect, test, type Page } from "@playwright/test";

// Slice C1-Shop acceptance in a real browser, on a 390px phone and a 1280px desktop: staff add a
// shop category, move it with the arrows, put an item in it, and see it in the item list; a
// category in use can't be deleted (Hide is offered instead); sizes are chips, and the Brand
// field explains itself and links to Brands. 44px targets, no sideways scroll. The harness API is
// synthetic (apps/admin/src/e2e-harness/rewardItemsMock.ts); Current showing a staff-made
// category is covered in e2e/current-rewards-shop.spec.ts.

const HARNESS = "/e2e-harness.html";

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_shop`);
  await page.getByTestId("reward-item-row").first().waitFor();
}

async function tab(page: Page, name: string) {
  await page
    .getByRole("group", { name: "Rewards shop sections" })
    .getByRole("button", { name, exact: true })
    .click();
}

const order = (page: Page) =>
  page
    .getByTestId(/^reward-category-row-/)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid")!.slice(20)));

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** Visible controls inside `scope` smaller than 44px either way. */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      for (const node of Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, select, a[href], input:not([type="hidden"]):not([type="checkbox"])',
        ),
      )) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 43.5 || box.width < 43.5) {
          out.push(`${node.tagName} "${node.textContent?.trim()}" ${box.width}x${box.height}`);
        }
      }
    }
    return out;
  }, scope);
}

for (const width of [390, 1280]) {
  test.describe(`Rewards categories at ${width}px`, () => {
    test("add a category, move it up, put an item in it, and it can only be hidden after", async ({
      page,
    }) => {
      await open(page, width);
      await tab(page, "Categories");
      await expect(page.getByTestId("reward-categories-panel")).toBeVisible();
      expect(await order(page)).toEqual(["hats", "shirts", "outdoor", "holiday", "raffle"]);
      await expect(page.getByTestId("reward-category-row-raffle")).toContainText("Built in");

      // Add.
      await page.getByRole("button", { name: "New category" }).click();
      await page.getByLabel("Category name").fill("Beach Gear");
      await page.getByRole("button", { name: "Add category" }).click();
      await expect(page.getByText(/Added Beach Gear/)).toBeVisible();
      expect(await order(page)).toEqual([
        "hats",
        "shirts",
        "outdoor",
        "holiday",
        "raffle",
        "beach-gear",
      ]);

      // Reorder with the arrows: two moves up, each saved right away.
      await page.getByRole("button", { name: "Move Beach Gear up" }).click();
      await expect
        .poll(() => order(page))
        .toEqual(["hats", "shirts", "outdoor", "holiday", "beach-gear", "raffle"]);
      await page.getByRole("button", { name: "Move Beach Gear up" }).click();
      await expect
        .poll(() => order(page))
        .toEqual(["hats", "shirts", "outdoor", "beach-gear", "holiday", "raffle"]);
      expect(await undersized(page, '[data-testid="reward-categories-panel"]')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      // Assign an item to it.
      await tab(page, "Items");
      await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
      const editor = page.getByTestId("reward-item-editor");
      const category = editor.getByLabel("Category", { exact: true });
      await expect(category.locator("option")).toHaveText([
        "Hats",
        "Shirts",
        "Outdoor",
        "Beach Gear",
        "Holiday",
      ]);
      await category.selectOption({ label: "Beach Gear" });
      await editor.getByRole("button", { name: "Save item" }).click();
      const tee = page.getByTestId("reward-item-row").filter({ hasText: "Synthetic holiday tee" });
      await expect(tee).toContainText("Beach Gear · 165 pts");
      await page.getByLabel("Category to show").selectOption({ label: "Beach Gear" });
      await expect(page.getByTestId("reward-item-row")).toHaveCount(1);

      // In use now: Delete explains and offers Hide.
      await tab(page, "Categories");
      const beach = page.getByTestId("reward-category-row-beach-gear");
      await expect(beach).toContainText("1 item");
      await beach.getByRole("button", { name: "Delete Beach Gear" }).click();
      await expect(beach.getByTestId("reward-category-note")).toContainText(
        "1 item uses this category, so it can't be deleted. Hide it instead",
      );
      await beach.getByRole("button", { name: "Hide it" }).click();
      await expect(
        page.getByText("Beach Gear is hidden. Its items still show under All."),
      ).toBeVisible();
      await expect(beach).toContainText("Hidden");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("an unsaved rename asks before switching tabs", async ({ page }) => {
      await open(page, width);
      await tab(page, "Categories");
      await page.getByRole("button", { name: "Rename Hats" }).click();
      await page.getByLabel("Category name").fill("Caps");
      await tab(page, "Items");
      await expect(
        page.getByText("Your changes to this category haven't been saved."),
      ).toBeVisible();
      await page.getByRole("button", { name: "Keep editing" }).click();
      await expect(page.getByLabel("Category name")).toHaveValue("Caps");
      await page.getByRole("button", { name: "Save category" }).click();
      await expect(page.getByText("Saved Caps.")).toBeVisible();
    });

    test("sizes are chips, and Brand explains itself with a link to Brands", async ({ page }) => {
      await open(page, width);
      await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
      const chips = page.getByTestId("size-chips");
      await expect(chips.getByTestId("size-chips-chosen").getByRole("button")).toHaveText([
        "S",
        "M",
        "L",
      ]);
      const common = chips.getByTestId("size-chips-common");
      const xl = common.getByRole("button", { name: "XL", exact: true });
      const place = () =>
        xl.evaluate((el) => [(el as HTMLElement).offsetLeft, (el as HTMLElement).offsetTop]);
      const before = await place();
      await xl.click();
      // The common sizes are toggles that stay put.
      await expect(xl).toHaveAttribute("aria-pressed", "true");
      expect(await place()).toEqual(before);
      await chips.getByRole("button", { name: "Remove size S" }).click();
      await expect(chips.getByRole("button", { name: "Remove size M" })).toBeFocused();
      await chips.getByLabel("Another size").fill("4XL");
      await chips.getByLabel("Another size").press("Enter");
      await expect(chips.getByTestId("size-chips-chosen").getByRole("button")).toHaveText([
        "M",
        "L",
        "XL",
        "4XL",
      ]);
      expect(await undersized(page, '[data-testid="size-chips"]')).toEqual([]);

      const editor = page.getByTestId("reward-item-editor");
      await expect(editor.getByText("Only brands Ambros carries.", { exact: false })).toBeVisible();
      const link = editor.getByTestId("manage-brands-link");
      await expect(link).toHaveText("Manage brands (opens in a new tab)");
      await expect(editor.getByRole("button", { name: "Refresh brands" })).toBeVisible();
      await expect(link).toHaveAttribute("href", /\?section=brands$/);
      await expect(link).toHaveAttribute("target", "_blank");
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      await editor.getByRole("button", { name: "Save item" }).click();
      await expect(
        page.getByTestId("reward-item-row").filter({ hasText: "Synthetic holiday tee" }),
      ).toContainText("M/L/XL/4XL");
    });
  });
}
