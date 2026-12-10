import { expect, test, type Page } from "@playwright/test";

// Slice N1a, in a real browser on the synthetic harness API: the Owner's "Who gets emails" screen
// fits a 390px phone and a 1280px desktop with no sideways scroll and 44px targets, adds and
// removes people, refuses a personal address before saving, sends a test, and the Overview warns
// when alert emails didn't go out. Run with E2E_WEBKIT=1 for WebKit too.

const HARNESS = "/e2e-harness.html";
// A personal mail domain the screen must refuse (kept out of a full address for the hygiene check).
const PERSONAL_DOMAIN = "gmail.com";

async function open(page: Page, width: number, query = "") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=notifications${query}`);
  await page.getByRole("heading", { name: "Who gets emails", level: 1 }).waitFor();
  await page.getByTestId("recipient-row").first().waitFor();
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"])',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 43.5)
          out.push(`${node.tagName.toLowerCase()} "${node.textContent?.trim()}"`);
      }
    }
    return out;
  }, scope);
}

/** Text that runs past its card's right edge instead of wrapping. */
async function clipped(page: Page) {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid^="recipients-card-"], [data-testid="alert-problems"]',
      ),
    ).flatMap((card) => {
      const edge = card.getBoundingClientRect().right + 0.5;
      return Array.from(card.querySelectorAll<HTMLElement>("span, p, button"))
        .filter((el) => el.getBoundingClientRect().right > edge)
        .map((el) => el.textContent?.slice(0, 40) ?? "");
    }),
  );
}

for (const width of [390, 1280]) {
  test(`fits ${width}px with no sideways scroll, nothing clipped and 44px targets`, async ({
    page,
  }) => {
    await open(page, width);
    await expect(page.getByTestId("problem-row")).toHaveCount(2);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(await clipped(page)).toEqual([]);
    expect(await undersized(page, "main")).toEqual([]);
  });

  test(`adds, tests and removes someone at ${width}px`, async ({ page }) => {
    await open(page, width);
    const card = page.getByTestId("recipients-card-new_application");
    await expect(card.getByText(/Nobody added yet/)).toBeVisible();

    // A personal address is refused before it is sent anywhere.
    await card.getByLabel("Work email address").fill(`someone@${PERSONAL_DOMAIN}`);
    await card.getByRole("button", { name: "Add" }).click();
    await expect(card.getByText(/Use a work email address/)).toBeVisible();

    await card.getByLabel("Work email address").fill("hr-desk@example.test");
    await card.getByLabel("Island").selectOption({ label: "Guam" });
    await card.getByRole("button", { name: "Add" }).click();
    const row = card.getByTestId("recipient-row").filter({ hasText: "hr-desk@example.test" });
    await expect(row).toBeVisible();
    await expect(row.getByText("Step 1: Guam", { exact: true })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await row.getByRole("button", { name: "Send a test email to hr-desk@example.test" }).click();
    await expect(
      page.getByText("Test sent to hr-desk@example.test. Ask them to check their inbox."),
    ).toBeVisible();

    await row.getByRole("button", { name: "Remove hr-desk@example.test" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Stop emailing hr-desk@example.test?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(card.getByTestId("recipient-row")).toHaveCount(0);
  });
}

test("a long address wraps inside its row on a phone", async ({ page }) => {
  await open(page, 390);
  const row = page.getByTestId("recipient-row").filter({ hasText: "a.very.long.backup.address" });
  await expect(row.getByText("Step 5: Every team · Every island")).toBeVisible();
  expect(await clipped(page)).toEqual([]);
});

test("shows where each island's emails go now, with the reason", async ({ page }) => {
  await open(page, 390);
  const inquiries = page.getByTestId("routes-new_inquiry");
  const guam = inquiries.getByTestId("route-row").filter({ hasText: "Guam" });
  await expect(guam).toContainText("sales-desk@example.test");
  await expect(guam).toContainText("The island's contact email (from the Islands screen)");
  const saipan = page.getByTestId("routes-new_application").getByTestId("route-row").nth(1);
  await expect(saipan).toContainText("Nobody, so this email won't be sent");
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expect(await clipped(page)).toEqual([]);
});

test("says that the test site sends everything to the test inbox", async ({ page }) => {
  await open(page, 390, "&platform=preview");
  await expect(page.getByTestId("test-site-note")).toContainText(
    "Every email goes to the test inbox",
  );
  const row = page.getByTestId("recipient-row").first();
  await row.getByRole("button", { name: /Send a test email/ }).click();
  await expect(page.getByText(/it went to the test inbox/)).toBeVisible();
});

test("a problem opens the record it was about", async ({ page }) => {
  await open(page, 1280);
  const problem = page.getByTestId("problem-row").filter({ hasText: "INQ-20261210-XYZ789" });
  await problem.getByRole("button", { name: "Open it" }).click();
  await page.getByRole("heading", { name: "Inquiries", level: 1 }).waitFor();
  await expect(page).toHaveURL(/section=inquiries/);
  // The harness has no inquiry 42, so the screen says so in plain words instead of failing.
  await expect(page.getByText(/That inquiry couldn't be opened/)).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`the Overview warns the Owner about failed alert emails at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS}?alerts=failed`);
    const warning = page.getByTestId("failed-alerts-warning");
    await expect(warning).toContainText("2 alert emails didn't go out this week");
    await expect(page.getByTestId("notifications-count")).toHaveText("2 didn't send");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await warning.getByRole("button", { name: "See what happened" }).click();
    await page.getByRole("heading", { name: "Who gets emails", level: 1 }).waitFor();
    await expect(page.getByTestId("problem-row")).toHaveCount(2);
  });
}
