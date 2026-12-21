import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice W1 in a real browser, at phone and desktop widths: the content lists show a thumbnail
// (or a "no photo" placeholder), the filter tabs work, the words are plain, the controls are 44px
// and nothing pushes the page sideways. Runs on the synthetic harness API.

const HARNESS = "/e2e-harness.html";

async function open(page: Page, width: number, section: string, query = "") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=${section}${query}`);
  await page.waitForLoadState("networkidle");
}

async function sideways(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/**
 * No sideways scroll, and every visible list row's text column (beside the thumbnail, where there
 * is one) keeps a readable width instead of being squeezed beside its buttons. Polled, so a
 * layout still settling (fonts, the sidebar) doesn't decide it.
 */
async function expectRoomy(page: Page) {
  await expect.poll(() => sideways(page)).toBe(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const widths = Array.from(document.querySelectorAll<HTMLElement>("[data-list-content]"))
          .filter((el) => el.offsetParent !== null)
          .map((el) => Math.round(el.getBoundingClientRect().width));
        return widths.length === 0 ? -1 : Math.min(...widths);
      }),
    )
    .toBeGreaterThanOrEqual(200);
}

/** The thumbnail's picture has loaded and is drawn at the list size. */
async function expectPicture(thumb: Locator) {
  const img = thumb.locator("img");
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0))
    .toBe(true);
  const box = await thumb.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(56);
}

async function expectPlaceholder(thumb: Locator) {
  await expect(thumb).toHaveAttribute("data-empty", "true");
  await expect(thumb.locator("img")).toHaveCount(0);
}

/** Every button, tab and link in `scope` is at least 44px tall. */
async function expectTargets(scope: Locator) {
  const short = await scope.evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>("button, [role='tab'], a[href]"))
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({
        label: (el.textContent ?? "").trim().slice(0, 30),
        h: el.getBoundingClientRect().height,
      }))
      .filter((target) => target.h < 43.5),
  );
  expect(short).toEqual([]);
}

for (const width of [390, 640, 1024, 1280]) {
  test.describe(`content lists at ${width}px`, () => {
    test("Brands: logo thumbnails, island names and the Missing logo filter", async ({ page }) => {
      await open(page, width, "brands");
      const withLogo = page.getByTestId("admin-brand-row-synthetic-coconut-soda");
      const noLogo = page.getByTestId(
        "admin-brand-row-synthetic-island-sparkling-water-extra-long-seasonal-name",
      );
      await expectPicture(withLogo.getByTestId("brand-thumb-2"));
      await expectPlaceholder(noLogo.getByTestId("brand-thumb-1"));
      await expect(noLogo).toContainText("Islands: Guam Branch, Saipan Branch");
      await expect(noLogo).not.toContainText("/synthetic-island");
      // Both rows, before any filter: each keeps a readable text column.
      await expectRoomy(page);

      const filter = page.getByTestId("brands-missing-logo-filter");
      await expect(filter).toHaveText("Missing logo (1)");
      await filter.click();
      await expect(filter).toHaveAttribute("aria-pressed", "true");
      await expect(filter).toHaveText("Missing logo (1)");
      await expect(withLogo).toHaveCount(0);
      await expect(noLogo).toBeVisible();
      await expect(page).toHaveURL(/brand_logo=missing/);
      await expectTargets(page.getByTestId("admin-brands-view"));
      await expectRoomy(page);
    });

    test("Events: Upcoming, Past and Hidden tabs with date, time, island and thumbnails", async ({
      page,
    }) => {
      await open(page, width, "events", "&tab=events");
      const list = page.getByTestId("events-list");
      const upcoming = list.getByRole("tab", { name: /Upcoming/ });
      await expect(upcoming).toHaveAttribute("aria-selected", "true");
      await expect(upcoming).toContainText("(1)");
      const row = page.getByTestId("event-row-1");
      await expectPicture(row.getByTestId("event-thumb-1"));
      await expect(page.getByTestId("event-when-1")).toContainText("2099");
      await expect(page.getByTestId("event-when-1")).toContainText("Guam time");
      await expect(row).toContainText("All islands");
      await expect(row).toContainText("Ambros website and Current Guam app");
      await expect(row).not.toContainText("synthetic-harvest-festival");
      await expect(page.getByTestId("event-row-2")).toHaveCount(0);
      await expectTargets(list);
      await expectRoomy(page);

      await list.getByRole("tab", { name: /Past/ }).click();
      const past = page.getByTestId("event-row-2");
      await expect(past).toContainText("Saipan Branch");
      await expect(past).toContainText("2025");
      await expectPlaceholder(past.getByTestId("event-thumb-2"));
      await expect(page).toHaveURL(/event_list=past/);

      await list.getByRole("tab", { name: /Hidden/ }).click();
      await expect(page.getByTestId("event-row-3")).toContainText("Hidden");
      await expectRoomy(page);
    });

    test("Community programs: thumbnails and a placeholder", async ({ page }) => {
      await open(page, width, "events", "&tab=initiatives");
      await expectPicture(page.getByTestId("initiative-thumb-1"));
      await expectPlaceholder(page.getByTestId("initiative-thumb-2"));
      await expect(page.getByTestId("initiatives-list")).not.toContainText("synthetic-recycling");
      await expectTargets(page.getByTestId("initiatives-list"));
      await expectRoomy(page);
    });

    test("Promotions: Running, Scheduled and Ended tabs with plain status and thumbnails", async ({
      page,
    }) => {
      await open(page, width, "promotions");
      const running = page.getByRole("tab", { name: /Running/ });
      await expect(running).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("promotion-row")).toHaveCount(2);
      await expectPicture(page.getByTestId("promotion-thumb-2"));
      await expectPlaceholder(page.getByTestId("promotion-thumb-1"));
      await expect(page.getByTestId("promotion-status-1")).toHaveText("Running");

      await page.getByRole("tab", { name: /Ended/ }).click();
      await expect(page.getByTestId("promotion-row")).toHaveCount(1);
      await expect(page.getByTestId("promotion-status-3")).toHaveText("Ended");
      await page.getByRole("tab", { name: /Scheduled/ }).click();
      await expect(page.getByTestId("promotions-tab-empty")).toContainText("No scheduled");
      await expectTargets(page.getByRole("tablist", { name: "Which promotions" }));
      await page.getByRole("tab", { name: /Running/ }).click();
      await expectTargets(page.getByTestId("promotion-row").first());
      await expectRoomy(page);
    });

    test("Announcements: Live, Scheduled and Ended tabs in plain words", async ({ page }) => {
      await open(page, width, "announcements");
      const publish = page.getByRole("button", { name: "Publish Announcement" });
      await expect(publish).toBeVisible();
      expect(
        await publish.evaluate((button) => button.getBoundingClientRect().height),
      ).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole("tab", { name: /Live/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.getByTestId("announcement-status-50")).toHaveText("Live now");
      await expect(page.getByTestId("announcement-row-50")).toContainText("All islands");
      await expect(page.getByTestId("announcement-row-53")).toHaveCount(0);

      await page.getByRole("tab", { name: /Ended/ }).click();
      await expect(page.getByTestId("announcement-status-53")).toHaveText("Ended");
      await expect(page.getByTestId("announcement-row-53")).toContainText("Saipan Branch");
      await expect(page.getByTestId("announcement-row-53")).not.toContainText("Pacific/");
      await expectRoomy(page);
    });

    test("Contact desks: tap-to-call and tap-to-email on each row", async ({ page }) => {
      await open(page, width, "contact_desks");
      const row = page.getByTestId("admin-desk-synthetic-wholesale-desk");
      const call = row.getByRole("link", { name: /Call Wholesale/ });
      await expect(call).toHaveAttribute("href", "tel:+16710000202");
      await expect(row.getByRole("link", { name: /Email Wholesale/ })).toHaveAttribute(
        "href",
        "mailto:wholesale-and-new-business-accounts@example.test",
      );
      await expect(row).toContainText("Non-Alcoholic Beverages");
      await expectTargets(row);
      await expectRoomy(page);

      // The delete confirmation fits inside the row at every width.
      await row.getByRole("button", { name: /Delete Wholesale/ }).click();
      const confirm = row.getByRole("button", { name: "Confirm delete" });
      await expect(confirm).toBeVisible();
      await expect
        .poll(async () => {
          const [rowBox, buttonBox] = await Promise.all([row.boundingBox(), confirm.boundingBox()]);
          if (!rowBox || !buttonBox) return false;
          return (
            buttonBox.x >= rowBox.x - 1 &&
            buttonBox.x + buttonBox.width <= rowBox.x + rowBox.width + 1
          );
        })
        .toBe(true);
      await expectRoomy(page);
    });
  });
}
