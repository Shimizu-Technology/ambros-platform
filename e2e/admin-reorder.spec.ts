import { expect, test, type Page } from "@playwright/test";

// Slice 1d acceptance, in a real browser: Leadership is put in order with big Move up / Move
// down buttons (plus a drag handle on wider screens), never a number. Each move is one request,
// keyboard-only moves work and are announced, Undo puts the last move back, and a list another tab
// changed comes back with a plain message and the reloaded order. Every target is 44px or more.

const HARNESS = "/e2e-harness.html";

async function openLeadership(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=leadership`);
  await page.getByRole("list", { name: "Leadership order" }).waitFor();
}

const names = (page: Page) =>
  page
    .getByRole("list", { name: "Leadership order" })
    .locator(":scope > li")
    .evaluateAll((rows) => rows.map((row) => row.querySelector("p")?.textContent?.trim() ?? ""));

const requests = (page: Page) =>
  page.evaluate(() => window.__ambrosHarness!.reorderRequests.map((r) => ({ ...r })));

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"]), [role="button"]',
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

for (const width of [390, 1280]) {
  test.describe(`Leadership reordering at ${width}px`, () => {
    test("has 44px targets, no sideways scroll and no number field", async ({ page }) => {
      await openLeadership(page, width);
      expect(await undersized(page, "main")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      await expect(page.locator("main input[type=number]")).toHaveCount(0);
      await expect(page.locator("main")).not.toContainText(/Position|Sort Order/);

      // Drag handles are for wider screens; phones use the arrows.
      const handles = page.getByRole("button", { name: /^Drag to move / });
      if (width < 640) await expect(handles.first()).toBeHidden();
      else await expect(handles).toHaveCount(3);

      await page.getByRole("button", { name: "Add a leader" }).click();
      const form = page.getByTestId("leadership-form");
      await expect(form).toBeVisible();
      await expect(form).not.toContainText(/Position/);
      await expect(form.locator("input[type=number]")).toHaveCount(0);
    });

    test("moves with the keyboard alone, one request per move, announced, with Undo", async ({
      page,
      browserName,
    }) => {
      test.skip(browserName === "webkit", "WebKit's Tab skips buttons by default (macOS setting).");
      await openLeadership(page, width);
      expect(await names(page)).toEqual([
        "Synthetic Leader One",
        "Synthetic Leader With A Rather Long Name",
        "Synthetic Leader Three",
      ]);

      // Tab to the third leader's Move up button, then press Enter twice.
      const up = page.getByRole("button", { name: "Move Synthetic Leader Three up" });
      await page.getByRole("button", { name: "Add a leader" }).focus();
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.press("Tab");
        if (await up.evaluate((node) => node === document.activeElement)) break;
      }
      await expect(up).toBeFocused();
      await page.keyboard.press("Enter");
      const announcement = page.getByTestId("reorder-announcement");
      await expect(announcement).toHaveText("Synthetic Leader Three is now 2nd of 3.");
      await expect(up).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(announcement).toHaveText("Synthetic Leader Three is now 1st of 3.");
      // At the top the up arrow is disabled, so focus stays on the row's down arrow.
      await expect(
        page.getByRole("button", { name: "Move Synthetic Leader Three down" }),
      ).toBeFocused();
      expect(await names(page)).toEqual([
        "Synthetic Leader Three",
        "Synthetic Leader One",
        "Synthetic Leader With A Rather Long Name",
      ]);
      expect(await requests(page)).toEqual([
        { ids: [1, 3, 2], expectedIds: [1, 2, 3] },
        { ids: [3, 1, 2], expectedIds: [1, 3, 2] },
      ]);

      const toast = page.getByTestId("toast");
      await expect(toast).toContainText("Order saved.");
      expect(await undersized(page, '[data-testid="toast"]')).toEqual([]);
      await toast.getByRole("button", { name: "Undo" }).click();
      await expect(announcement).toHaveText("Order restored.");
      expect(await names(page)).toEqual([
        "Synthetic Leader One",
        "Synthetic Leader Three",
        "Synthetic Leader With A Rather Long Name",
      ]);
      expect((await requests(page)).length).toBe(3);
    });

    test("a list another tab changed comes back with a plain message and the new order", async ({
      page,
    }) => {
      await openLeadership(page, width);
      // Another tab moves Leader Three to the top; this tab still shows the old order.
      await page.evaluate(() => window.__ambrosHarness!.reorderLeadersElsewhere([3, 1, 2]));
      await page.getByRole("button", { name: "Move Synthetic Leader One down" }).click();

      await expect
        .poll(() => names(page))
        .toEqual([
          "Synthetic Leader Three",
          "Synthetic Leader One",
          "Synthetic Leader With A Rather Long Name",
        ]);
      // The message is still up after the list reloaded (the reload never unmounts the list).
      await expect(page.getByRole("alert")).toContainText(
        "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
      );
      await expect(page.getByRole("alert")).not.toContainText(/409|list_changed|status/);
    });
  });
}

test("drags a leader by its handle on a wide screen, with one request", async ({ page }) => {
  await openLeadership(page, 1280);
  const handle = page.getByRole("button", { name: "Drag to move Synthetic Leader Three" });
  const target = page.getByRole("button", { name: "Drag to move Synthetic Leader One" });
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // Move in steps so the sortable list sees the pointer travel past each row.
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2 - 10, { steps: 12 });
  await page.mouse.move(from.x + from.width / 2, to.y + 2, { steps: 4 });
  await page.mouse.up();

  await expect
    .poll(() => names(page))
    .toEqual([
      "Synthetic Leader Three",
      "Synthetic Leader One",
      "Synthetic Leader With A Rather Long Name",
    ]);
  expect(await requests(page)).toEqual([{ ids: [3, 1, 2], expectedIds: [1, 2, 3] }]);
  await expect(page.getByTestId("reorder-announcement")).toHaveText(
    "Synthetic Leader Three is now 1st of 3.",
  );
});
