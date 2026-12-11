import { expect, test, type Page } from "@playwright/test";

// Slice C1-HR, in a real browser on the synthetic harness API: the Careers screens fit a 390px
// phone and a 1280px desktop with no sideways scroll and 44px targets; staff edit a job's pay and
// last day to apply (e2e/ambros-job-apply.spec.ts shows the same job on the public apply page);
// find an applicant who isn't on page 1 by name; preview an application form; and the Overview
// tile opens the New applications. Run with E2E_WEBKIT=1 for WebKit too.

const HARNESS = "/e2e-harness.html";
const TARGET = "Synthetic Zephyrine Quintanilla";

async function open(page: Page, width: number, query = "") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=careers${query}`);
  await page.getByRole("heading", { name: "Careers", level: 1 }).waitFor();
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/**
 * Controls under 44px tall or wide. A checkbox, radio or file picker counts by its label, which is
 * the target.
 */
async function undersized(page: Page) {
  return page.evaluate(() => {
    // The screen, and any confirmation open over it (dialogs render outside the screen).
    const roots = document.querySelectorAll(
      '[data-testid="admin-careers-view"], [role="alertdialog"]',
    );
    const out: string[] = [];
    const nodes = Array.from(roots).flatMap((root) =>
      Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, select, textarea, a[href], input:not([type="hidden"])',
        ),
      ),
    );
    for (const node of nodes) {
      const target =
        node instanceof HTMLInputElement &&
        (node.type === "checkbox" || node.type === "radio" || node.type === "file")
          ? node.closest("label")!
          : node;
      const box = target.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      if (box.height < 43.5 || box.width < 43.5)
        out.push(
          `${node.tagName.toLowerCase()} "${node.textContent?.trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`,
        );
    }
    return out;
  });
}

async function fits(page: Page) {
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expect(await undersized(page)).toEqual([]);
}

async function requests(page: Page) {
  return page.evaluate(() => window.__ambrosHarness!.careerRequests);
}

