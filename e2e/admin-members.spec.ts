import { expect, test, type Page } from "@playwright/test";

// Slice M1 in a real browser, at 390px (a phone) and 1280px (a desktop): staff open Members from
// the Rewards part of the sidebar, look a member up by member code, and see their points, points
// history and pickups; a pickup opens in the Rewards shop's Pickups list, filtered to it. Every
// target is 44px or more and nothing scrolls sideways. Synthetic harness data only.

const HARNESS = "/e2e-harness.html";
const LABEL = "Phone number, member code or pickup code";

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

async function lookUp(page: Page, text: string) {
  await page.getByLabel(LABEL).fill(text);
  await page.getByRole("button", { name: "Look up" }).click();
}

for (const width of [390, 1280]) {
  test.describe(`Members at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    test("looks a member up by member code, then shows points, history and pickups", async ({
      page,
    }) => {
      await page.goto(HARNESS);
      // The shell has signed in before the sidebar is checked.
      await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
      await goToSection(page, "Members");
      await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
      expect(page.url()).toContain("section=members");

      await lookUp(page, "cgr-synth00q7z");
      const detail = page.getByTestId("member-detail");
      await expect(detail.getByRole("heading", { name: "CGR-•••••Q7Z" })).toBeVisible();
      await expect(detail.getByText(/Member since Nov 2026/)).toBeVisible();
      await expect(page.getByTestId("member-balance")).toHaveText("340 points");
      // The box is cleared, and nothing typed is in the address.
      await expect(page.getByLabel(LABEL)).toHaveValue("");
      expect(page.url().toUpperCase()).not.toContain("SYNTH00Q7Z");

      await expect(page.getByTestId("member-points")).toContainText("Earned from QR cards");
      await expect(page.getByTestId("member-points")).toContainText("+540");

      await detail.getByRole("tab", { name: "History" }).click();
      const history = page.getByTestId("member-history");
      await expect(history.getByRole("listitem")).toHaveCount(5);
      await expect(history).toContainText("Booked Synthetic Trucker Hat for pickup");
      await page.getByRole("button", { name: "Show more" }).click();
      await expect(history.getByRole("listitem")).toHaveCount(8);
      await expect(history).toContainText("Scanned a Synthetic Cider card");
      await expect(history).toContainText("Card batch: Synthetic Cider launch cards");

      await detail.getByRole("tab", { name: "Pickups" }).click();
      const pickups = page.getByTestId("member-pickups");
      await expect(pickups.locator(":scope > li")).toHaveCount(3);
      await expect(pickups).toContainText("Cancelled");
      await expect(pickups).toContainText("by the member");

      expect(await undersized(page, '[data-testid="members-view"]')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      // Slice N2: texts and email, read-only, with the consent record and no contact details.
      await detail.getByRole("tab", { name: "Texts and email" }).click();
      const consent = page.getByTestId("member-consent");
      await expect(consent).toContainText("Marketing texts");
      await expect(consent).toContainText("Off: this contact unsubscribed");
      await expect(consent).toContainText("On file, not confirmed yet");
      const record = page.getByTestId("member-consent-history");
      await expect(record.getByRole("listitem")).toHaveCount(3);
      await expect(record).toContainText("Marketing emails off · Unsubscribe link");
      await expect(record).toContainText("Wording sms-signup-2026-12-11");
      await expect(page.getByTestId("member-detail").getByRole("switch")).toHaveCount(0);
      expect(await undersized(page, '[data-testid="members-view"]')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      await detail.getByRole("tab", { name: "Pickups" }).click();
      // The pickup opens in the Rewards shop's Pickups list, filtered to it.
      await pickups.getByRole("button", { name: "Open pickup CG-HAT234 in Pickups" }).click();
      const list = page.getByTestId("reward-redemptions-panel");
      await expect(list).toBeVisible();
      await expect(list).toContainText("CG-HAT234");
      await expect(list).not.toContainText("CG-HAT892");
    });

    test("says plainly when no member is found, and asks for a whole code", async ({ page }) => {
      await page.goto(`${HARNESS}?section=members`);
      await lookUp(page, "CGR-ZZZZZZZZZZ");
      await expect(page.getByTestId("member-not-found")).toHaveText(
        /No member found\. Check the number or code and try again\./,
      );
      await expect(page.getByTestId("member-detail")).toHaveCount(0);

      await lookUp(page, "Q7Z");
      await expect(page.getByText(/Type the whole phone number, a member code/)).toBeVisible();

      // A pickup code finds its member too.
      await lookUp(page, "CG-HAT892");
      await expect(page.getByTestId("member-balance")).toHaveText("340 points");
    });

    test("staff who can only look members up get no Pickups link", async ({ page }) => {
      await page.goto(`${HARNESS}?section=members&as=members`);
      await lookUp(page, "CGR-SYNTH00Q7Z");
      await page.getByTestId("member-detail").getByRole("tab", { name: "Pickups" }).click();
      await expect(page.getByTestId("member-pickups")).toBeVisible();
      await expect(page.getByRole("button", { name: /Open pickup/ })).toHaveCount(0);
      // Slice M2: and no buttons to change the member.
      await expect(page.getByTestId("member-actions")).toHaveCount(0);
    });

    // Slice M2: change points (with a review step), pause and unpause, then close the account.
    test("changes points, pauses, unpauses and closes, each after a confirm", async ({ page }) => {
      await page.goto(`${HARNESS}?section=members`);
      await lookUp(page, "CGR-SYNTH00Q7Z");
      await expect(page.getByTestId("member-balance")).toHaveText("340 points");

      await page.getByRole("button", { name: "Change points" }).click();
      const pointsDialog = page.getByTestId("change-points-dialog");
      await pointsDialog.getByRole("radio", { name: "Add points" }).click();
      await pointsDialog.getByTestId("points-amount").fill("25");
      await pointsDialog.getByTestId("points-reason").selectOption("scan_failed");
      await pointsDialog.getByTestId("points-note").fill("Card would not scan at the store");
      expect(await undersized(page, '[data-testid="change-points-dialog"]')).toEqual([]);
      await pointsDialog.getByRole("button", { name: "Review" }).click();
      await expect(page.getByTestId("change-points-review")).toContainText(
        "Add 25 points (scan failed). They’ll have 365 points.",
      );
      await pointsDialog.getByRole("button", { name: "Save change" }).click();
      await expect(page.getByTestId("member-saved")).toContainText("Added 25 points");
      await expect(page.getByTestId("member-balance")).toHaveText("365 points");
      await page.getByTestId("member-detail").getByRole("tab", { name: "History" }).click();
      await expect(page.getByTestId("member-history")).toContainText(
        "Adjusted by Current Guam: scan failed",
      );

      await page.getByRole("button", { name: "Pause account" }).click();
      const pause = page.getByRole("alertdialog");
      await pause.getByTestId("pause-reason").fill("Card farming reported at a store");
      await expect(pause).toContainText("Also cancel their 2 waiting pickups");
      expect(await undersized(page, '[role="alertdialog"]')).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await pause.getByRole("button", { name: "Pause account" }).click();
      await expect(page.getByTestId("member-paused")).toContainText("Card farming reported");

      await page.getByRole("button", { name: "Unpause account" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Unpause account" }).click();
      await expect(page.getByTestId("member-paused")).toHaveCount(0);
      expect(await undersized(page, '[data-testid="members-view"]')).toEqual([]);

      await page.getByRole("button", { name: "Close account" }).click();
      const close = page.getByRole("alertdialog");
      await expect(close).toContainText("removes their phone number and email for good");
      await close.getByRole("button", { name: "Close account" }).click();
      await expect(page.getByTestId("member-not-found")).toContainText("Account closed.");
      await expect(page.getByTestId("member-detail")).toHaveCount(0);
    });
  });
}
