import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice M2 acceptance in a real browser, on a 390px phone and a 1280px desktop: the Photos screen
// uploads a photo straight to storage through the upload tray (slice M-Q1) until it's ready, shows
// the plain refusal reason,
// opens a photo's detail panel, refuses to archive a photo that's in use (naming the places), and
// is read-only for someone who can only look. Every target is 44px or more and nothing scrolls
// sideways. The harness API is synthetic (apps/admin/src/e2e-harness/mediaMock.ts).

const HARNESS = "/e2e-harness.html";
const WIDTHS = [390, 1280];

async function openPhotos(page: Page, width: number, as?: "viewer") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=media${as ? `&as=${as}` : ""}`);
  await page.getByTestId("media-library-view").waitFor();
  await page.getByTestId("photo-grid").waitFor();
}

/** A question's answer: big buttons when they fit, the native select when the space is narrow. */
async function answer(scope: Locator, question: string, option: string) {
  const group = scope.getByRole("radiogroup", { name: question });
  if (await group.isVisible().catch(() => false)) {
    await group.getByRole("radio", { name: option, exact: true }).click();
  } else {
    await scope.getByRole("combobox", { name: question }).selectOption({ label: option });
  }
}

async function answerAll(dialog: Locator, owner = "Ambros") {
  await dialog
    .getByLabel("Describe the photo for people who can't see it")
    .fill("Synthetic crew stacking crates at the dock");
  await answer(dialog, "Which website is this photo for?", "Ambros");
  await answer(dialog, "Is this an old photo for the history pages?", "No");
  await answer(dialog, "Does this photo show alcohol?", "No");
  await answer(dialog, "Does it show tobacco or vaping?", "No");
  await answer(dialog, "Are there people in the photo?", "Yes");
  await answer(dialog, "Could anyone in it be under 21?", "No");
  await answer(dialog, "Who owns this photo?", owner);
}

// A tiny valid PNG (1x1), so the file input gets real bytes.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function choosePhoto(page: Page, name: string) {
  await page
    .getByTestId("photo-file-input")
    .setInputFiles({ name, mimeType: "image/png", buffer: PNG });
}

/** Interactive elements inside `scope` that are visible and smaller than 44px tall (or wide). */
async function undersized(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(selector))) {
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, select, textarea, a[href], input:not([type="hidden"]):not([type="file"]):not([type="checkbox"])',
      );
      for (const node of nodes) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (box.height < 44 - 0.5 || box.width < 44 - 0.5) {
          out.push(
            `${node.tagName.toLowerCase()} "${node.getAttribute("aria-label") ?? node.textContent?.trim()}" ${Math.round(box.width)}x${Math.round(box.height)}`,
          );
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
  test.describe(`Photos at ${width}px`, () => {
    test("layout: plain chips, 44px targets and no sideways scroll", async ({ page }) => {
      await openPhotos(page, width);
      const tiles = page.getByTestId("photo-tile");
      await expect(tiles).toHaveCount(6);
      await expect(page.getByTestId("photo-grid")).toContainText("Waiting for approval");
      await expect(page.getByTestId("photo-grid")).toContainText("Refused");
      await expect(page.getByTestId("photo-grid")).toContainText(
        "This file isn't a photo we can use. Try a JPG or PNG.",
      );
      await expect(page.locator("body")).not.toContainText("media/2026");
      await expect(page.locator("body")).not.toContainText("open_corporate");
      expect(await undersized(page, "main")).toEqual([]);
      expect(await sideways(page)).toBe(0);

      // The sidebar has a Photos row (on phones, behind the menu button).
      if (width >= 1024) {
        await expect(
          page.getByRole("navigation").getByText("Photos", { exact: true }),
        ).toBeVisible();
      }
    });

    // Slice M-Rights: the approval queue and the owner question, on a phone and a desktop.
    test("approval: the queue note, and the owner answers with the supplier's approval note", async ({
      page,
    }) => {
      await openPhotos(page, width);
      const note = page.getByTestId("media-approval-queue");
      await expect(note).toContainText("2 photos are waiting for approval.");
      await note.getByRole("button", { name: "Show them" }).click();
      await expect(note).toHaveCount(0);
      // The filtered list has loaded (the mock answers after a pause), so the first tile is a
      // photo waiting for approval, never the old list's first one.
      await expect(page.getByTestId("photo-tile")).toHaveCount(2);
      await expect(page.getByTestId("photo-tile").first()).toContainText("Waiting for approval");

      await page.getByTestId("photo-tile").first().click();
      const dialog = page.getByTestId("media-detail-dialog");
      await expect(dialog.getByTestId("photo-waiting-for-approval")).toContainText(
        "Waiting for your approval",
      );
      await answer(dialog, "Who owns this photo?", "Supplier photo, approved");
      await dialog.getByTestId("approval-note").fill("Synthetic supplier email, 12 Dec");
      expect(await undersized(page, "[data-testid='media-detail-dialog']")).toEqual([]);
      expect(await sideways(page)).toBe(0);
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await expect(dialog.getByTestId("photo-supplier-approval")).toContainText("Synthetic Owner");
      const update = (await mediaRequests(page)).filter((r) => r.kind === "update").at(-1);
      expect(update?.body).toMatchObject({
        license_status: "licensed",
        supplier_approved: true,
        supplier_approval_note: "Synthetic supplier email, 12 Dec",
      });
    });

    test("upload: sends on choosing, the answers finish it, and the tray shows it ready", async ({
      page,
    }) => {
      await openPhotos(page, width);
      await page.getByRole("button", { name: "Add photos" }).click();
      const dialog = page.getByTestId("media-upload-dialog");
      await expect(dialog).toBeVisible();
      await choosePhoto(page, "dock-crates.png");
      await expect(dialog).toContainText("dock-crates.png");
      // The photo goes up while the questions are answered; only the tray shows it.
      const tray = page.getByTestId("upload-tray");
      await expect(tray).toBeVisible();
      await expect(dialog.getByRole("progressbar")).toHaveCount(0);
      await answerAll(dialog);
      expect(await undersized(page, "[data-testid='media-upload-dialog']")).toEqual([]);
      expect(await sideways(page)).toBe(0);

      await dialog.getByRole("button", { name: "Upload photo" }).click();
      await expect(dialog).toBeHidden();
      await expect(tray.getByTestId("upload-row")).toHaveAttribute("data-status", "ready", {
        timeout: 15_000,
      });
      await expect(tray.getByTestId("upload-tray-notice")).toContainText("Your photo is ready.");

      const sent = (await mediaRequests(page)).filter((r) => r.kind !== "status");
      expect(sent.map((r) => r.kind)).toEqual(["start", "storage", "finalize"]);
      expect(sent[0].body).toMatchObject({ purpose: "create", filename: "dock-crates.png" });
      expect(sent[1].body).toMatchObject({ url: "https://storage.example.test/" });
      expect(sent[2].body).toMatchObject({
        alt_text: "Synthetic crew stacking crates at the dock",
        license_status: "ambros_official",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        shows_minors: false,
      });

      const first = page.getByTestId("photo-tile").first();
      await expect(first).toContainText("Synthetic crew stacking crates at the dock");
      await expect(first).toContainText("Ready");
      expect(await undersized(page, "[data-testid='upload-tray']")).toEqual([]);
      expect(await sideways(page)).toBe(0);
    });

    test("a refused upload shows the plain reason in the tray", async ({ page }) => {
      await openPhotos(page, width);
      await page.getByRole("button", { name: "Add photos" }).click();
      const dialog = page.getByTestId("media-upload-dialog");
      await choosePhoto(page, "not-a-photo.png");
      await answerAll(dialog, "Not sure");
      await dialog.getByRole("button", { name: "Upload photo" }).click();
      const row = page.getByTestId("upload-tray").getByTestId("upload-row");
      await expect(row).toHaveAttribute("data-status", "failed", { timeout: 15_000 });
      await expect(row).toContainText("Couldn't be used");
      await expect(row).toContainText("This file isn't a photo we can use. Try a JPG or PNG.");
      // Trying the same file again can't help: no Retry.
      await expect(row.getByRole("button", { name: "Retry" })).toHaveCount(0);
      expect(await sideways(page)).toBe(0);
    });

    test("detail panel: where it can be used, where it's used, and archive refused while in use", async ({
      page,
    }) => {
      await openPhotos(page, width);
      await page.getByTestId("photo-tile").filter({ hasText: "Synthetic warehouse team" }).click();
      const panel = page.getByTestId("media-detail-dialog");
      await expect(panel.getByRole("heading", { name: "Can be used on" })).toBeVisible();
      await expect(panel).toContainText("Beer, wine and liquor brand pages");
      await expect(panel.getByRole("link", { name: "Homepage: team photo" })).toBeVisible();
      await expect(
        panel.getByRole("link", { name: "Brand: Synthetic Island Lager (main photo)" }),
      ).toBeVisible();
      await expect(panel.getByRole("slider", { name: "Focus point" })).toBeVisible();
      expect(await undersized(page, "[data-testid='media-detail-dialog']")).toEqual([]);
      expect(await sideways(page)).toBe(0);

      // A change that would break the homepage is refused with the place named.
      await answer(panel, "Does this photo show alcohol?", "Yes");
      await panel.getByRole("button", { name: "Save changes" }).click();
      await expect(panel).toContainText(
        "Homepage: team photo uses this photo, and it shows alcohol or tobacco. Choose a different photo there first.",
      );

      await panel.getByRole("button", { name: "Archive" }).click();
      const confirm = page.getByRole("alertdialog", { name: "Archive this photo?" });
      await confirm.getByRole("button", { name: "Archive" }).click();
      await expect(confirm).toContainText(
        "This photo is still used in 2 places: Homepage: team photo; Brand: Synthetic Island Lager (main photo). Choose a different photo there first, then archive it.",
      );
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toBeHidden();

      // The usage link opens that screen.
      await panel.getByRole("link", { name: "Homepage: team photo" }).click();
      await expect(page).toHaveURL(/section=homepage/);
    });

    test("read-only for someone who can only look", async ({ page }) => {
      await openPhotos(page, width, "viewer");
      await expect(page.getByRole("button", { name: "Add photos" })).toHaveCount(0);
      await expect(page.getByTestId("media-library-view")).toContainText(
        "You can look, but not change anything.",
      );
      await page.getByTestId("photo-tile").first().click();
      const panel = page.getByTestId("media-detail-dialog");
      await expect(panel.getByRole("heading", { name: "Can be used on" })).toBeVisible();
      await expect(panel.getByText("Who owns it")).toBeVisible();
      await expect(panel.getByRole("button", { name: "Save changes" })).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Archive" })).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Replace photo" })).toHaveCount(0);
      await expect(panel.getByRole("slider", { name: "Focus point" })).toHaveCount(0);
      expect(await mediaRequests(page)).toEqual([]);
      expect(await sideways(page)).toBe(0);
    });
  });
}
