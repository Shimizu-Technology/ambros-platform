import { expect, test, type Page } from "@playwright/test";

// Slices SI1 and O1 in a real browser, on the synthetic harness API: the sign-in screens in plain
// words with 44px buttons, the first-visit welcome and help line, and the Overview's "Needs you
// now" row and its failure notice. Checked at phone width (390px) and on a laptop.

const HARNESS = "/e2e-harness.html";
const DEVELOPER_WORDS = /MFA|TOTP|Clerk|Multi-factor|Super Admin|Access Denied|session token/i;

async function noSidewaysScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(wide).toBe(false);
}

/** Every visible button is at least 44px tall. */
async function buttonsAreTall(page: Page) {
  const short = await page.evaluate(() =>
    [...document.querySelectorAll("main button")]
      .filter((b) => (b as HTMLElement).offsetParent !== null)
      .map((b) => ({ text: b.textContent?.trim(), h: b.getBoundingClientRect().height }))
      .filter((b) => b.h < 44),
  );
  expect(short).toEqual([]);
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    test("wrong email: names the address used and says to use the invited one", async ({
      page,
    }) => {
      await page.goto(`${HARNESS}?gate=denied`);
      await expect(
        page.getByRole("heading", { level: 1, name: "This email isn't on the staff list" }),
      ).toBeVisible();
      await expect(page.getByTestId("auth-state-message")).toContainText(
        "You're signed in as owner@example.test. Your invite was sent to a different address.",
      );
      await expect(page.locator("body")).not.toContainText(DEVELOPER_WORDS);
      await buttonsAreTall(page);
      await noSidewaysScroll(page);
    });

    test("a very long email wraps inside the card and is shown once", async ({ page }) => {
      const email =
        "a.very.long.personal.address.that.keeps.going.and.going.for.testing@an-unusually-long-mail-domain.example.test";
      await page.goto(`${HARNESS}?gate=denied&email=${encodeURIComponent(email)}`);
      const message = page.getByTestId("auth-state-message");
      await expect(message).toContainText(email);
      await expect(page.getByTestId("auth-state-email")).toHaveCount(0);
      expect((await page.locator("body").innerText()).split(email).length).toBe(2);
      // The address stays inside the card instead of pushing it sideways.
      const fits = await message.evaluate((el) => {
        const card = el.closest("main > div")!.getBoundingClientRect();
        const strong = el.querySelector("strong")!.getBoundingClientRect();
        return strong.right <= card.right + 0.5;
      });
      expect(fits).toBe(true);
      await noSidewaysScroll(page);
    });

    test("two-step sign-in: plain steps and buttons", async ({ page }) => {
      await page.goto(`${HARNESS}?gate=mfa`);
      await expect(
        page.getByRole("heading", { level: 1, name: "Set up two-step sign-in" }),
      ).toBeVisible();
      // The harness has no Clerk, so there's no setup button to open; the rest is all here.
      await expect(page.getByRole("button", { name: "Set up two-step sign-in" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "I've set it up" })).toBeVisible();
      await expect(page.getByText("Choose Authenticator app")).toBeVisible();
      await expect(page.locator("body")).not.toContainText(DEVELOPER_WORDS);
      await buttonsAreTall(page);
      await noSidewaysScroll(page);
    });

    test("ended sign-in: one plain sentence and a way back in", async ({ page }) => {
      await page.goto(`${HARNESS}?gate=ended`);
      await expect(
        page.getByRole("heading", { level: 1, name: "Your sign-in has ended" }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
      await expect(page.locator("body")).not.toContainText(DEVELOPER_WORDS);
      await buttonsAreTall(page);
      await noSidewaysScroll(page);
    });

    test("first visit: a welcome card that closes, and a help line in the menu", async ({
      page,
    }) => {
      await page.goto(`${HARNESS}?section=dashboard&welcome=1`);
      const card = page.getByTestId("welcome-card");
      await expect(card.getByRole("heading", { name: "Welcome, Synthetic" })).toBeVisible();
      await expect(card).toContainText("Questions? Ask Synthetic Second Owner.");
      await card.getByRole("button", { name: "Got it" }).click();
      await expect(card).toHaveCount(0);
      // Closing the card is what tells the server it was seen.
      expect(await page.evaluate(() => window.__ambrosHarness?.welcomeSeen)).toBe(1);

      if (width < 1024) await page.getByRole("button", { name: "Menu", exact: true }).click();
      const help = page.getByTestId("help-contact").filter({ visible: true });
      await expect(help).toContainText("Need help? Ask Synthetic Second Owner");
      await expect(help.getByRole("link")).toHaveAttribute(
        "href",
        "mailto:second-owner@example.test",
      );
      await noSidewaysScroll(page);
    });

    test("Needs you now: urgent work first, each line opens the screen that fixes it", async ({
      page,
    }) => {
      await page.goto(`${HARNESS}?section=dashboard`);
      const row = page.getByTestId("needs-you-now");
      await expect(row.getByRole("button")).toHaveText([
        "2 pickups due today",
        "1 inquiry given to you",
        "1 new inquiry nobody has picked up",
        "1 new job application",
        "3 photos to clear for the live site",
        "2 HåfaPass events to review",
        "4 prizes running low",
        "1 announcement ending within a week",
        "1 invited person hasn't signed in yet",
      ]);
      await buttonsAreTall(page);
      await noSidewaysScroll(page);

      await row.getByRole("button", { name: "1 inquiry given to you" }).click();
      await expect(page.locator("h1")).toHaveText("Inquiries");
      await expect(page).toHaveURL(/inq_tab=mine/);
    });

    test("says so when the numbers don't load, and the tiles still work", async ({ page }) => {
      await page.goto(`${HARNESS}?section=dashboard&overview=failed`);
      await expect(page.getByTestId("counts-failed")).toContainText(
        "We couldn't load today's numbers",
      );
      await expect(page.getByTestId("needs-you-now")).toHaveCount(0);
      await page.getByRole("button", { name: /^Post an announcement/ }).click();
      await expect(page.locator("h1")).toHaveText("Announcements");
    });
  });
}
