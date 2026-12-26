import { expect, test, type Page } from "@playwright/test";

// Slice C1-HR, the public half of "edit a job with pay and a closing date, then see it on the
// apply page": the job as the API returns it after the admin edit in e2e/admin-careers.spec.ts
// (same duties, requirements, pay and last day) shows on /careers/:slug/apply at a phone and a
// desktop width, with the duties one per line. The public API is stubbed with synthetic data.
// Run with E2E_WEBKIT=1 for WebKit too.

const SLUG = "synthetic-warehouse-associate";
const PAY = "$15 to $18 an hour";
// "Last day to apply: 2027-01-31" saved in the admin is 11:59:59 pm that day in Guam.
const CLOSES_AT = "2027-01-31T13:59:59.000Z";

const JOB = {
  id: 1,
  slug: SLUG,
  title: "Synthetic Warehouse Associate and Forklift Operator (Night Shift)",
  department: "Warehouse & Logistics",
  employment_type: "full_time",
  location_label: "Synthetic Industrial Park, Guam",
  summary: "You need a valid driver’s license and must be able to lift 50 lb.",
  responsibilities: "Load trucks.\nCount stock.",
  qualifications: "Can lift 50 lb.",
  compensation_note: PAY,
  published_at: "2026-12-08T00:00:00Z",
  closes_at: CLOSES_AT,
  application_pdf_url: `/api/v1/public/jobs/${SLUG}/application.pdf`,
  has_external_pdf: false,
  branch: {
    id: 1,
    slug: "guam",
    name: "Guam Branch",
    territory_code: "GU",
    timezone: "Pacific/Guam",
  },
  effective_fields: [
    { key: "work_weekends", label: "Can you work weekends?", field_type: "yes_no", required: true },
  ],
};

async function stubApi(page: Page) {
  await page.route("**/api/v1/public/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith(`/jobs/${SLUG}`)
      ? {
          job: JOB,
          applicant_privacy_notice: "Synthetic applicant notice.",
          privacy_notice_version: "2026-12-v1",
          platform_mode: "preview",
        }
      : path.endsWith("/site_settings")
        ? {
            site_settings: {
              footer_greeting: "Håfa adai.",
              applicant_privacy_notice: "Synthetic notice.",
            },
          }
        : path.endsWith("/jobs")
          ? { jobs: [JOB], departments: [], platform_mode: "preview" }
          : path.endsWith("/branches")
            ? { branches: [] }
            : { announcements: [] };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

for (const width of [390, 1280]) {
  test(`the apply page shows the duties, requirements, pay and last day staff set at ${width}px`, async ({
    page,
  }) => {
    test.skip(Boolean(process.env.E2E_BASE_URL?.trim()), "Uses a stubbed job.");
    await page.setViewportSize({ width, height: 900 });
    await stubApi(page);
    await page.goto("/careers");
    await expect(page.getByTestId(`job-card-${SLUG}`)).toContainText(JOB.summary);
    await page.goto(`/careers/${SLUG}/apply`);
    await expect(page.getByText(JOB.summary)).toBeVisible();

    await expect(page.getByRole("heading", { name: "About this role" })).toBeVisible();
    const duties = page.getByText("Load trucks.");
    await expect(duties).toBeVisible();
    // One duty per line, as typed in the admin.
    // Count rendered lines from the text's own boxes: line-height can be "normal" (NaN to parse).
    const lines = () =>
      duties.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tops = new Set(
          Array.from(range.getClientRects())
            .filter((r) => r.width > 0)
            .map((r) => Math.round(r.top)),
        );
        return tops.size;
      });
    await expect.poll(lines).toBe(2);
    await expect(page.getByText("Can lift 50 lb.")).toBeVisible();
    await expect(page.getByTestId("job-pay")).toHaveText(PAY);
    await expect(page.getByTestId("job-closes")).toHaveText("Apply by January 31, 2027");

    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    // Linux has no San Francisco, so CI's fallback system font is wider than a Mac's (a one-line
    // button once ran 23px off a 390px screen there). Check again in a wide font.
    await page.addStyleTag({
      content: "* { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }",
    });
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
}
