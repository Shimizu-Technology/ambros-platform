import { expect, test } from "@playwright/test";

const title = "MicronesiaInternationalChampionshipCollectorsEdition2027";
const job = {
  id: 1,
  slug: "synthetic-role",
  title,
  employment_type: "full_time",
  branch: { id: 1, name: "Guam", slug: "guam", territory_code: "GU", timezone: "Pacific/Guam" },
  summary: "Synthetic opening.",
  application_pdf_url: "/api/v1/public/jobs/synthetic-role/application.pdf",
  effective_fields: [],
};
const responses: Record<string, unknown> = {
  site_settings: { site_settings: {} },
  branches: { branches: [] },
  contact_desks: { contact_desks: [] },
  brand_categories: { brand_categories: [] },
  "brands/synthetic-tea": {
    brand: {
      id: 1,
      slug: "synthetic-tea",
      name: title,
      category_slug: "non-alcoholic",
      category_name: "Non-Alcoholic Beverages",
      territory_slugs: [],
      service_market_ids: [],
    },
  },
  jobs: { jobs: [job], departments: [], platform_mode: "preview" },
  "jobs/synthetic-role": {
    job,
    platform_mode: "preview",
    applicant_privacy_notice: "Synthetic notice.",
  },
  community_initiatives: { community_initiatives: [] },
  events: {
    events: [
      {
        id: 1,
        slug: "synthetic-event",
        title,
        starts_at: "2030-01-01T00:00:00Z",
        ends_at: null,
        timezone: "Pacific/Guam",
        age_gate_21: false,
        site_scope: "ambros",
      },
    ],
  },
};

test("long names fit on mobile and application controls remain accessible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/public/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/public/".length);
    return route.fulfill({ json: responses[path] ?? { announcements: [] } });
  });

  for (const path of [
    "/brands/synthetic-tea",
    "/careers",
    "/events",
    "/careers/synthetic-role/apply",
  ]) {
    await page.goto(path);
    const heading = page.getByRole("heading", { name: new RegExp("^" + title, "i") });
    await expect(heading).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect.soft(overflow, path).toBeLessThanOrEqual(0);
    expect
      .soft(await heading.evaluate((el) => el.scrollWidth - el.clientWidth), path)
      .toBeLessThanOrEqual(0);
  }

  const download = page.getByRole("link", { name: /download the PDF application/i });
  expect
    .soft(await download.evaluate((el) => el.getBoundingClientRect().height))
    .toBeGreaterThanOrEqual(44);

  const ratios = await page.locator("#applicant-address").evaluate((input) => {
    const style = getComputedStyle(input);
    // Paint over each paper so translucent borders also get measured as rendered.
    const ctx = document.createElement("canvas").getContext("2d")!;
    if (parseFloat(style.borderTopWidth) === 0) throw new Error("Missing address border");
    function luminance(color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (channel) => {
        const c = channel / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return ["--paper", "--paper-2"].map((token) => {
      const paper = luminance(style.getPropertyValue(token));
      const border = luminance(style.borderTopColor);
      return (paper + 0.05) / (border + 0.05);
    });
  });
  expect(Math.min(...ratios)).toBeGreaterThanOrEqual(3);
});