for (const width of [390, 1280]) {
  test(`every Careers tab fits ${width}px with 44px targets, editors and previews open`, async ({
    page,
  }) => {
    await open(page, width);
    const jobRow = page.getByTestId("admin-job-row-synthetic-warehouse-associate");
    await expect(jobRow).toContainText("24 applied · 8 new");
    await fits(page);
    await page.getByRole("button", { name: /^Change Synthetic Warehouse Associate/ }).click();
    await page.getByTestId("job-editor-1").waitFor();
    await fits(page);
    await page.getByTestId("job-editor-1").getByRole("button", { name: "Cancel" }).click();
    // A confirmation, measured too.
    await page.getByRole("button", { name: "Delete Synthetic Delivery Driver" }).click();
    await page.getByRole("alertdialog").waitFor();
    await fits(page);
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("tab", { name: "Applications" }).click();
    await page.locator('[data-testid^="application-toggle-"]').first().click();
    await page.locator('[data-testid^="application-detail-"]').first().waitFor();
    await fits(page);

    await page.getByRole("tab", { name: "Application forms" }).click();
    await page.getByRole("button", { name: "Preview Standard Employment Application" }).click();
    await page.getByTestId("form-preview").waitFor();
    await page.getByRole("button", { name: "Change Standard Employment Application" }).click();
    await page.getByTestId("template-editor-1").waitFor();
    await fits(page);
  });

  test(`edits a job's pay and last day to apply at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.getByRole("button", { name: /^Change Synthetic Warehouse Associate/ }).click();
    const editor = page.getByTestId("job-editor-1");
    await expect(editor.getByText(/slug|Field Key/i)).toHaveCount(0);
    await editor.getByLabel("What the job involves (optional)").fill("Load trucks.\nCount stock.");
    await editor.getByLabel("What we're looking for (optional)").fill("Can lift 50 lb.");
    await editor.getByLabel("Pay (optional)").fill("$15 to $18 an hour");
    await editor.getByLabel("Last day to apply (optional)").fill("2027-01-31");
    await editor.getByRole("button", { name: "Save changes" }).click();

    const row = page.getByTestId("admin-job-row-synthetic-warehouse-associate");
    await expect(row).toContainText("Last day to apply: Jan 31, 2027");
    await expect(row).toContainText("Pay: $15 to $18 an hour");
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    const update = (await requests(page)).find((r) => r.action === "update_job");
    expect(update?.payload).toMatchObject({
      responsibilities: "Load trucks.\nCount stock.",
      qualifications: "Can lift 50 lb.",
      compensation_note: "$15 to $18 an hour",
      closes_at: "2027-01-31T13:59:59.000Z",
    });

    // A job people applied to is closed, never deleted; one nobody applied to can be deleted.
    await expect(row.getByRole("button", { name: /^Delete / })).toHaveCount(0);
    await expect(
      row.getByRole("button", { name: /^Close the job Synthetic Warehouse/ }),
    ).toBeVisible();
    const draftRow = page.getByTestId("admin-job-row-synthetic-job-2");
    await expect(draftRow).toContainText("Nobody has applied yet");
    await expect(
      draftRow.getByRole("button", { name: "Delete Synthetic Delivery Driver" }),
    ).toBeVisible();
  });

  test(`finds an applicant who isn't on page 1 by name at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.getByRole("tab", { name: "Applications" }).click();
    await expect(page.getByTestId("applications-pagination")).toContainText("Page 1 of 2");
    await expect(page.getByText(TARGET)).toHaveCount(0);
    // The applied date comes first on each row.
    const first = page.locator('[data-testid^="admin-application-row-"]').first();
    await expect(first.locator('[data-testid^="application-applied-"]')).toHaveText(/^Applied /);

    await page.getByLabel("Find an applicant").fill("zephyrine");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const row = page.getByTestId("admin-application-row-APP-20261201-SYN100");
    await expect(row).toContainText(TARGET);
    await expect(page.locator('[data-testid^="admin-application-row-"]')).toHaveCount(1);
    expect(
      (await requests(page)).some((r) => r.action === "search" && r.payload === "zephyrine"),
    ).toBe(true);

    await row.getByRole("button", { name: `Open the application from ${TARGET}` }).click();
    await expect(page.getByTestId("application-email-100")).toHaveAttribute(
      "href",
      "mailto:zephyrine.quintanilla.long.synthetic.address@example.test",
    );
    await expect(page.getByTestId("application-call-100")).toHaveAttribute(
      "href",
      "tel:+16710000457",
    );
    await fits(page);

    // The job filter narrows the list too.
    await page.getByRole("button", { name: "Clear search" }).click();
    await page
      .getByLabel("Job")
      .selectOption({ label: "Synthetic Seasonal Merchandiser (Guam Branch)" });
    await expect(page.getByTestId("applications-pagination")).toContainText("6 applications");
  });

  test(`previews an application form at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.getByRole("tab", { name: "Application forms" }).click();
    const row = page.getByTestId("admin-template-row-standard-application");
    await expect(row.getByTestId("template-usage-1")).toHaveText("3 questions · Used by 2 jobs");
    // An open job uses it, so the screen says why it can't be deleted before anyone tries.
    await expect(
      row.getByRole("button", { name: "Delete Standard Employment Application" }),
    ).toBeDisabled();
    await expect(row.getByTestId("disabled-reason")).toHaveText(
      "Can't delete: 1 open or draft job uses it.",
    );

    await row.getByRole("button", { name: "Preview Standard Employment Application" }).click();
    const preview = row.getByTestId("form-preview");
    await expect(preview).toContainText("Can you work weekends?");
    await expect(preview.getByRole("combobox")).toContainText("Night shift");
    await expect(preview.getByRole("textbox")).toBeDisabled();
    await fits(page);
  });
  // Slices C4 and C5: print a job's blank form, then add a walk-in's filled one to the inbox.
  test(`prints blank applications and adds a paper application at ${width}px`, async ({ page }) => {
    await open(page, width);
    const jobRow = page.getByTestId("admin-job-row-synthetic-warehouse-associate");
    const download = page.waitForEvent("download");
    await jobRow.getByTestId("job-print-1").click();
    expect((await download).suggestedFilename()).toBe(
      "ambros-application-synthetic-warehouse-associate.pdf",
    );
    expect((await requests(page)).some((r) => r.action === "print_blank" && r.id === 1)).toBe(true);

    await page.getByRole("tab", { name: "Applications" }).click();
    await page.getByTestId("add-paper-application").click();
    const form = page.getByTestId("paper-application-form");
    await form.getByLabel("Job they applied for").selectOption("1");
    await form.getByLabel("Full name").fill("Synthetic Walk In Paper");
    await form.getByLabel("Phone").fill("+1 671 000 0600");
    await form.getByLabel("Email").fill("walk-in@example.test");
    await form.getByLabel(/Can you work weekends\?/).selectOption("yes");
    await form.getByTestId("paper-scan-input").setInputFiles({
      name: "paper-form.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\nsynthetic"),
    });
    await expect(form.getByLabel("Notice version on the printed form")).toHaveValue("2026-12-v2");
    await fits(page);
    await form.getByText("The applicant signed the paper form's privacy notice").click();
    await form.getByRole("button", { name: "Add application" }).click();

    await expect(page.getByText(/Added the paper application APP-20261212-PAPER/)).toBeVisible();
    await expect(page.getByLabel("Came in")).toHaveValue("paper");
    const row = page.locator('[data-testid^="admin-application-row-"]').first();
    await expect(row).toContainText("Synthetic Walk In Paper");
    await expect(row.locator('[data-testid^="application-paper-"]')).toHaveText("Paper");
    await expect(page.locator('[data-testid^="admin-application-row-"]')).toHaveCount(1);
    await fits(page);
    const added = (await requests(page)).find((r) => r.action === "paper_add");
    expect(added?.payload).toMatchObject({
      notice_signed: true,
      privacy_notice_version: "2026-12-v2",
      answers: { work_weekends: "yes" },
      scan_upload_tokens: ["scan-paper-form.pdf"],
    });
  });
}

test("the Overview's Applications tile opens the New applications", async ({ page }) => {
  await page.goto(`${HARNESS}?section=dashboard`);
  await page.locator('[data-task="applications"]').click();
  await page.getByTestId("hr-applicant-inbox").waitFor();
  await expect(page.getByLabel("Show")).toHaveValue("new");
  await expect(page.getByTestId("applications-pagination")).toContainText("10 applications");
  expect(new URL(page.url()).searchParams.has("status")).toBe(false);
});
