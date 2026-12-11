import { expect, test, type Page } from "@playwright/test";

// Slice I1, in a real browser on the synthetic harness API: the Inquiries screen fits a 390px
// phone and a 1280px desktop with no sideways scroll and 44px targets; search finds an inquiry
// that isn't on page 1; a staff member assigns it, adds a note and closes it as Done; the
// handoff summary prints through the API; and the Overview tile opens the New list.
// Run with E2E_WEBKIT=1 for WebKit too.

const HARNESS = "/e2e-harness.html";
const TARGET = "Synthetic Zephyrine Quintanilla";

async function open(page: Page, width: number, query = "") {
  await page.setViewportSize({ width, height: 900 });
  // window.print would open the system dialog; count the calls instead.
  await page.addInitScript(() => {
    (window as unknown as { __prints: number }).__prints = 0;
    window.print = () => {
      (window as unknown as { __prints: number }).__prints += 1;
    };
  });
  await page.goto(`${HARNESS}?section=inquiries${query}`);
  await page.getByRole("heading", { name: "Inquiries", level: 1 }).waitFor();
  await page.locator('[data-testid^="inquiry-row-"]').first().waitFor();
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** Controls under 44px tall. A checkbox counts by its label, which is the target. */
async function undersized(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="admin-inquiries-view"]')!;
    const out: string[] = [];
    const nodes = root.querySelectorAll<HTMLElement>(
      'button, select, textarea, a[href], input:not([type="hidden"])',
    );
    for (const node of nodes) {
      const target =
        node instanceof HTMLInputElement && node.type === "checkbox"
          ? node.closest("label")!
          : node;
      const box = target.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      if (box.height < 43.5)
        out.push(`${node.tagName.toLowerCase()} "${node.textContent?.trim()}"`);
    }
    return out;
  });
}

async function requests(page: Page) {
  return page.evaluate(() => window.__ambrosHarness!.inquiryRequests);
}

for (const width of [390, 1280]) {
  test(`fits ${width}px with no sideways scroll and 44px targets, opened or not`, async ({
    page,
  }) => {
    await open(page, width);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(await undersized(page)).toEqual([]);

    await page.locator('[data-testid^="inquiry-toggle-"]').first().click();
    await page.locator('[data-testid^="inquiry-detail-panel-"]').first().waitFor();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(await undersized(page)).toEqual([]);
  });

  test(`finds an inquiry that isn't on page 1, assigns it, adds a note and closes it as Done at ${width}px`, async ({
    page,
  }) => {
    await open(page, width);
    // Open work reads oldest first, so the newest inquiry is on page 2.
    await expect(page.getByTestId("inquiries-pagination")).toContainText("Page 1 of 2");
    await expect(page.getByText(TARGET)).toHaveCount(0);

    await page.getByLabel("Find an inquiry").fill("zephyrine");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const row = page.getByTestId("inquiry-row-1");
    await expect(row).toContainText(TARGET);
    await expect(page.locator('[data-testid^="inquiry-row-"]')).toHaveCount(1);
    await expect(page).toHaveURL(/inq_q=zephyrine/);
    await expect(page.getByTestId("inquiry-age-1")).toHaveText("Less than a day old");

    await page.getByTestId("inquiry-toggle-1").click();
    const panel = page.getByTestId("inquiry-detail-panel-1");
    await expect(panel.getByTestId("inquiry-email-1")).toHaveAttribute(
      "href",
      /^mailto:zephyrine\.quintanilla\.long\.synthetic\.address@example\.test\?subject=Re%3A%20your%20Ambros%20inquiry/,
    );
    await expect(panel.getByTestId("inquiry-call-1")).toHaveAttribute("href", "tel:+16710000457");

    // Assign: New moves to Assigned on its own.
    await panel
      .getByLabel("Who has it")
      .selectOption({ label: "Synthetic Marketer With A Long Name" });
    await expect(panel.getByLabel("Where it stands")).toHaveValue("assigned");
    await panel.getByTestId("inquiry-save-btn-1").click();
    await expect(panel.getByTestId("inquiry-save-feedback-1")).toHaveText(
      "Saved. We'll email Synthetic Marketer With A Long Name to let them know.",
    );
    await expect(row).toContainText("With Synthetic Marketer With A Long Name");

    // A note joins the timeline with its author.
    await panel.getByLabel("Add a note").fill("Called the buyer. Sending the price list today.");
    await panel.getByTestId("inquiry-add-note-1").click();
    const notes = panel.getByTestId("inquiry-notes-1");
    await expect(notes).toContainText("Called the buyer. Sending the price list today.");
    await expect(notes).toContainText("Synthetic Owner");
    await expect(panel.getByLabel("Add a note")).toHaveValue("");

    // Close it as Done.
    await panel.getByLabel("Where it stands").selectOption("closed");
    await expect(panel.getByLabel("How did it end?")).toHaveValue("done");
    await panel.getByTestId("inquiry-save-btn-1").click();
    await expect(panel.getByTestId("inquiry-save-feedback-1")).toHaveText("Saved.");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    const sent = await requests(page);
    expect(sent.map((r) => r.action)).toEqual(["update", "note", "update"]);
    expect(sent[0]!.payload).toEqual({
      status: "assigned",
      assigned_to_staff_user_id: 2,
      closing_outcome: null,
    });
    expect(sent[2]!.payload).toEqual({
      status: "closed",
      assigned_to_staff_user_id: 2,
      closing_outcome: "done",
    });

    // Closed work leaves the open list; Closed shows it with its outcome.
    await page.getByLabel("Show").selectOption("closed");
    await expect(page.getByTestId("inquiry-row-1")).toContainText("Closed · Done");
  });
}

test("prints the handoff summary for a sales rep through the API", async ({ page }) => {
  await open(page, 390, "&inq_q=zephyrine");
  await page.getByTestId("inquiry-toggle-1").click();
  await page.getByTestId("inquiry-print-1").click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __prints: number }).__prints))
    .toBe(1);
  const summary = page.getByTestId("inquiry-handoff");
  await expect(summary).toBeHidden(); // only on paper
  await expect(summary).toContainText(TARGET);
  await expect(summary).toContainText("+1 (671) 000-0457");
  expect((await requests(page)).map((r) => r.action)).toEqual(["handoff"]);
  // The stubbed print() returns at once, as Safari's does: the page must stay ready to print the
  // summary alone until printing has finished, with no help from the test.
  await page.emulateMedia({ media: "print" });
  await expect(summary).toBeVisible();
  await expect(page.getByTestId("admin-inquiries-view")).toBeHidden();

  // When printing finishes, the screen comes back and the paper copy is gone.
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(summary).toHaveCount(0);
  await expect(page.getByTestId("admin-inquiries-view")).toBeVisible();
});

test("leaving Inquiries drops its search and filters from the address", async ({ page }) => {
  await open(page, 1280, "&inq_q=zephyrine&inq_status=all");
  await page.getByRole("button", { name: "Staff", exact: true }).first().click();
  await expect(page).not.toHaveURL(/inq_/);
});

test("the Overview's inquiries tile opens the New list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${HARNESS}?section=dashboard`);
  await page.locator('[data-task="inquiries"]').click();
  await page.getByRole("heading", { name: "Inquiries", level: 1 }).waitFor();
  await expect(page).toHaveURL(/inq_status=new/);
  await expect(page.getByLabel("Show")).toHaveValue("new");
});
