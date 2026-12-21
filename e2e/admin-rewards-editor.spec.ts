import { expect, test, type Page } from "@playwright/test";

// Slice R1a acceptance in a real browser, on a 390px phone and a 1280px desktop: the Rewards
// items list (photos, search, filters, the Overview's low-stock highlight, "See it on the
// website"), quick restock by a relative amount, and the item editor (a plain description with
// a character count, the framed-photo choice, the web address under More settings, plain-word
// checks, and a warning before unsaved changes are dropped). 44px targets, no sideways scroll.
// The harness API is synthetic (apps/admin/src/e2e-harness/rewardItemsMock.ts).

const HARNESS = "/e2e-harness.html";
const CURRENT = "https://current.e2e.invalid";

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=rewards_shop`);
  await page.getByTestId("reward-item-row").first().waitFor();
}

const rowFor = (page: Page, title: string) =>
  page.getByTestId("reward-item-row").filter({ hasText: title });

/** Visible controls inside `scope` smaller than 44px either way. */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      for (const node of Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, select, textarea, summary, a[href], input:not([type="hidden"]):not([type="file"]):not([type="checkbox"])',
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

/** Clicks a sidebar section: in the menu drawer on a phone, in the sidebar on a desktop. */
async function sidebar(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) {
    await menu.click();
    await page
      .getByRole("dialog", { name: "Menu" })
      .getByRole("button", { name, exact: true })
      .click();
  } else {
    await page
      .getByRole("navigation", { name: "Admin sections" })
      .getByRole("button", { name, exact: true })
      .click();
  }
}

/** Opens the holiday tee in the editor and changes its name (an unsaved change). */
async function editTee(page: Page, name: string) {
  await page.getByTestId("reward-item-row").first().waitFor();
  await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
  await page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true }).fill(name);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("edits two pickup times at 390px and keeps the later row after removal", async ({ page }) => {
  await open(page, 390);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Pickup stores" }).click();
  const edit = page.getByRole("button", { name: "Edit Inarajan Papa Niyoc" });
  await edit.click();
  const form = page.getByTestId("pickup-store-editor");
  await form.getByRole("button", { name: "Add another time" }).click();
  const second = form.getByRole("group", { name: "Pickup time 2" });
  await second.getByLabel("Start").fill("16:30");
  await second.getByLabel("End").fill("18:00");
  await form.getByRole("button", { name: "Save store" }).click();
  await expect(page.getByText("Saved Inarajan Papa Niyoc.")).toBeVisible();
  await edit.click();
  await expect(second.getByLabel("Start")).toHaveValue("16:30");
  await second.scrollIntoViewIfNeeded();
  expect(await sideways(page)).toBe(0);
  expect(await undersized(page, "[data-testid='pickup-store-editor']")).toEqual([]);
  if (process.env.E2E_SCREENSHOT_DIR) {
    await page.screenshot({
      path: `${process.env.E2E_SCREENSHOT_DIR}/admin-two-times-390.png`,
      animations: "disabled",
    });
  }
  await form.getByRole("button", { name: "Remove time 1" }).click();
  await expect(form.getByLabel("Start")).toHaveValue("16:30");
  await expect(form.getByLabel("End")).toHaveValue("18:00");
});

for (const width of [390, 1280]) {
  test.describe(`Rewards items at ${width}px`, () => {
    test("edits Inarajan pickup times without changing the pickup day", async ({ page }) => {
      await open(page, width);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.getByRole("button", { name: "Pickup stores" }).click();
      const edit = page.getByRole("button", { name: "Edit Inarajan Papa Niyoc" });
      await edit.click();
      const form = page.getByTestId("pickup-store-editor");
      await expect(form.getByLabel("Start")).toHaveValue("14:00");
      await expect(form.getByLabel("End")).toHaveValue("16:00");
      await form.evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        if (innerWidth < 600) window.scrollBy(0, el.getBoundingClientRect().top - 72);
      });
      expect(await sideways(page)).toBe(0);
      expect(await undersized(page, "[data-testid='pickup-store-editor']")).toEqual([]);
      if (process.env.E2E_SCREENSHOT_DIR) {
        await page.screenshot({
          path: `${process.env.E2E_SCREENSHOT_DIR}/admin-inarajan-${width}.png`,
          animations: "disabled",
        });
      }
      await form.getByLabel("End").fill("16:30");
      await form.getByRole("button", { name: "Save store" }).click();
      await expect(page.getByText("Saved Inarajan Papa Niyoc.")).toBeVisible();
      await edit.click();
      await expect(form.getByLabel("End")).toHaveValue("16:30");
      await expect(form.getByLabel("Wed")).toBeChecked();
    });

    test("the list shows photos, stock with the low-stock highlight, and finds items", async ({
      page,
    }) => {
      await open(page, width);
      await expect(page.getByTestId("reward-item-row")).toHaveCount(4);
      const cap = rowFor(page, "Synthetic embroidered island cap");
      await expect(cap.locator("img")).toHaveAttribute("src", /^data:image\/svg\+xml/);
      const tee = rowFor(page, "Synthetic holiday tee");
      await expect(tee).toHaveAttribute("data-low-stock", "true");
      await expect(tee.getByText("Running low")).toBeVisible();
      const towel = rowFor(page, "Synthetic beach towel");
      await expect(towel.getByText("Out of stock")).toBeVisible();
      await expect(towel.getByText("Hidden")).toBeVisible();

      // "See it on the website" only for items the shop shows, on their category page.
      await expect(cap.getByTestId("open-on-site")).toHaveAttribute(
        "href",
        `${CURRENT}/rewards/shop/hats`,
      );
      await expect(towel.getByTestId("open-on-site")).toHaveCount(0);

      await page.getByLabel("Search").fill("towel");
      await expect(page.getByTestId("reward-item-row")).toHaveCount(1);
      await expect(page.getByTestId("reward-item-count")).toHaveText("Showing 1 of 4 items");
      await page.getByLabel("Search").fill("");
      await page.getByLabel("Category to show").selectOption({ label: "Holiday" });
      await expect(page.getByTestId("reward-item-row")).toHaveCount(1);
      await expect(page.getByTestId("reward-item-row")).toContainText("Synthetic holiday tee");
      await page.getByLabel("Category to show").selectOption("all");
      await page.getByLabel("Type to show").selectOption("raffle");
      await expect(page.getByTestId("reward-item-row")).toContainText(
        "Synthetic canopy prize drawing",
      );
      await page.getByLabel("Type to show").selectOption("all");
      await page.getByLabel("Stock to show").selectOption("low");
      await expect(page.getByTestId("reward-item-row")).toHaveCount(1);
      await page.getByLabel("Stock to show").selectOption("all");
      await page.getByLabel("Shown or hidden").selectOption("hidden");
      await expect(page.getByTestId("reward-item-row")).toHaveCount(1);
      await page.getByRole("button", { name: "Clear filters" }).first().click();
      await expect(page.getByTestId("reward-item-row")).toHaveCount(4);

      expect(await undersized(page, "[data-testid='reward-items-panel']")).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("quick restock adds or takes away and refuses going below zero", async ({ page }) => {
      await open(page, width);
      const tee = rowFor(page, "Synthetic holiday tee");
      await tee.getByRole("button", { name: "Restock Synthetic holiday tee" }).click();
      const form = tee.getByTestId("restock-form");
      await form.getByLabel("How many to add").fill("10");
      await form.getByLabel("Why?").selectOption("shipment_received");
      await form.getByRole("button", { name: "Update stock" }).click();
      await expect(tee.getByText("Added 10. Now 13 in stock.")).toBeVisible();
      await expect(tee).not.toHaveAttribute("data-low-stock", "true");
      await expect(tee.getByTestId("reward-item-stock")).toHaveText("13 in stock");

      await tee.getByRole("button", { name: "Restock Synthetic holiday tee" }).click();
      await form.getByRole("radio", { name: "Take away" }).click();
      await form.getByLabel("How many to take away").fill("20");
      await form.getByLabel("Why?").selectOption("damaged");
      await form.getByRole("button", { name: "Update stock" }).click();
      await expect(
        form.getByText("There are only 13 in stock, so you can take away at most 13."),
      ).toBeVisible();
      expect(await undersized(page, "[data-testid='restock-form']")).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("two add buttons start a merch item or a prize drawing, and the type is plain text", async ({
      page,
    }) => {
      await open(page, width);
      const addMerch = page.getByRole("button", { name: "Add merch item" });
      const addDrawing = page.getByRole("button", { name: "Add prize drawing" });
      await expect(addMerch).toBeVisible();
      await expect(addDrawing).toBeVisible();

      await addDrawing.click();
      const editor = page.getByTestId("reward-item-editor");
      await expect(editor.getByTestId("reward-item-type")).toContainText("Prize drawing");
      await expect(editor.getByTestId("reward-item-type")).toContainText(
        "The type can’t change after the item is made.",
      );
      // Never a dropdown.
      await expect(editor.getByRole("combobox", { name: "Type", exact: true })).toHaveCount(0);
      await editor.getByLabel("Name", { exact: true }).fill("Synthetic cooler drawing");
      await editor.getByLabel("Short name").fill("cooler");
      await editor.getByRole("button", { name: "Save item" }).click();
      await expect(editor.getByText("Pick the day the winners are drawn.")).toBeVisible();
      await editor.getByLabel("Draw date").fill("2027-02-14");
      await editor.getByRole("button", { name: "Save item" }).click();
      await expect(editor).toHaveCount(0);
      const drawing = rowFor(page, "Synthetic cooler drawing");
      await expect(drawing).toContainText("Prize drawing");

      await addMerch.click();
      await expect(editor.getByTestId("reward-item-type")).toContainText("Merch item");
      await expect(editor.getByLabel("Category")).toBeVisible();
      expect(await undersized(page, "[data-testid='reward-items-panel']")).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("the editor: plain description, framed photo, More settings, plain checks", async ({
      page,
    }) => {
      await open(page, width);
      await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
      const editor = page.getByTestId("reward-item-editor");
      await expect(editor.getByTestId("description-count")).toHaveText("22 of 300 characters");

      // The web address is folded away.
      await expect(editor.getByLabel("Web address")).toBeHidden();
      await editor.getByText("More settings").click();
      await expect(editor.getByLabel("Web address")).toHaveValue("synthetic-holiday-tee");

      // The framed choice changes the member preview's tile.
      const tilePhoto = page.getByTestId("reward-item-preview-tile").locator(".tile-ph");
      await expect(tilePhoto).toHaveClass("tile-ph fr");
      await editor.getByTestId("reward-item-framed").uncheck();
      await expect(tilePhoto).toHaveClass("tile-ph");

      await editor
        .getByLabel("Description", { exact: true })
        .fill("Bright tee <i>for</i> the holidays.");
      await editor.getByLabel(/^Points/).fill("0");
      await editor.getByRole("button", { name: "Save item" }).click();
      await expect(
        editor.getByText("Use plain words only. Take out anything between < and >."),
      ).toBeVisible();
      await expect(
        editor.getByText("Points must be a whole number from 1 to 100,000."),
      ).toBeVisible();
      await expect(editor.getByTestId("item-form-errors")).toHaveText(
        "2 things need fixing above.",
      );

      await editor.getByLabel("Description", { exact: true }).fill("Bright tee for the holidays.");
      await editor.getByLabel(/^Points/).fill("170");
      await expect(page.getByTestId("reward-item-preview-sheet")).toContainText(
        "Bright tee for the holidays.",
      );
      await editor.getByRole("button", { name: "Save item" }).click();
      await expect(editor).toHaveCount(0);
      await expect(rowFor(page, "Synthetic holiday tee")).toContainText("170 pts");

      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("asks before dropping unsaved changes", async ({ page }) => {
      await open(page, width);
      await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
      const editor = page.getByTestId("reward-item-editor");
      expect(await undersized(page, "[data-testid='reward-item-editor']")).toEqual([]);
      await editor.getByLabel("Name", { exact: true }).fill("Renamed tee");

      await editor.getByRole("button", { name: "Cancel" }).click();
      const dialog = page.getByRole("alertdialog", { name: "Leave without saving?" });
      await dialog.getByRole("button", { name: "Keep editing" }).click();
      await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Renamed tee");

      await page.getByRole("button", { name: "Pickup stores" }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Leave without saving" }).click();
      await expect(page.getByTestId("pickup-stores-panel")).toBeVisible();

      // The browser asks too while there are changes (beforeunload is prevented).
      await page.getByRole("button", { name: "Items" }).click();
      await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
      await page.getByLabel("Name", { exact: true }).fill("Another name");
      const prevented = await page.evaluate(() => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      });
      expect(prevented).toBe(true);
    });

    test("a sidebar section asks before dropping unsaved changes, but the current one doesn't", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=dashboard`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
      await sidebar(page, "Rewards shop");
      await editTee(page, "Renamed tee");
      const dialog = page.getByRole("alertdialog", { name: "Leave without saving?" });

      // The section already on view: nothing is replaced, so nothing asks, and the guard stays on.
      await sidebar(page, "Rewards shop");
      await expect(dialog).toHaveCount(0);
      await expect(
        page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true }),
      ).toHaveValue("Renamed tee");

      await sidebar(page, "Overview");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Keep editing" }).click();
      await expect(
        page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true }),
      ).toHaveValue("Renamed tee");
      await expect(page).toHaveURL(/section=rewards_shop/);

      await sidebar(page, "Overview");
      await dialog.getByRole("button", { name: "Leave without saving" }).click();
      await expect(page.getByTestId("reward-item-editor")).toHaveCount(0);
      await expect(page).toHaveURL(/section=dashboard/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");

      // Nothing unsaved: switching doesn't ask.
      await sidebar(page, "Rewards shop");
      await page.getByTestId("reward-item-row").first().waitFor();
      await sidebar(page, "Overview");
      await expect(dialog).toHaveCount(0);
    });

    test("Back asks; Keep editing puts the address back, Leave lands where Back pointed", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      // History: Overview, Brands, Rewards shop.
      await page.goto(`${HARNESS}?section=dashboard`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
      await sidebar(page, "Brands");
      await expect(page).toHaveURL(/section=brands/);
      await sidebar(page, "Rewards shop");
      await editTee(page, "Renamed tee");
      const dialog = page.getByRole("alertdialog", { name: "Leave without saving?" });
      const name = page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true });

      // Back, then stay: the edit stays and the address comes back to this screen.
      await page.goBack();
      await expect(dialog).toBeVisible();
      await expect(name).toHaveValue("Renamed tee");
      await dialog.getByRole("button", { name: "Keep editing" }).click();
      await expect(page).toHaveURL(/section=rewards_shop/);
      await expect(name).toHaveValue("Renamed tee");

      // Back again still points at Brands; Leave goes there with no further history moves.
      await page.goBack();
      await expect(dialog).toBeVisible();
      await expect(page).toHaveURL(/section=brands/);
      await dialog.getByRole("button", { name: "Leave without saving" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Brands");
      await expect(page).toHaveURL(/section=brands/);
      // And Back keeps going back normally.
      await page.goBack();
      await expect(page).toHaveURL(/section=dashboard/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
    });

    test("Forward asks; Keep editing stays on the edit", async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      // History: Overview, Rewards shop, Brands; then Back to the Rewards shop.
      await page.goto(`${HARNESS}?section=dashboard`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
      await sidebar(page, "Rewards shop");
      await page.getByTestId("reward-item-row").first().waitFor();
      await sidebar(page, "Brands");
      await expect(page).toHaveURL(/section=brands/);
      await page.goBack();
      await expect(page).toHaveURL(/section=rewards_shop/);
      await editTee(page, "Renamed tee");
      const dialog = page.getByRole("alertdialog", { name: "Leave without saving?" });

      await page.goForward();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Keep editing" }).click();
      await expect(page).toHaveURL(/section=rewards_shop/);
      await expect(
        page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true }),
      ).toHaveValue("Renamed tee");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rewards shop");
    });

    test("Back then Forward while it asks closes the question and keeps the edit", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=dashboard`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
      await sidebar(page, "Rewards shop");
      await editTee(page, "Renamed tee");
      const dialog = page.getByRole("alertdialog", { name: "Leave without saving?" });

      await page.goBack();
      await expect(dialog).toBeVisible();
      await page.goForward();
      await expect(page).toHaveURL(/section=rewards_shop/);
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rewards shop");
      await expect(
        page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true }),
      ).toHaveValue("Renamed tee");
      // The guard is still on.
      await sidebar(page, "Overview");
      await expect(dialog).toBeVisible();
    });

    test("two quick Backs ask once, and Leave goes where the last one pointed", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=dashboard`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
      await sidebar(page, "Brands");
      await expect(page).toHaveURL(/section=brands/);
      await sidebar(page, "Rewards shop");
      await editTee(page, "Renamed tee");

      await page.evaluate(() => {
        window.history.back();
        window.setTimeout(() => window.history.back(), 50);
      });
      await expect(page).toHaveURL(/section=dashboard/);
      const dialogs = page.getByRole("alertdialog", { name: "Leave without saving?" });
      await expect(dialogs).toHaveCount(1);
      await dialogs.getByRole("button", { name: "Leave without saving" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
    });

    test("after the skip link, Back still asks before leaving the edit", async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=dashboard`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
      await sidebar(page, "Rewards shop");
      await page.getByTestId("reward-item-row").first().waitFor();
      // The skip link adds a #admin-main entry for the same screen.
      await page.locator('a[href="#admin-main"]').focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/#admin-main$/);
      await editTee(page, "Renamed tee");
      const dialog = page.getByRole("alertdialog", { name: "Leave without saving?" });

      // Back to the same screen without the anchor: nothing to ask, the edit stays.
      await page.goBack();
      await expect(page).toHaveURL(/section=rewards_shop$/);
      await expect(dialog).toHaveCount(0);
      await expect(
        page.getByTestId("reward-item-editor").getByLabel("Name", { exact: true }),
      ).toHaveValue("Renamed tee");
      // Back to the Overview: asks.
      await page.goBack();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Keep editing" }).click();
      await expect(page).toHaveURL(/section=rewards_shop/);
    });
  });
}
