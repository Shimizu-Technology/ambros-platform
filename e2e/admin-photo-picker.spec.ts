import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice M3 acceptance in a real browser, on a 390px phone and a 1280px desktop: the PhotoPicker
// shows a grid of photos that fit the spot and a folded list of the ones that don't, with the
// plain reasons; "Upload a new photo" uploads into that spot in the upload tray (slice M-Q1) and
// the field fills in once it's ready, or says why it can't go there; an event's photo follows its 21+ setting; staff who
// manage the library click the photo to set its focus point; and it all works from the keyboard
// with 44px targets and no sideways scroll. The harness API is synthetic
// (apps/admin/src/e2e-harness/mediaMock.ts).

const HARNESS = "/e2e-harness.html";
const WIDTHS = [390, 1280];

async function open(page: Page, width: number, section: string) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=${section}`);
  await page.waitForLoadState("networkidle");
}

async function openPicker(field: Locator) {
  await field.getByRole("button", { name: /Choose photo|Change photo/ }).click();
  const dialog = field.page().getByTestId("photo-picker-dialog");
  await dialog.getByTestId("photo-picker-grid").waitFor();
  return dialog;
}

async function answer(scope: Locator, question: string, option: string) {
  const group = scope.getByRole("radiogroup", { name: question });
  if (await group.isVisible().catch(() => false)) {
    await group.getByRole("radio", { name: option, exact: true }).click();
  } else {
    await scope.getByRole("combobox", { name: question }).selectOption({ label: option });
  }
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function answerFromPicker(page: Page, dialog: Locator, alt: string, owner: string) {
  await dialog.getByTestId("photo-picker-upload").click();
  const upload = page.getByTestId("media-upload-dialog");
  await expect(upload).toBeVisible();
  await upload
    .getByTestId("photo-file-input")
    .setInputFiles({ name: "new-photo.png", mimeType: "image/png", buffer: PNG });
  // The spot's site comes filled in (and isn't asked); the rest are the person's answers.
  await expect(
    upload.getByRole("radiogroup", { name: "Which website is this photo for?" }),
  ).toHaveCount(0);
  await answer(upload, "Are there people in the photo?", "Yes");
  await answer(upload, "Could anyone in it be under 21?", "No");
  await answer(upload, "Does this photo show alcohol?", "No");
  await answer(upload, "Does it show tobacco or vaping?", "No");
  await answer(upload, "Is this an old photo for the history pages?", "No");
  await answer(upload, "Who owns this photo?", owner);
  await upload.getByLabel("Describe the photo for people who can't see it").fill(alt);
  return upload;
}

async function uploadFromPicker(page: Page, dialog: Locator, alt: string, owner: string) {
  const upload = await answerFromPicker(page, dialog, alt, owner);
  await upload.getByRole("button", { name: "Upload photo" }).click();
  return upload;
}

/** Visible controls inside `scope` smaller than 44px either way. */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      for (const node of Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, select, textarea, a[href], input:not([type="hidden"]):not([type="file"]):not([type="checkbox"])',
        ),
      )) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 43.5 || box.width < 43.5) {
          out.push(`${node.tagName} "${node.textContent?.trim()}" ${box.width}x${box.height}`);
        }
      }
    }
    return out;
  }, scope);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const mediaRequests = (page: Page) =>
  page.evaluate(() =>
    window.__ambrosHarness!.mediaRequests.map((r) => JSON.parse(JSON.stringify(r))),
  );

for (const width of WIDTHS) {
  test.describe(`PhotoPicker at ${width}px`, () => {
    test("grid of photos that fit, a folded list with reasons, and the choice returns to the form", async ({
      page,
    }) => {
      await open(page, width, "homepage");
      const team = page.getByTestId("homepage-team");
      await expect(team.getByTestId("homepage-team-current")).not.toHaveText(/Loading/);
      expect(await undersized(page, "[data-testid^='homepage-']")).toEqual([]);

      const dialog = await openPicker(team);
      const grid = dialog.getByTestId("photo-picker-grid");
      await expect(grid.getByRole("button")).not.toHaveCount(0);
      await expect(grid).toContainText("Synthetic old storefront from the early years");
      await expect(grid).not.toContainText("Synthetic island lager bottles on ice");

      const folded = dialog.getByRole("button", { name: /Can't be used here/ });
      await expect(folded).toHaveAttribute("aria-expanded", "false");
      await folded.click();
      const ineligible = dialog.getByTestId("photo-picker-ineligible");
      await expect(ineligible).toContainText("Synthetic island lager bottles on ice");
      await expect(ineligible).toContainText("It shows alcohol or tobacco.");
      expect(await undersized(page, "[data-testid='photo-picker-dialog']")).toEqual([]);
      expect(await sideways(page)).toBe(0);

      await dialog.getByTestId("photo-picker-search").fill("storefront");
      await expect(grid.getByRole("button")).toHaveCount(1);
      await grid.getByRole("button", { name: /Synthetic old storefront/ }).click();
      await expect(dialog).toBeHidden();
      await expect(team.getByTestId("homepage-team-current")).toHaveText(
        "Synthetic old storefront from the early years",
      );
      expect(await sideways(page)).toBe(0);
    });

    test("works from the keyboard", async ({ page }) => {
      await open(page, width, "homepage");
      const door = page.getByTestId("homepage-brands-door");
      await door.getByRole("button", { name: /Choose photo|Change photo/ }).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByTestId("photo-picker-dialog");
      const grid = dialog.getByTestId("photo-picker-grid");
      await grid.waitFor();
      await expect(dialog.getByTestId("photo-picker-search")).toBeFocused();
      const tiles = grid.getByRole("button");
      await tiles.first().focus();
      await page.keyboard.press("End");
      await expect(tiles.last()).toBeFocused();
      await page.keyboard.press("Home");
      await expect(tiles.first()).toBeFocused();
      const chosen = (await tiles.first().textContent())!.replace(/^Chosen: /, "");
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(door.getByTestId("homepage-brands-door-current")).toHaveText(chosen);
      await expect(door.getByRole("button", { name: /Change photo/ })).toBeFocused();

      // Escape closes without changing anything.
      await page.keyboard.press("Enter");
      await grid.waitFor();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(door.getByTestId("homepage-brands-door-current")).toHaveText(chosen);
    });

    test("uploads into the island's spot and chooses the photo once it's ready", async ({
      page,
    }) => {
      await open(page, width, "branches");
      const crest = page.getByTestId("island-crest");
      const dialog = await openPicker(crest);
      const upload = await uploadFromPicker(
        page,
        dialog,
        "Synthetic island crest on white",
        "Ambros",
      );
      await expect(upload).toBeHidden({ timeout: 15_000 });
      await expect(dialog).toBeHidden();
      await expect(crest.getByTestId("island-crest-current")).toHaveText(
        "Synthetic island crest on white",
      );
      const sent = await mediaRequests(page);
      expect(sent.find((r) => r.kind === "start")).toMatchObject({
        body: { slot: "island_crest", branchId: 1 },
      });
      expect(sent.find((r) => r.kind === "finalize")!.body).toMatchObject({
        usage_scope: "open_corporate",
      });
    });

    test("says why a new upload can't be used here, before it uploads", async ({ page }) => {
      await open(page, width, "branches");
      const hero = page.getByTestId("island-hero");
      const dialog = await openPicker(hero);
      const upload = await answerFromPicker(page, dialog, "Synthetic pier at noon", "Not sure");
      // The harness follows production's rights rule: the warning is at the owner question.
      await expect(upload.getByTestId("answer-warning-owner")).toContainText(
        "need their rights cleared first",
      );
      await expect(upload.getByRole("button", { name: "Upload photo" })).toHaveCount(0);
      // The file is already on its way (slice M-Q1), but nothing is finished with these answers.
      expect((await mediaRequests(page)).some((r) => r.kind === "finalize")).toBe(false);
      await upload.getByRole("button", { name: "Save to Photos only (can't go here)" }).click();
      await expect(upload).toBeHidden();
      await expect(dialog).toBeHidden();
      const note = hero.getByTestId("island-hero-upload-note");
      // Kept in Photos only, as chosen: never put in this spot.
      await expect(note).toContainText("Your new photo is saved in Photos only.", {
        timeout: 15_000,
      });
      expect((await mediaRequests(page)).find((r) => r.kind === "finalize")!.body).toMatchObject({
        keepInPhotos: true,
      });
      await expect(hero.getByTestId("island-hero-current")).toHaveText("No photo");
      expect(await sideways(page)).toBe(0);
    });

    // Slice M-Q0, Leon's case: a Rewards item photo. The warning comes at the question, before
    // anything uploads; "No people" goes straight through; the description starts as the item's name.
    async function openRewardsUpload(page: Page) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${HARNESS}?section=rewards_shop`);
      await page.getByTestId("reward-item-row").first().waitFor();
      await page.getByRole("button", { name: /^Edit Synthetic holiday tee/ }).click();
      const field = page.getByTestId("reward-item-photo");
      const dialog = await openPicker(field);
      await dialog.getByTestId("photo-picker-upload").click();
      const upload = page.getByTestId("media-upload-dialog");
      await expect(upload).toBeVisible();
      await upload
        .getByTestId("photo-file-input")
        .setInputFiles({ name: "IMG_8791.png", mimeType: "image/png", buffer: PNG });
      return { field, upload };
    }

    test("a Rewards photo that may show someone under 21 is warned about before it uploads", async ({
      page,
    }) => {
      const { upload } = await openRewardsUpload(page);
      await expect(upload.getByLabel("Describe the photo for people who can't see it")).toHaveValue(
        "Synthetic holiday tee",
      );
      await expect(
        upload.getByRole("radiogroup", { name: "Which website is this photo for?" }),
      ).toHaveCount(0);
      await answer(upload, "Are there people in the photo?", "Yes");
      await answer(upload, "Could anyone in it be under 21?", "Yes");
      const warning = upload.getByTestId("answer-warning-minors");
      await expect(warning).toContainText("can't show anyone who might be under 21");
      await expect(upload.locator("[data-question='minors']")).toContainText(
        "can't show anyone who might be under 21",
      );
      await expect(upload.getByTestId("upload-slot-conflict")).toBeVisible();
      await expect(upload.getByRole("button", { name: "Upload photo" })).toHaveCount(0);
      await expect(
        upload.getByRole("button", { name: "Save to Photos only (can't go here)" }),
      ).toBeVisible();
      expect((await mediaRequests(page)).some((r) => r.kind === "finalize")).toBe(false);
      expect(await undersized(page, "[data-testid='media-upload-dialog']")).toEqual([]);
      expect(await sideways(page)).toBe(0);
    });

    test("a Rewards photo with no people uploads cleanly and is chosen", async ({ page }) => {
      const { field, upload } = await openRewardsUpload(page);
      await answer(upload, "Are there people in the photo?", "No people");
      await expect(
        upload.getByRole("radiogroup", { name: "Could anyone in it be under 21?" }),
      ).toHaveCount(0);
      await answer(upload, "Does this photo show alcohol?", "Yes");
      await answer(upload, "Does it show tobacco or vaping?", "No");
      await answer(upload, "Who owns this photo?", "Ambros");
      // The description came from the item: nothing to type.
      await upload.getByRole("button", { name: "Upload photo" }).click();
      await expect(upload).toBeHidden({ timeout: 15_000 });
      await expect(field.getByTestId("reward-item-photo-current")).toHaveText(
        "Synthetic holiday tee",
      );
      const finalize = (await mediaRequests(page)).find((r) => r.kind === "finalize")!;
      expect(finalize.body).toMatchObject({
        alt_text: "Synthetic holiday tee",
        shows_minors: false,
        usage_scope: "current_guam",
        keepInPhotos: false,
      });
      expect(await sideways(page)).toBe(0);
    });

    test("a 21+ event doesn't warn about alcohol before the website is answered", async ({
      page,
    }) => {
      await open(page, width, "events");
      await page.getByRole("tab", { name: /^Curated Events/ }).click();
      await page.getByRole("button", { name: "New Event" }).click();
      await page.getByRole("checkbox", { name: /Adults 21 and over only/ }).check();
      const dialog = await openPicker(page.getByTestId("event-photo"));
      await dialog.getByTestId("photo-picker-upload").click();
      const upload = page.getByTestId("media-upload-dialog");
      await upload
        .getByTestId("photo-file-input")
        .setInputFiles({ name: "tasting.png", mimeType: "image/png", buffer: PNG });
      await answer(upload, "Does this photo show alcohol?", "Yes");
      // The dialog marks the answers on screen as checked only once the check's answer for
      // exactly these answers has been applied.
      await expect(upload.getByTestId("upload-answers")).toHaveAttribute("data-spot-check", "done");
      expect(
        (await mediaRequests(page)).some(
          (r) => r.kind === "check" && r.body.answers.depicts_alcohol_or_tobacco === true,
        ),
      ).toBe(true);
      await expect(upload.getByTestId("answer-warning-alcohol")).toHaveCount(0);
      await expect(upload.getByTestId("upload-slot-conflict")).toHaveCount(0);
    });

    test("an event's photo follows its 21+ setting", async ({ page }) => {
      await open(page, width, "events");
      await page.getByRole("tab", { name: /^Curated Events/ }).click();
      await page.getByRole("button", { name: "New Event" }).click();
      const field = page.getByTestId("event-photo");
      const adults = page.getByRole("checkbox", { name: /Adults 21 and over only/ });
      await adults.check();
      const dialog = await openPicker(field);
      await dialog
        .getByTestId("photo-picker-grid")
        .getByRole("button", { name: /Synthetic island lager bottles on ice/ })
        .click();
      await expect(field.getByTestId("event-photo-current")).toHaveText(
        "Synthetic island lager bottles on ice",
      );
      await adults.uncheck();
      await expect(field.getByTestId("event-photo-cleared")).toContainText(
        "It shows alcohol or tobacco.",
      );
      await expect(field.getByTestId("event-photo-current")).toHaveText("No photo");
    });

    test("a brand's photos follow its kind: beer may use an alcohol photo, a change of kind takes it off", async ({
      page,
    }) => {
      await open(page, width, "brands");
      await page.getByRole("button", { name: "Add Brand" }).click();
      const form = page.getByTestId("create-brand-form");
      await form.getByLabel("Division").selectOption({ label: "Beer" });
      const logo = form.getByTestId("brand-logo");
      const dialog = await openPicker(logo);
      await dialog
        .getByTestId("photo-picker-grid")
        .getByRole("button", { name: /Synthetic island lager bottles on ice/ })
        .click();
      await expect(logo.getByTestId("brand-logo-current")).toHaveText(
        "Synthetic island lager bottles on ice",
      );
      await form.getByLabel("Division").selectOption({ label: "Non-Alcoholic Beverages" });
      await expect(logo.getByTestId("brand-logo-cleared")).toBeVisible();
      await expect(logo.getByTestId("brand-logo-current")).toHaveText("No logo");
      expect(await sideways(page)).toBe(0);
    });

    test("library staff click the photo to set its focus point", async ({ page }) => {
      await open(page, width, "leadership");
      await page.getByRole("button", { name: "Add a leader" }).click();
      const portrait = page.getByTestId("leadership-portrait");
      const dialog = await openPicker(portrait);
      await dialog
        .getByTestId("photo-picker-grid")
        .getByRole("button", { name: /Synthetic warehouse team/ })
        .click();
      const area = portrait.getByRole("slider", { name: "Focus point" });
      await area.click({ position: { x: 10, y: 10 } });
      await portrait.getByTestId("leadership-portrait-save-focus").click();
      await expect(portrait.getByText("Focus point saved.")).toBeVisible();
      const update = (await mediaRequests(page)).find((r) => r.kind === "update");
      expect(update!.body.focal_point).toMatch(/^\d{1,2}% \d{1,2}%$/);
      expect(await sideways(page)).toBe(0);
    });
  });
}
