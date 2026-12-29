import { expect, test, type Locator } from "@playwright/test";

const title = "MicronesiaInternationalChampionshipCollectorsEdition2027";
const job = {
  id: 1,
  slug: "synthetic-role",
  title,
  employment_type: "full_time",
  branch: { id: 1, name: "Guam", slug: "guam", territory_code: "GU", timezone: "Pacific/Guam" },
  summary: "Synthetic opening.",
  application_pdf_url: "/api/v1/public/jobs/synthetic-role/application.pdf",
  qualifications:
    "High school diploma; Valid driver’s license; Lift 50 lb and work weeknights and weekends",
  responsibilities: "Prepare outgoing deliveries.",
  location_label: "Sample location",
  effective_fields: [
    {
      key: "shift",
      field_type: "select",
      required: true,
      label: "Preferred shift",
      options: ["Morning", "Evening"],
    },
    {
      key: "experience",
      field_type: "textarea",
      label: "Experience",
      help_text: "Describe your past roles.",
    },
  ],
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
  jobs: {
    jobs: [job],
    departments: ["Operations Division", "Marketing Division", "Beverage Division"],
    platform_mode: "preview",
  },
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

test.beforeEach(async ({ page }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL?.trim()), "Uses synthetic API responses.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/public/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/public/".length);
    return route.fulfill({ json: responses[path] ?? { announcements: [] } });
  });
});

async function expectGap(before: Locator) {
  const gap = await before.evaluate(
    (el) => el.nextElementSibling!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
  );
  expect(gap).toBeGreaterThanOrEqual(8);
  expect(gap).toBeLessThanOrEqual(12);
}

test("a long division list keeps paging controls and a fade", async ({ page }) => {
  await page.route("**/api/v1/public/jobs*", (route) =>
    route.fulfill({
      json: {
        jobs: [job],
        departments: Array.from({ length: 8 }, (_, i) => `Division ${i + 1}`),
        platform_mode: "preview",
      },
    }),
  );
  await page.goto("/careers");
  const row = page.getByRole("group", { name: "Filter open positions by division" });
  await expect(row).toHaveCSS("flex-wrap", "nowrap");
  await expect(row).toHaveCSS("mask-image", /6px/);
  await page
    .getByRole("button", { name: "Filter open positions by division: scroll right" })
    .click();
  await expect(row).toHaveAttribute("data-fade-start", "true");
});

for (const width of [320, 390, 768, 1280, 1536]) {
  test("short form filters fit without swiping at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/careers", "/contact"]) {
      await page.goto(path);
      const rows = page.locator("main [data-chip-row]");
      await expect(rows).toHaveCount(path === "/careers" ? 2 : 1);
      await page.evaluate(() => document.fonts.ready);
      for (const row of await rows.all()) {
        const clipped = await row.evaluate((el) => {
          const bounds = el.getBoundingClientRect();
          return Array.from(el.children)
            .filter((child) => {
              const box = child.getBoundingClientRect();
              return (
                box.height < 44 ||
                box.left < Math.max(0, bounds.left) - 1 ||
                box.right > Math.min(innerWidth, bounds.right) + 1
              );
            })
            .map((child) => child.textContent);
        });
        expect(clipped, path).toEqual([]);
      }
      if (path === "/contact" && width <= 390) {
        const lines = await rows.evaluate(
          (el) => new Set(Array.from(el.children, (chip) => chip.getBoundingClientRect().top)).size,
        );
        expect(lines).toBeLessThanOrEqual(3);
      }
      await expect(page.locator("main .chip-row-scroll")).toHaveCount(0);
    }
  });

  test("headings, job requirements and native selectors at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/careers", "/careers/synthetic-role/apply", "/contact"]) {
      await page.goto(path);
      const heading = page.locator(".page-band h1");
      await expect(heading).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const gaps = await heading.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return [
          box.top - el.previousElementSibling!.getBoundingClientRect().bottom,
          el.nextElementSibling!.getBoundingClientRect().top - box.bottom,
        ];
      });
      expect(gaps, path).toEqual([16, 16]);
      if (path === "/careers") {
        const requirements = page.getByRole("list", { name: "Qualifications" });
        await expect(requirements.getByRole("listitem")).toHaveText([
          "High school diploma",
          "Valid driver’s license",
          "Lift 50 lb and work weeknights and weekends",
        ]);
        const apply = page.getByRole("link", { name: "Apply online" });
        const box = (await requirements.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual((await apply.boundingBox())!.y);
      } else {
        const control = page.getByRole("combobox", {
          name: path === "/contact" ? /Island company/i : /Preferred shift/i,
        });
        await expect(control).toHaveCSS("appearance", "none");
        const height = path === "/contact" ? 48 : 44;
        await expect(control).toHaveCSS("height", height + "px");
        expect((await control.boundingBox())!.height).toBe(height);
        await expect(page.locator("form")).toContainText("Don’t submit this form");
        if (path === "/contact") {
          await expectGap(page.getByText("Looking for careers?"));
          await expectGap(page.getByText(/Call your island office for delivery/));
          await expect(page.getByPlaceholder(/how often you need deliveries/)).toBeVisible();
          await page.getByTestId("door-chip-general").click();
          await expect(page.getByText(/help finding the right person/)).toBeVisible();
          await page.getByTestId("door-chip-sponsorship").click();
          await expectGap(page.getByTestId("sponsorship-scope-fieldset").locator(":scope > p"));
          await expect(page.getByTestId("contact-preview-banner")).toContainText("test inbox");
          await expect(
            page.getByRole("link", { name: "Apply on the Careers page." }),
          ).toHaveAttribute("href", "/careers");
          await expect(control).toHaveCSS("background-image", "none");
          const caret = control.locator("..").locator("svg");
          await expect(caret).toHaveCount(1);
          await expect(caret).toBeVisible();
        } else {
          await expectGap(page.getByText("Describe your past roles."));
          await expect(page.getByTestId("careers-preview-notice")).toContainText("test inbox");
          await expect(control).toHaveCSS("background-image", /linear-gradient/);
        }
      }
      if (path.endsWith("apply")) {
        for (const gap of await page
          .locator("aside h2, aside h3")
          .evaluateAll((headings) =>
            headings.map(
              (el) =>
                el.nextElementSibling!.getBoundingClientRect().top -
                el.getBoundingClientRect().bottom,
            ),
          )) {
          expect(gap).toBeGreaterThanOrEqual(8);
          expect(gap).toBeLessThanOrEqual(12);
        }
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        path,
      ).toBe(0);
    }
  });
}

