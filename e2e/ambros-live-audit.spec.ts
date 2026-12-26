import { expect, test, type Page } from "@playwright/test";

// p1.15: the two blockers from the Phase 1 live audit (issue #42). Hermetic: the public API
// is stubbed with synthetic data, so these run against the local preview build only.

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());

const NOTICE = {
  id: 1,
  title: "Synthetic holiday hours",
  body: "Synthetic warehouse cutoffs change for the holiday week across all four island companies.",
  cta_label: "View hours",
  cta_url: "/oceania/guam-hq",
  branch_id: null,
  branch_slug: null,
  branch_name: null,
  timezone: "Pacific/Guam",
  starts_at: "2026-01-01T00:00:00Z",
  ends_at: null,
};

const JOB = {
  id: 7,
  slug: "synthetic-warehouse-associate",
  title: "Synthetic Warehouse Associate",
  department: "Warehouse",
  employment_type: "full_time",
  location_label: "Harmon Industrial Park, Guam",
  summary: "Synthetic job fixture.",
  responsibilities: "Synthetic responsibilities.",
  qualifications: "Synthetic qualifications.",
  compensation_note: null,
  published_at: "2026-12-01T00:00:00Z",
  closes_at: null,
  application_pdf_url: "/api/v1/public/jobs/synthetic-warehouse-associate/application.pdf",
  has_external_pdf: false,
  branch: {
    id: 1,
    slug: "guam-hq",
    name: "Synthetic Guam",
    territory_code: "GU",
    timezone: "Pacific/Guam",
  },
  effective_fields: [
    {
      key: "valid_drivers_license",
      label: "Do you have a valid driver's license?",
      field_type: "yes_no",
      required: true,
      section: "Eligibility",
    },
  ],
};

