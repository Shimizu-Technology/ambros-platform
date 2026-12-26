import { expect, test, type Page } from "@playwright/test";

// Admin UX 1b: the Terms and Privacy pages render the formatting staff set in the admin's editor.
// Before, the live Terms page printed "# Terms of Use" with a literal "#". Locally the public API
// is stubbed with the seeded wording; with E2E_BASE_URL set, the same checks run against the live
// site and its real API.

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());

const TERMS = [
  "# Terms of Use",
  "",
  "These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.",
  "",
  "## Responsible Beverage Marketing (21+)",
  "",
  "Beverage alcohol content is intended strictly for adults aged 21 and older. See [our careers](/careers) and [the code](https://example.com/code).",
  "",
  "- Synthetic first point",
  "- Synthetic second point",
  "",
  "Do not [click](javascript:alert(1)) <b>raw</b> tags.",
].join("\n");

const PRIVACY = "# Privacy Policy\n\n## Age Verification Cookies\n\nA host-only cookie (`cg_age`).";

async function stubApi(page: Page) {
  await page.route("**/api/v1/public/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/site_settings")
      ? {
          site_settings: {
            age_gate_copy_version: 1,
            hero_eyebrow: "Ambros Inc.",
            hero_headline: "Synthetic headline.",
            hero_subheadline: "Synthetic subheadline.",
            hero_then_label: "Then",
            hero_now_label: "Now",
            hero_then_media: null,
            hero_now_media: null,
            hero_mosaic: null,
            responsible_drinking_notice: "21+ · Enjoy responsibly",
            current_guam_bridge_copy: "Synthetic bridge copy.",
            terms_markdown: TERMS,
            privacy_markdown: PRIVACY,
            applicant_privacy_notice: "Synthetic applicant notice with **bold** words.",
            // 20:00 UTC on Dec 3 is already Dec 4 in Guam.
            terms_updated_at: "2026-12-03T20:00:00Z",
            privacy_updated_at: "2026-12-01T00:00:00Z",
            applicant_privacy_notice_updated_at: "2026-12-09T00:00:00Z",
            footer_greeting: "Håfa adai.",
          },
        }
      : path.endsWith("/branches")
        ? { branches: [] }
        : path.endsWith("/jobs")
          ? { jobs: [], departments: [], platform_mode: "preview" }
          : { announcements: [] };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

test.describe("Legal pages show formatting, never markdown symbols", () => {
  test("the Terms page shows headings, not a literal #", async ({ page }) => {
    if (!IS_LIVE_ENV) await stubApi(page);
    await page.goto("/terms");
    const body = page.getByTestId("terms-body");
    await expect(body.getByRole("heading", { level: 2, name: "Terms of Use" })).toBeVisible();
    await expect(body.getByRole("heading", { level: 3 }).first()).toBeVisible();
    await expect(body).not.toContainText("#");
    await expect(body).not.toContainText("**");
    if (!IS_LIVE_ENV) {
      await expect(page.getByTestId("terms-updated")).toHaveText("Last updated December 4, 2026.");
    }
  });

  test("links are safe and raw HTML never renders", async ({ page }) => {
    test.skip(IS_LIVE_ENV, "Uses stubbed text with an unsafe link and raw tags.");
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await stubApi(page);
    await page.goto("/terms");
    const body = page.getByTestId("terms-body");
    await expect(body.locator("li")).toHaveCount(2);
    await expect(body.getByRole("link", { name: "our careers" })).toHaveAttribute(
      "href",
      "/careers",
    );
    const external = body.getByRole("link", { name: "the code" });
    await expect(external).toHaveAttribute("target", "_blank");
    await expect(external).toHaveAttribute("rel", "noopener noreferrer");
    await expect(body.getByRole("link", { name: "click" })).toHaveCount(0);
    await expect(body.locator("b")).toHaveCount(0);
    await body.getByText("click").click();
    expect(dialogs).toEqual([]);
  });

  test("the Privacy page and careers notice render formatting too", async ({ page }) => {
    test.skip(IS_LIVE_ENV, "Uses stubbed text.");
    await stubApi(page);
    await page.goto("/privacy");
    const body = page.getByTestId("privacy-body");
    await expect(
      body.getByRole("heading", { level: 3, name: "Age Verification Cookies" }),
    ).toBeVisible();
    await expect(body).not.toContainText("#");
    await expect(body).not.toContainText("`");
    await expect(page.getByText("12 months after the latest applicable date")).toBeVisible();
    // The newer of the privacy policy and the applicant notice.
    await expect(page.getByTestId("privacy-updated")).toHaveText("Last updated December 9, 2026.");
    await page.goto("/careers");
    const notice = page.getByTestId("careers-applicant-notice");
    await expect(notice.locator("strong")).toHaveText("bold");
    await expect(notice).not.toContainText("**");
  });
});
