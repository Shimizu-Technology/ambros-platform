import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice TB-dash in a real browser, at 390px (a phone) and 1280px (a desktop): an Owner opens the
// Rewards report from the Overview, reads the numbers, downloads the member list (phone numbers
// hidden, then whole on purpose), and sets the daily points limit on the Rewards shop's Daily
// limit tab. A program with nobody in it yet shows zeros and one plain line. Every target is 44px
// or more and nothing scrolls sideways. Synthetic harness data only.

const HARNESS = "/e2e-harness.html";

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

/** Where an element sits on the page (not the screen), so scrolling to click it doesn't count. */
const pageTop = (locator: Locator) =>
  locator.evaluate((node) => node.getBoundingClientRect().top + window.scrollY);

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const reportRequests = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __ambrosHarness: {
            reportRequests: {
              exports: Array<{ wholePhoneNumbers: boolean }>;
              rules: Array<number | null>;
            };
          };
        }
      ).__ambrosHarness.reportRequests,
  );

async function goToSection(page: Page, label: string) {
  const nav = page.getByRole("navigation", { name: "Admin sections" });
  const item = nav.getByRole("button", { name: label, exact: true });
  if (!(await item.isVisible())) await page.getByRole("button", { name: "Menu" }).first().click();
  await item.click();
}

for (const width of [390, 1280]) {
  test.describe(`Rewards report at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    test("opens from the Overview and shows the numbers in plain words", async ({ page }) => {
      await page.goto(HARNESS);
      await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
      await page.getByRole("button", { name: /See the Rewards report/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Rewards report" })).toBeVisible();

      const stats = page.getByTestId("report-stats");
      await expect(stats).toContainText("12,480");
      await expect(stats).toContainText("7 accounts paused");
      await expect(stats).toContainText("4,215");
      await expect(stats).toContainText("1,824,350");
      await expect(page.getByText("1,250 of 5,000 scanned · 310 this week")).toBeVisible();
      await expect(page.getByText("12,400 scans · 3,110 members")).toBeVisible();
      await expect(page.getByText("2,380 entries · 911 members")).toBeVisible();
      await expect(page.getByText("Waiting to be drawn", { exact: true })).toBeVisible();
      await expect(page.locator("#report-scans li")).toHaveCount(5);
      await expect(page.getByTestId("report-empty")).toHaveCount(0);

      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await undersized(page, "main")).toEqual([]);
    });

    test("downloads the member list, with whole phone numbers only when asked", async ({
      page,
    }) => {
      await page.goto(`${HARNESS}?section=rewards_report`);
      const download = page.getByRole("button", { name: "Download the member list" });
      const before = await pageTop(download);
      await download.click();
      await expect(page.getByText(/last 4 digits only/)).toBeVisible();
      // The message appears under the button, in room kept for it: the button doesn't move (UI-07).
      expect(await pageTop(download)).toBe(before);

      await page.getByRole("switch", { name: "Include whole phone numbers" }).click();
      await download.click();
      await expect(page.getByText(/Keep the file somewhere safe/)).toBeVisible();
      expect((await reportRequests(page)).exports).toEqual([
        { wholePhoneNumbers: false },
        { wholePhoneNumbers: true },
      ]);

      // The hourly limit reads as the API's own words.
      for (let i = 0; i < 4; i += 1) {
        await download.click();
        await expect(download).toBeEnabled();
      }
      await expect(page.getByText(/5 times in the last hour/)).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await undersized(page, "#member-download")).toEqual([]);
    });

    test("shows honest zeros and one plain line when nobody has joined yet", async ({ page }) => {
      await page.goto(`${HARNESS}?section=rewards_report&report=empty`);
      await expect(page.getByTestId("report-empty")).toContainText("No members yet");
      await expect(page.getByTestId("report-stats")).toContainText("None paused");
      await expect(page.getByText("No promotions in the last 90 days.")).toBeVisible();
      await expect(page.getByText("No QR batches yet.")).toBeVisible();
      await expect(page.getByText("No prize drawings in the last 90 days.")).toBeVisible();
      await expect(page.getByTestId("report-daily-limit")).toContainText("Daily limit: none.");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("sets and clears the daily points limit on the Rewards shop", async ({ page }) => {
      await page.goto(HARNESS);
      await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
      await goToSection(page, "Rewards shop");
      await page.getByRole("button", { name: "Rules", exact: true }).click();
      await expect(page.getByLabel("Points a day")).toHaveValue("");

      const box = page.getByLabel("Points a day");
      await box.fill("abc");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText(/Type a whole number of points/)).toBeVisible();

      await box.fill("1,200");
      const save = page.getByRole("button", { name: "Save", exact: true });
      const before = await pageTop(save);
      await save.click();
      await expect(
        page.getByText("Saved. Members can now use up to 1,200 points a day."),
      ).toBeVisible();
      expect(await pageTop(save)).toBe(before);
      await expect(page.getByLabel("Points a day")).toHaveValue("1200");

      await box.fill("");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved. There's no daily limit now.")).toBeVisible();
      expect((await reportRequests(page)).rules).toEqual([1200, null]);

      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await undersized(page, "#daily-limit")).toEqual([]);
    });
  });
}
