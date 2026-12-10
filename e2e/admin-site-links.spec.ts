import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice F0 acceptance in a real browser: every content screen links to the public page it edits
// ("See it on the website", new tab, no opener), records link to their own page, and the Overview
// tiles carry the numbers from GET /admin/overview. The harness build sets
// VITE_AMBROS_SITE_URL and VITE_CURRENT_SITE_URL (playwright.admin.config.ts).

const HARNESS = "/e2e-harness.html";
const AMBROS = "https://ambros.e2e.invalid";
const CURRENT = "https://current.e2e.invalid";

async function open(page: Page, section: string, query = "") {
  await page.goto(`${HARNESS}?section=${section}${query}`);
  await page.waitForLoadState("networkidle");
}

/** A website link opens a new tab, without giving the public page a handle on the admin. */
async function expectSiteLink(link: Locator, href: string) {
  await expect(link).toHaveAttribute("href", href);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  const box = await link.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
}

function headerLink(page: Page) {
  return page.locator("[data-testid='page-header'] + [data-testid='open-on-site']");
}

test.describe("See it on the website", () => {
  const HEADERS: [section: string, href: string][] = [
    ["homepage", `${AMBROS}/`],
    ["brands", `${AMBROS}/brands`],
    ["history", `${AMBROS}/about`],
    ["leadership", `${AMBROS}/#leadership-heading`],
    ["events", `${AMBROS}/events`],
    ["branches", `${AMBROS}/oceania`],
    ["announcements", `${AMBROS}/`],
    ["contact_desks", `${AMBROS}/contact`],
    ["careers", `${AMBROS}/careers`],
    ["site_settings", `${AMBROS}/terms`],
    ["this_week", `${CURRENT}/events`],
    ["promotions", `${CURRENT}/`],
    ["rewards_shop", `${CURRENT}/rewards/shop`],
  ];

  for (const [section, href] of HEADERS) {
    test(`${section}: the header links to ${href}`, async ({ page }) => {
      await open(page, section);
      await expectSiteLink(headerLink(page), href);
      await expect(headerLink(page)).toContainText("See it on the website");
    });
  }

  test("screens with no public page have no website link", async ({ page }) => {
    for (const section of ["dashboard", "inquiries", "staff", "audit_logs", "rewards_qr"]) {
      await open(page, section);
      await expect(page.getByTestId("open-on-site")).toHaveCount(0);
    }
  });

  test("each record links to its own public page", async ({ page }) => {
    await open(page, "brands");
    await expectSiteLink(
      page
        .getByTestId("admin-brand-row-synthetic-island-sparkling-water-extra-long-seasonal-name")
        .getByTestId("open-on-site"),
      `${AMBROS}/brands/synthetic-island-sparkling-water-extra-long-seasonal-name`,
    );

    await open(page, "events");
    await expectSiteLink(
      page.locator("[data-testid^='initiative-row-']").first().getByTestId("open-on-site"),
      `${AMBROS}/community`,
    );
    await page.getByRole("tab", { name: /Curated Events/ }).click();
    await expectSiteLink(
      page.getByTestId("event-row-1").getByTestId("open-on-site"),
      `${AMBROS}/events/synthetic-harvest-festival`,
    );

    await open(page, "careers");
    await expectSiteLink(
      page.getByTestId("admin-job-row-synthetic-warehouse-associate").getByTestId("open-on-site"),
      `${AMBROS}/careers/synthetic-warehouse-associate/apply`,
    );

    await open(page, "promotions");
    await expectSiteLink(
      page.getByTestId("promotion-row").first().getByTestId("open-on-site"),
      `${CURRENT}/promos/synthetic-holiday-twelve-pack-drop`,
    );

    await open(page, "announcements");
    await expectSiteLink(
      page.locator("[data-testid^='announcement-row-']").first().getByTestId("open-on-site"),
      `${AMBROS}/`,
    );

    await open(page, "branches");
    await expectSiteLink(
      page.locator("form").getByTestId("open-on-site").first(),
      `${AMBROS}/oceania/guam`,
    );
  });
});

test.describe("Overview counts", () => {
  test("the Owner's tiles show the numbers from one overview request", async ({ page }) => {
    await open(page, "dashboard");
    await expect(page.getByTestId("inquiries-count")).toHaveText("1 new");
    await expect(page.getByTestId("applications-count")).toHaveText("1 new");
    await expect(page.getByTestId("rewards_pickup-count")).toHaveText("2 due today");
    await expect(page.getByTestId("announcements-count")).toHaveText("1 ending within a week");
    await expect(page.getByTestId("rewards_shop-count")).toHaveText("4 running low");
  });

  test("pickup-only staff see just their pickups due today", async ({ page }) => {
    await open(page, "dashboard", "&as=pickup");
    await expect(page.getByTestId("rewards_pickup-count")).toHaveText("2 due today");
    await expect(page.getByTestId("inquiries-count")).toHaveCount(0);
    await expect(page.getByTestId("rewards_shop-count")).toHaveCount(0);
  });
});
