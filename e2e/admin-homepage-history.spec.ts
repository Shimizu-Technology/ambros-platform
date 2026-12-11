import { expect, test, type Page } from "@playwright/test";

// Slices W2/W3 in the admin, at 390px and 1280px (Chromium, and WebKit with E2E_WEBKIT=1): staff
// change the Then and now heading on the Homepage screen, and mark a history stop as on the map
// on the History screen. Each save is read back after a reload and checked as sent. The public
// half (e2e/ambros-homepage-history.spec.ts) serves these same values and checks the site.

const HARNESS = "/e2e-harness.html";
const SAVED_HEADING = "Two homes, one family.";

async function open(page: Page, width: number, section: "homepage" | "history") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=${section}`);
  await page.evaluate(() => window.sessionStorage.clear());
  await page.goto(`${HARNESS}?section=${section}`);
}

async function patches(page: Page, key: string): Promise<Record<string, unknown>[]> {
  return page.evaluate((k) => JSON.parse(window.sessionStorage.getItem(k) ?? "[]"), key);
}

async function leaveIsBlocked(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

async function sideways(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

for (const width of [390, 1280]) {
  test.describe(`Homepage and History editors at ${width}px`, () => {
    test("changes the Then and now heading in plain words and keeps it after a reload", async ({
      page,
    }) => {
      await open(page, width, "homepage");
      const heading = page.getByLabel("Heading", { exact: true });
      await expect(heading).toHaveValue("Same family. New address.");
      // The old jargon and the Current Guam text no page showed are gone.
      await expect(page.getByText(/Hero Eyebrow|Bridge Copy|hydrate/)).toHaveCount(0);

      await heading.fill(SAVED_HEADING);
      expect(await leaveIsBlocked(page)).toBe(true);
      await page.getByRole("button", { name: "Save Homepage" }).click();
      await expect(page.getByText(/Homepage saved\./)).toBeVisible();
      expect(await leaveIsBlocked(page)).toBe(false);

      const sent = await patches(page, "harness.homepagePatches");
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ then_now_heading: SAVED_HEADING });
      expect(sent[0]).not.toHaveProperty("current_guam_bridge_copy");

      await page.reload();
      await expect(page.getByLabel("Heading", { exact: true })).toHaveValue(SAVED_HEADING);
      await expect(page.getByTestId("company-card-palau-shimbros")).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("sets a mosaic photo's focus point by tapping the photo", async ({ page }) => {
      await open(page, width, "homepage");
      const tile = page.getByTestId("mosaic-focal-2");
      await tile.scrollIntoViewIfNeeded();
      // The tile resizes as its photo loads; tap only once its size has settled.
      let box = (await tile.boundingBox())!;
      await expect
        .poll(async () => {
          const next = (await tile.boundingBox())!;
          const settled = next.height > 0 && next.width === box.width && next.height === box.height;
          box = next;
          return settled;
        })
        .toBe(true);
      await tile.click({ position: { x: box.width * 0.25, y: box.height * 0.75 } });
      await expect(tile).toHaveAttribute("aria-valuetext", /^2[0-9]% across, 7[0-9]% down$/);
      await page.getByRole("button", { name: "Save Homepage" }).click();
      await expect(page.getByText(/Homepage saved\./)).toBeVisible();
      const sent = await patches(page, "harness.homepagePatches");
      const tiles = sent[0]!.hero_mosaic_tiles as { media_asset_id: number; focal_point: string }[];
      expect(tiles.find((t) => t.media_asset_id === 2)!.focal_point).toMatch(/^2\d% 7\d%$/);
    });

    test("marks a history stop as on the map, with no slug to type", async ({ page }) => {
      await open(page, width, "history");
      const row = page.getByTestId("milestone-row-2");
      await expect(page.getByTestId("milestone-map-2")).toHaveText("On the map: Not on the map");
      await row.getByRole("button", { name: /^Edit / }).click();
      const form = row.getByTestId("inline-edit-milestone-form");
      await expect(form.getByText(/slug/i)).toHaveCount(0);

      await form.getByLabel("Where it is on the map").selectOption("palau");
      expect(await leaveIsBlocked(page)).toBe(true);
      await form.getByRole("button", { name: "Save Milestone" }).click();
      await expect(page.getByTestId("milestone-map-2")).toHaveText("On the map: Palau (Shimbros)");
      expect(await leaveIsBlocked(page)).toBe(false);

      const sent = await patches(page, "harness.milestonePatches");
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ id: 2, map_stop: "palau" });
      expect(sent[0]).not.toHaveProperty("era_slug");

      await page.reload();
      await expect(page.getByTestId("milestone-map-2")).toHaveText("On the map: Palau (Shimbros)");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  });
}