test("privacy and trade phone links have full tap rows", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("link", { name: "General inquiry desk" })).toHaveCSS(
    "min-height",
    "44px",
  );
  await page.goto("/brands/tobacco");
  await expect(page.getByTestId("tobacco-trade-contact").locator("a[href^='tel:']")).toHaveCSS(
    "min-height",
    "44px",
  );
});

test("long names fit on mobile and the application download is easy to tap", async ({ page }) => {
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

  await expectBorderContrast(page.locator("#applicant-address"));
});

test("Contact fields contrast with both papers and invalid fields keep red ink", async ({
  page,
}) => {
  await page.goto("/contact");
  await expectBorderContrast(page.getByRole("combobox", { name: /Island company/i }));
  await expectBorderContrast(page.getByRole("textbox", { name: /Your name/i }));
  await expectBorderContrast(page.getByRole("textbox", { name: /How can we help/i }));

  await page.getByTestId("inquiry-submit-btn").click();
  const invalid = page.locator('textarea.form-input[aria-invalid="true"]');
  // --red-ink (#b71d20) must override the resting border.
  await expect(invalid).toHaveCSS("border-top-color", "rgb(183, 29, 32)");
});

async function expectBorderContrast(field: Locator) {
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  const ratios = await field.evaluate((input) => {
    const style = getComputedStyle(input);
    // Paint over each paper so translucent borders also get measured as rendered.
    const ctx = document.createElement("canvas").getContext("2d")!;
    if (parseFloat(style.borderTopWidth) === 0) throw new Error("Missing form border");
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
  expect(Math.min(...ratios), field.toString()).toBeGreaterThanOrEqual(3);
}

for (const width of [390, 1280]) {
  test("General inquiry clears the sticky header at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/contact");
    const general = page.getByTestId("door-chip-general");
    await expect(general).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    // Leave the lower part of the button tappable, as after scrolling down to the fields.
    await general.evaluate((button) => {
      const row = button.parentElement!;
      row.scrollLeft = row.scrollWidth;
      const header = document.querySelector("[data-header]")!.getBoundingClientRect();
      window.scrollBy(0, button.getBoundingClientRect().top - header.bottom + 12);
    });
    // Locator.click() scrolls the target into view itself, hiding sticky-header regressions.
    const tap = (await general.boundingBox())!;
    await page.mouse.click(tap.x + tap.width / 2, tap.y + tap.height - 8);
    await expect(general).toHaveAttribute("aria-pressed", "true");
    await expectGeneralInView(general);
  });
}

async function expectGeneralInView(general: Locator) {
  const bounds = await general.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const row = button.parentElement!.getBoundingClientRect();
    return {
      clearance: box.top - document.querySelector("[data-header]")!.getBoundingClientRect().bottom,
      fits: box.left >= row.left && box.right <= row.right && box.bottom <= innerHeight,
    };
  });
  expect(bounds.clearance).toBeGreaterThanOrEqual(0);
  expect(bounds.fits).toBe(true);
}

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? "touch" : "mouse", () => {
    test.use({ hasTouch });
    for (const width of [320, 390]) {
      test(`Sponsorship is fully visible without a fade at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/contact?door=sponsorship");
        const chip = page.getByTestId("door-chip-sponsorship");
        await expect(chip).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByTestId("door-chips")).toHaveCSS("mask-image", "none");
        await expect(chip).toBeInViewport({ ratio: 1 });
      });
    }
    for (const width of [390, 1280]) {
      for (const path of [
        "/contact?door=general",
        "/contact?door=general&brand=Synthetic#inquiry-form",
      ]) {
        test(`direct General inquiry at ${width}px via ${path}`, async ({ page }) => {
          await page.setViewportSize({ width, height: 844 });
          await page.goto(path);
          const general = page.getByTestId("door-chip-general");
          const row = page.getByTestId("door-chips");
          await expect(general).toHaveAttribute("aria-pressed", "true");
          await page.evaluate(() => document.fonts.ready);
          await expectGeneralInView(general);
          expect(await row.evaluate((el) => el.scrollLeft)).toBe(0);
        });
      }
    }
  });
}
