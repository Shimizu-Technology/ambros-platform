import { expect, test, type Page } from "@playwright/test";

// Slice 1c acceptance, in a real browser on the synthetic harness API: the Activity log reads as
// sentences with no ids or raw action names, fits a 390px phone without sideways scrolling, keeps
// 44px targets, and its filters survive reload and Back.

const HARNESS = "/e2e-harness.html";

// Guam noon on a fixed day, so the harness's "hours ago" entries never cross a Guam midnight.
// The fixed clock stays in place across reloads and Back.
const GUAM_NOON = new Date("2026-12-10T02:00:00Z");

async function openLog(page: Page, width: number, query = "") {
  await page.clock.setFixedTime(GUAM_NOON);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=audit_logs${query}`);
  await page.getByRole("heading", { name: "Activity log", level: 1 }).waitFor();
  await page.getByTestId("activity-row").first().waitFor();
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"]), summary, [role="switch"]',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 43.5) {
          out.push(
            `${node.tagName.toLowerCase()} "${node.textContent?.trim()}" ${Math.round(box.height)}px`,
          );
        }
      }
    }
    return out;
  }, scope);
}

/** Rows whose text or details run past the row's right edge (clipped rather than wrapped). */
async function clippedRows(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid="activity-row"]')).flatMap(
      (row) => {
        const edge = row.getBoundingClientRect().right + 0.5;
        return Array.from(row.querySelectorAll<HTMLElement>("p, dd, summary"))
          .filter(
            (el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > edge,
          )
          .map((el) => el.textContent?.slice(0, 40) ?? "");
      },
    ),
  );
}

const rowTexts = (page: Page) => page.getByTestId("activity-row").allInnerTexts();

for (const width of [390, 1280]) {
  test(`fits ${width}px with no sideways scroll, even with details open`, async ({ page }) => {
    await openLog(page, width, "&auto=1");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(await clippedRows(page)).toEqual([]);
    expect(await undersized(page, "main")).toEqual([]);

    for (const summary of await page.getByText("Technical details").all()) await summary.click();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(await clippedRows(page)).toEqual([]);
  });
}

test("reads as plain sentences with no ids, Type#id or raw action names by default", async ({
  page,
}) => {
  await openLog(page, 390, "&auto=1");
  const shown = await page.locator("main").innerText();
  expect(shown).toContain("Synthetic Owner deleted the brand Island Lager 01");
  expect(shown).not.toMatch(/#\d|[A-Za-z]+#\d|\b[a-z_]+\.[a-z_]+\b|req-\d/);

  // The raw action and target show only once Technical details is opened.
  const firstRow = page.getByTestId("activity-row").first();
  await expect(firstRow.getByText("staff.invited")).toBeHidden();
  await expect(firstRow.getByText("StaffUser 101")).toBeHidden();
  await firstRow.getByText("Technical details").click();
  await expect(firstRow.getByText("staff.invited")).toBeVisible();
  await expect(firstRow.getByText("StaffUser 101")).toBeVisible();

  // Automatic repeats sit on one quiet line.
  const automatic = page.locator('[data-testid="activity-row"][data-automatic]');
  await expect(automatic.first()).toContainText("· 2 times");
});

test("shows the kit focus ring on Technical details from the keyboard", async ({ page }) => {
  await openLog(page, 1280);
  const summary = page.getByTestId("activity-row").first().locator("summary");
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if (await summary.evaluate((node) => node === document.activeElement)) break;
  }
  await expect(summary).toBeFocused();
  const outline = await summary.evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(outline).toBe("solid");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("activity-row").first().getByText("staff.invited")).toBeVisible();
});

test("hides automatic entries until switched on", async ({ page }) => {
  await openLog(page, 1280);
  expect((await rowTexts(page)).join("\n")).not.toContain("Automatic:");
  await page.getByRole("switch", { name: "Show automatic entries" }).click();
  await expect(page.getByText(/Automatic: loaded starter content/)).toBeVisible();
  expect(page.url()).toContain("auto=1");
});

test("keeps who, area and date filters through reload and Back", async ({ page }) => {
  await openLog(page, 390);
  const all = (await rowTexts(page)).length;

  await page.getByLabel("Who").selectOption({ label: "Synthetic Owner" });
  await expect(page).toHaveURL(/who=1/);
  await page.getByLabel("When").selectOption({ label: "Today" });
  await expect(page).toHaveURL(/when=today/);
  await expect(page.getByTestId("activity-row")).toHaveCount(1);
  await expect(page.getByTestId("activity-row")).toContainText("invited Synthetic Invitee");

  await page.reload();
  await page.getByTestId("activity-row").first().waitFor();
  await expect(page.getByLabel("Who")).toHaveValue("1");
  await expect(page.getByLabel("When")).toHaveValue("today");
  await expect(page.getByTestId("activity-row")).toHaveCount(1);

  await page.goBack();
  await expect(page).not.toHaveURL(/when=today/);
  await expect(page.getByLabel("When")).toHaveValue("");
  await expect(page.getByLabel("Who")).toHaveValue("1");
  await expect(page.getByTestId("activity-row")).toHaveCount(3);

  await page.getByLabel("Area").selectOption({ label: "Ambros site" });
  await expect(page.getByTestId("activity-row")).toHaveCount(1);
  await page.goBack();
  await expect(page.getByLabel("Area")).toHaveValue("");
  await page.goBack();
  await expect(page.getByLabel("Who")).toHaveValue("");
  await expect(page.getByTestId("activity-row")).toHaveCount(all);
});

test("brings the filtered log back after visiting another screen and pressing Back", async ({
  page,
}) => {
  await openLog(page, 1280);
  await page.getByLabel("Who").selectOption({ label: "Synthetic Owner" });
  await page.getByLabel("Area").selectOption({ label: "Ambros site" });
  await expect(page.getByTestId("activity-row")).toHaveCount(1);

  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await expect(page).toHaveURL(/section=staff/);
  await expect(page).not.toHaveURL(/who=|area=/);
  await page.getByRole("button", { name: /^Open Synthetic Owner$/ }).waitFor();

  await page.goBack();
  await expect(page).toHaveURL(/section=audit_logs.*who=1.*area=ambros/);
  await expect(page.getByRole("heading", { name: "Activity log", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Who")).toHaveValue("1");
  await expect(page.getByLabel("Area")).toHaveValue("ambros");
  await expect(page.getByTestId("activity-row")).toHaveCount(1);
  await expect(page.getByTestId("activity-row")).toContainText("deleted the brand Island Lager 01");
});