async function installRoutes(
  page: Page,
  posted: string[],
  { announcementsReady }: { announcementsReady?: Promise<void> } = {},
) {
  await page.route("**/api/v1/public/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      posted.push(path);
      return route.fulfill({ status: 500, body: "{}" });
    }
    // Hold the island notice back until the test releases it (it arrives after mount).
    if (path.endsWith("/announcements") && announcementsReady) await announcementsReady;
    const body = path.endsWith(`/jobs/${JOB.slug}`)
      ? { job: JOB, applicant_privacy_notice: "Synthetic notice.", platform_mode: "preview" }
      : path.endsWith("/announcements")
        ? { announcements: [NOTICE] }
        : path.endsWith("/site_settings")
          ? { site_settings: { hero_mosaic: { target: null, tiles: [] } } }
          : path.endsWith("/contact_desks")
            ? { contact_desks: [] }
            : path.endsWith("/history_milestones")
              ? { history_milestones: [] }
              : path.endsWith("/leadership_profiles")
                ? { leadership_profiles: [] }
                : path.endsWith("/jobs")
                  ? { jobs: [], departments: [], platform_mode: "preview" }
                  : path.endsWith("/branches")
                    ? { branches: [] }
                    : path.endsWith("/community_initiatives")
                      ? { community_initiatives: [] }
                      : { events: [] };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

/** The drawer starts at the header's real bottom edge and its first item takes the tap. */
async function expectMenuBelowHeader(page: Page) {
  const menu = page.getByTestId("mobile-menu");
  await expect(menu).toBeVisible();
  // Let the 200ms slide-in finish before measuring.
  await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const header = document.querySelector("header[data-header]")!.getBoundingClientRect();
        const drawer = document
          .querySelector('[data-testid="mobile-menu"]')!
          .getBoundingClientRect();
        return Math.abs(drawer.top - header.bottom);
      }),
    )
    .toBeLessThanOrEqual(1);
  const first = menu.getByRole("link", { name: /Our story/ });
  const hit = await first.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { covered: !(top && el.contains(top)), height: box.height };
  });
  expect(hit.covered).toBe(false);
  expect(hit.height).toBeGreaterThanOrEqual(44);
  return first;
}

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test.describe("Phase 1 live-audit blockers (p1.15)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic blocker checks run against the local build only.");

  test("the menu's first item is tappable at 390px while the island notice shows", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await installRoutes(page, []);
    await page.goto(`${baseURL}/careers`, { waitUntil: "load" });

    const notice = page.getByTestId("live-announcement-banner");
    await expect(notice).toBeVisible();

    await page.getByRole("button", { name: "Open navigation menu" }).tap();
    const first = await expectMenuBelowHeader(page);

    await first.tap();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "From a tin shack in 1949 to four island companies.",
    );
    await context.close();
  });

  test("the menu follows the header when the island notice arrives after it opened", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    let release: () => void = () => {};
    const announcementsReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    await installRoutes(page, [], { announcementsReady });
    await page.goto(`${baseURL}/careers`, { waitUntil: "load" });
    await expect(page.getByTestId("live-announcement-banner")).toHaveCount(0);

    await page.getByRole("button", { name: "Open navigation menu" }).tap();
    await expectMenuBelowHeader(page);
    const before = await page
      .getByTestId("mobile-menu")
      .evaluate((el) => el.getBoundingClientRect().top);

    release();
    await expect(page.getByTestId("live-announcement-banner")).toBeVisible();
    const first = await expectMenuBelowHeader(page);
    const after = await page
      .getByTestId("mobile-menu")
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(after).toBeGreaterThan(before);

    await first.tap();
    await expect(page).toHaveURL(/\/about$/);
    await context.close();
  });

  test("the menu follows the header when the island notice is dismissed while it is open", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await installRoutes(page, []);
    await page.goto(`${baseURL}/careers`, { waitUntil: "load" });
    await expect(page.getByTestId("live-announcement-banner")).toBeVisible();

    await page.getByRole("button", { name: "Open navigation menu" }).tap();
    await expectMenuBelowHeader(page);
    const before = await page
      .getByTestId("mobile-menu")
      .evaluate((el) => el.getBoundingClientRect().top);

    await page.getByRole("button", { name: "Dismiss announcement" }).tap();
    await expect(page.getByTestId("live-announcement-banner")).toHaveCount(0);
    await expect(page.getByTestId("mobile-menu")).toBeVisible();
    const first = await expectMenuBelowHeader(page);
    const after = await page
      .getByTestId("mobile-menu")
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(after).toBeLessThan(before);

    await first.tap();
    await expect(page).toHaveURL(/\/about$/);
    await context.close();
  });

  test("an incomplete application shows inline errors and focuses the first invalid field", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const posted: string[] = [];
    await installRoutes(page, posted);
    await page.goto(`${baseURL}/careers/${JOB.slug}/apply`, { waitUntil: "load" });

    await page.getByLabel("Email address").fill("candidate@example.test");
    const submit = page.getByRole("button", { name: "Submit application" });
    const submitBoxBefore = await submit.boundingBox();
    await submit.click();

    const name = page.getByLabel("Full name");
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#applicant-full-name-error")).toBeVisible();
    await expect(page.getByLabel("Phone number")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Email address")).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Choose Yes or No.")).toBeVisible();
    await expect(page.locator("#applicant-consent-error")).toBeVisible();

    // The first invalid field is on screen (focus brought it into view).
    const nameBox = await name.boundingBox();
    expect(nameBox!.y).toBeGreaterThanOrEqual(0);
    expect(nameBox!.y + nameBox!.height).toBeLessThanOrEqual(844);

    // The summary sits right below the submit button; its space was reserved, so the button
    // did not grow or move relative to the form when the summary appeared.
    const summary = page.getByTestId("application-submit-error");
    await expect(summary).toContainText("Check these 4 fields above");
    const submitBoxAfter = await submit.boundingBox();
    const summaryBox = await summary.boundingBox();
    expect(summaryBox!.y).toBeGreaterThan(submitBoxAfter!.y);
    expect(submitBoxAfter!.height).toBe(submitBoxBefore!.height);

    await summary.getByRole("button", { name: "Phone number" }).click();
    await expect(page.getByLabel("Phone number")).toBeFocused();

    expect(posted).toEqual([]);
    await context.close();
  });
});
