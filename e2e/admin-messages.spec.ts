import { expect, test, type Page } from "@playwright/test";

// Slice N4 in a real browser, at 390px (a phone) and 1280px (a desktop): staff open Member emails
// under Current Guam, write an email, see how many members could get it, preview it, send it for
// approval, approve and send it, and import a list. Every target in the screen is 44px or more and
// nothing scrolls sideways. Synthetic harness data only.

const HARNESS = "/e2e-harness.html";

async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, a[href], input:not([type="hidden"]):not([type="checkbox"]):not([type="file"])',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 44 - 0.5) {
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

async function openMessages(page: Page) {
  const nav = page.getByRole("navigation", { name: "Admin sections" });
  const item = nav.getByRole("button", { name: "Member emails", exact: true });
  const menu = page.getByRole("button", { name: "Menu" }).first();
  // Wait for the shell: the sidebar row on a desktop, the Menu button on a phone.
  await expect(item.or(menu).first()).toBeVisible();
  if (!(await item.isVisible())) await menu.click();
  await item.click();
  await expect(page.getByRole("heading", { name: "Member emails" })).toBeVisible();
}

for (const width of [390, 1280]) {
  test.describe(`Member emails at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(HARNESS);
      await openMessages(page);
    });

    test("write, count, preview, approve and send", async ({ page }) => {
      await expect(page.getByTestId("campaign-row")).toHaveCount(2);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      await page.getByTestId("campaign-new").click();
      await page.getByTestId("campaign-subject").fill("Synthetic weekend drop");
      await page
        .getByTestId("campaign-body")
        .locator("[contenteditable=true]")
        .fill("Cold ones this weekend.");
      await page.getByTestId("segment-kind").selectOption("island");
      await page.getByTestId("segment-island").selectOption({ label: "Guam Headquarters" });
      await expect(page.getByTestId("segment-eligible")).toHaveText(
        "150 of 220 could get this email today.",
      );
      expect(await undersized(page, "[data-testid=campaign-editor]")).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      await page.getByRole("button", { name: "Preview" }).click();
      const frame = page.frameLocator("[data-testid=campaign-preview]");
      await expect(frame.getByText("Do not forward to anyone under 21")).toBeVisible();
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Save" }).click();
      await page.getByTestId("campaign-submit").click();
      await expect(page.getByTestId("campaign-approve")).toBeVisible();
      await page.getByTestId("campaign-approve").click();
      await page.getByTestId("campaign-send-now").click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Send now" }).click();
      await expect(page.getByTestId("campaign-counts")).toContainText("Still to send");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("read a sent email's report", async ({ page }) => {
      await page.getByTestId("campaign-row").nth(1).getByRole("button").click();
      await expect(page.getByTestId("campaign-skipped")).toContainText(
        "Got another email from us too recently",
      );
      await expect(page.getByTestId("campaign-counts")).toContainText("Marked as spam");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("import a list", async ({ page }) => {
      await page.getByRole("tab", { name: /Lists/ }).click();
      await expect(page.getByText("Synthetic night market")).toBeVisible();
      await page.getByTestId("list-name").fill("Synthetic booth");
      await page.getByTestId("list-file").setInputFiles({
        name: "list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("email,consent_source\nsynthetic@example.test,Booth sign-up\n"),
      });
      await page.getByRole("button", { name: "Import" }).click();
      await expect(page.getByText(/Added 1 members to “Synthetic booth”/)).toBeVisible();
      expect(await undersized(page, "[data-testid=member-lists]")).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  });
}
