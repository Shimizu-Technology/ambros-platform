import { expect, test, type Locator, type Page } from "@playwright/test";

// Slice M-Q1 acceptance in a real browser, on a 390px phone and a 1280px desktop (Chromium, and
// WebKit with E2E_WEBKIT=1): photos upload in the background in one tray at the bottom of the
// screen. Three photos chosen at once share one set of answers (one photo can have its own),
// keep uploading while staff move to another section, and are all ready when they come back.
// Closing the dialog never cancels: the tray asks for the answers. A picker's field fills in
// once its new photo is ready. A large phone JPEG is shrunk before it's sent. The harness API is
// synthetic (apps/admin/src/e2e-harness/mediaMock.ts).

const HARNESS = "/e2e-harness.html";
const WIDTHS = [390, 1280];

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const png = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });

async function open(page: Page, width: number, section: string) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS}?section=${section}`);
  await page.waitForLoadState("networkidle");
}

/** Moves to another section the way staff do: the sidebar, or the phone's menu. */
async function goTo(page: Page, width: number, label: string) {
  if (width < 1024) {
    await page.getByRole("button", { name: "Menu" }).click();
    await page
      .getByRole("dialog", { name: "Menu" })
      .getByRole("button", { name: label, exact: true })
      .click();
  } else {
    await page.getByRole("navigation").getByRole("button", { name: label, exact: true }).click();
  }
}

async function answer(scope: Locator, question: string, option: string) {
  const group = scope.getByRole("radiogroup", { name: question });
  if (await group.isVisible().catch(() => false)) {
    await group.getByRole("radio", { name: option, exact: true }).click();
  } else {
    await scope.getByRole("combobox", { name: question }).selectOption({ label: option });
  }
}

async function answerQuestions(dialog: Locator) {
  await answer(dialog, "Are there people in the photo?", "No people");
  await answer(dialog, "Does this photo show alcohol?", "No");
  await answer(dialog, "Does it show tobacco or vaping?", "No");
  await answer(dialog, "Which website is this photo for?", "Ambros");
  await answer(dialog, "Is this an old photo for the history pages?", "No");
  await answer(dialog, "Who owns this photo?", "Ambros");
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const mediaRequests = (page: Page) =>
  page.evaluate(() =>
    window.__ambrosHarness!.mediaRequests.map((r) => JSON.parse(JSON.stringify(r))),
  );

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

for (const width of WIDTHS) {
  test.describe(`Upload tray at ${width}px`, () => {
    test("three photos, one set of answers, ready after a trip to another section", async ({
      page,
    }) => {
      await open(page, width, "media");
      await page.getByTestId("photo-grid").waitFor();
      await page.getByRole("button", { name: "Add photos" }).click();
      const dialog = page.getByTestId("media-upload-dialog");
      await dialog
        .getByTestId("photo-file-input")
        .setInputFiles([png("dock-1.png"), png("dock-2.png"), png("dock-3.png")]);
      await expect(dialog.getByTestId("upload-photo")).toHaveCount(3);
      await expect(dialog.getByTestId("upload-answers-scope")).toContainText(
        "These answers apply to all 3 photos",
      );
      // Sending starts at once, in the tray only (one progress area).
      const tray = page.getByTestId("upload-tray");
      await expect(tray.getByTestId("upload-row")).toHaveCount(3);
      await expect(dialog.getByRole("progressbar")).toHaveCount(0);

      // The server keeps them "getting ready" until the trip to another section is done.
      await page.evaluate(() => {
        window.__ambrosHarness!.holdStatus = true;
      });
      await answerQuestions(dialog);
      await dialog.getByLabel("What's in these photos?").fill("Synthetic crates at the dock");
      // The third photo gets its own description.
      await dialog.getByTestId("upload-photo").nth(2).getByTestId("upload-photo-own").click();
      await expect(dialog.getByTestId("upload-answers-scope")).toContainText(
        "Answers for dock-3.png only",
      );
      await dialog
        .getByLabel("Describe the photo for people who can't see it")
        .fill("Synthetic forklift at the dock");
      expect(await undersized(page, "[data-testid='media-upload-dialog']")).toEqual([]);
      expect(await sideways(page)).toBe(0);
      await dialog.getByRole("button", { name: "Upload 3 photos" }).click();
      await expect(dialog).toBeHidden();

      // Off to another section while they're still unfinished.
      await goTo(page, width, "Brands");
      await expect(page.locator("h1:not(.rt-content h1)")).toHaveText("Brands");
      await expect(tray).toBeVisible();
      await expect(
        tray.locator("[data-testid='upload-row'][data-status='processing']"),
      ).toHaveCount(3, { timeout: 15_000 });
      expect(await sideways(page)).toBe(0);
      // One status request about all three at once.
      await expect
        .poll(async () =>
          (await mediaRequests(page)).some(
            (r) => r.kind === "status" && Array.isArray(r.body) && r.body.length === 3,
          ),
        )
        .toBe(true);
      await page.evaluate(() => {
        window.__ambrosHarness!.holdStatus = false;
      });
      await goTo(page, width, "Photos");
      await page.getByTestId("photo-grid").waitFor();

      const rows = tray.getByTestId("upload-row");
      await expect(rows).toHaveCount(3);
      for (let i = 0; i < 3; i++) {
        await expect(rows.nth(i)).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
      }
      await expect(tray.getByTestId("upload-tray-summary")).toHaveText("3 photos ready");
      await expect(tray.getByTestId("upload-tray-notice")).toContainText("3 photos are ready.");
      await expect(page.getByTestId("photo-grid")).toContainText("Synthetic forklift at the dock");

      const finals = (await mediaRequests(page)).filter((r) => r.kind === "finalize");
      expect(finals.map((r) => r.body.alt_text).sort()).toEqual([
        "Synthetic crates at the dock",
        "Synthetic crates at the dock",
        "Synthetic forklift at the dock",
      ]);
      expect(await undersized(page, "[data-testid='upload-tray']")).toEqual([]);

      // The tray folds down to its summary, and closes once everything's done.
      await tray.getByTestId("upload-tray-toggle").click();
      await expect(rows).toHaveCount(0);
      await expect(tray.getByTestId("upload-tray-summary")).toHaveText("3 photos ready");
      await tray.getByTestId("upload-tray-close").click();
      await expect(tray).toHaveCount(0);
    });

    test("closing the dialog doesn't cancel: the tray asks for the answers", async ({ page }) => {
      await open(page, width, "media");
      await page.getByTestId("photo-grid").waitFor();
      await page.getByRole("button", { name: "Add photos" }).click();
      const dialog = page.getByTestId("media-upload-dialog");
      await dialog.getByTestId("photo-file-input").setInputFiles(png("pier.png"));
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();

      const row = page.getByTestId("upload-tray").getByTestId("upload-row");
      await expect(row).toHaveAttribute("data-status", "sent", { timeout: 15_000 });
      await expect(row).toContainText("waiting for your answers");
      expect((await mediaRequests(page)).some((r) => r.kind === "storage")).toBe(true);

      await row.getByRole("button", { name: "Answer questions" }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("pier.png");
      await answerQuestions(dialog);
      await dialog
        .getByLabel("Describe the photo for people who can't see it")
        .fill("Synthetic pier at noon");
      await dialog.getByRole("button", { name: "Upload photo" }).click();
      await expect(row).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
      // Sent once: the stored file was finished, not uploaded again.
      expect((await mediaRequests(page)).filter((r) => r.kind === "storage")).toHaveLength(1);
    });

    test("a picker's field waits for its new photo and fills in once it's ready", async ({
      page,
    }) => {
      await open(page, width, "branches");
      const crest = page.getByTestId("island-crest");
      await crest.getByRole("button", { name: /Choose photo|Change photo/ }).click();
      const picker = page.getByTestId("photo-picker-dialog");
      await picker.getByTestId("photo-picker-grid").waitFor();
      await picker.getByTestId("photo-picker-upload").click();
      const dialog = page.getByTestId("media-upload-dialog");
      await dialog.getByTestId("photo-file-input").setInputFiles(png("crest.png"));
      await answer(dialog, "Are there people in the photo?", "No people");
      await answer(dialog, "Does this photo show alcohol?", "No");
      await answer(dialog, "Does it show tobacco or vaping?", "No");
      await answer(dialog, "Is this an old photo for the history pages?", "No");
      await answer(dialog, "Who owns this photo?", "Ambros");
      await dialog
        .getByLabel("Describe the photo for people who can't see it")
        .fill("Synthetic crest on white");
      await dialog.getByRole("button", { name: "Upload photo" }).click();

      // The picker closes; the field shows the photo on its way, then takes it.
      await expect(dialog).toBeHidden();
      await expect(picker).toBeHidden();
      await expect(crest.getByTestId("island-crest-pending")).toBeVisible();
      await expect(crest.getByTestId("island-crest-current")).toHaveText(
        "Synthetic crest on white",
        { timeout: 15_000 },
      );
      await expect(crest.getByTestId("island-crest-pending")).toHaveCount(0);
      const row = page.getByTestId("upload-tray").getByTestId("upload-row");
      await expect(row).toContainText("Ready, added to the form");
      // The field took it, so there's no "Open in Photos" note.
      await expect(page.getByTestId("upload-tray-notice")).toHaveCount(0);
      expect(await sideways(page)).toBe(0);
    });

    test("a large phone JPEG is shrunk to 2400px before it's sent", async ({ page }) => {
      await open(page, width, "media");
      await page.getByTestId("photo-grid").waitFor();
      // A 3600 × 2400 photo with plenty of detail, made in the browser.
      const jpeg = await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 3600;
        canvas.height = 2400;
        const context = canvas.getContext("2d")!;
        const gradient = context.createLinearGradient(0, 0, 3600, 2400);
        gradient.addColorStop(0, "#1d4e89");
        gradient.addColorStop(1, "#f4a259");
        context.fillStyle = gradient;
        context.fillRect(0, 0, 3600, 2400);
        let seed = 7;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 4000; i++) {
          context.fillStyle = `hsl(${Math.floor(rand() * 360)}, 60%, ${30 + Math.floor(rand() * 40)}%)`;
          context.beginPath();
          context.arc(rand() * 3600, rand() * 2400, 4 + rand() * 30, 0, Math.PI * 2);
          context.fill();
        }
        const blob = await new Promise<Blob>((resolve) =>
          canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.95),
        );
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      const original = Buffer.from(jpeg);
      await page.getByRole("button", { name: "Add photos" }).click();
      const dialog = page.getByTestId("media-upload-dialog");
      await dialog
        .getByTestId("photo-file-input")
        .setInputFiles({ name: "IMG_8791.jpeg", mimeType: "image/jpeg", buffer: original });
      await expect
        .poll(async () => (await mediaRequests(page)).some((r) => r.kind === "storage"), {
          timeout: 15_000,
        })
        .toBe(true);
      const sent = await mediaRequests(page);
      const start = sent.find((r) => r.kind === "start")!;
      const storage = sent.find((r) => r.kind === "storage")!;
      expect(start.body).toMatchObject({ contentType: "image/jpeg", filename: "IMG_8791.jpg" });
      expect(storage.body.size).toBeLessThan(original.length);
      expect(storage.body.size).toBe(start.body.byteSize);
      // The harness measures the stored picture after the send: wait for it.
      await expect
        .poll(() => page.evaluate(() => window.__ambrosHarness!.lastStoredImageSize ?? null))
        .toEqual({ width: 2400, height: 1600 });
    });

    test("answering later from a picker: the picker steps aside and the tray can be reached", async ({
      page,
    }) => {
      await open(page, width, "branches");
      const crest = page.getByTestId("island-crest");
      await crest.getByRole("button", { name: /Choose photo|Change photo/ }).click();
      const picker = page.getByTestId("photo-picker-dialog");
      await picker.getByTestId("photo-picker-grid").waitFor();
      await picker.getByTestId("photo-picker-upload").click();
      const dialog = page.getByTestId("media-upload-dialog");
      // The questions are the only sheet on screen.
      await expect(picker).toBeHidden();
      await dialog.getByTestId("photo-file-input").setInputFiles(png("crest.png"));
      await dialog.getByRole("button", { name: "Answer later" }).click();
      await expect(dialog).toBeHidden();
      const tray = page.getByTestId("upload-tray");
      await expect(tray.getByTestId("upload-tray-summary")).toHaveText(
        "1 photo waiting for your answers",
        { timeout: 15_000 },
      );
      await expect(crest.getByTestId("island-crest-pending")).toContainText(
        "waiting for its answers",
      );
      // A real click on the tray: nothing covers it.
      await tray.getByRole("button", { name: "Answer questions" }).click();
      await expect(dialog).toBeVisible();
      await answer(dialog, "Are there people in the photo?", "No people");
      await answer(dialog, "Does this photo show alcohol?", "No");
      await answer(dialog, "Does it show tobacco or vaping?", "No");
      await answer(dialog, "Is this an old photo for the history pages?", "No");
      await answer(dialog, "Who owns this photo?", "Ambros");
      await dialog
        .getByLabel("Describe the photo for people who can't see it")
        .fill("Synthetic crest on white");
      await dialog.getByRole("button", { name: "Upload photo" }).click();
      await expect(crest.getByTestId("island-crest-current")).toHaveText(
        "Synthetic crest on white",
        { timeout: 15_000 },
      );
    });

    test("a portrait phone photo is turned upright by its EXIF tag before it's shrunk", async ({
      page,
    }) => {
      await open(page, width, "media");
      await page.getByTestId("photo-grid").waitFor();
      // A 3600 × 2400 JPEG whose EXIF says "turn 90° clockwise": it shows as 2400 × 3600.
      const jpeg = await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 3600;
        canvas.height = 2400;
        const context = canvas.getContext("2d")!;
        const gradient = context.createLinearGradient(0, 0, 3600, 2400);
        gradient.addColorStop(0, "#1d4e89");
        gradient.addColorStop(1, "#f4a259");
        context.fillStyle = gradient;
        context.fillRect(0, 0, 3600, 2400);
        // A red marker in the top-left corner: turned clockwise, it ends up top-right.
        context.fillStyle = "#ff0000";
        context.fillRect(0, 0, 300, 300);
        let seed = 11;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 4000; i++) {
          context.fillStyle = `hsl(${Math.floor(rand() * 360)}, 60%, 50%)`;
          context.beginPath();
          context.arc(rand() * 3600, rand() * 2400, 4 + rand() * 30, 0, Math.PI * 2);
          context.fill();
        }
        const blob = await new Promise<Blob>((resolve) =>
          canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.95),
        );
        const bytes = new Uint8Array(await blob.arrayBuffer());
        // APP1 Exif: big-endian TIFF, one IFD entry, Orientation (0x0112) = 6.
        const app1 = [
          0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00,
          0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06,
          0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        ];
        return [...bytes.slice(0, 2), ...app1, ...bytes.slice(2)];
      });
      await page.getByRole("button", { name: "Add photos" }).click();
      await page
        .getByTestId("media-upload-dialog")
        .getByTestId("photo-file-input")
        .setInputFiles({
          name: "IMG_PORTRAIT.jpeg",
          mimeType: "image/jpeg",
          buffer: Buffer.from(jpeg),
        });
      await expect
        .poll(() => page.evaluate(() => window.__ambrosHarness!.lastStoredImageSize ?? null), {
          timeout: 15_000,
        })
        .toEqual({ width: 1600, height: 2400 });
      const [topLeft, topRight] = (await page.evaluate(
        () => window.__ambrosHarness!.lastStoredCornersRed,
      ))!;
      expect(topRight).toBeGreaterThan(200);
      expect(topLeft).toBeLessThan(200);
    });

    test("a transparent PNG over 2400px stays a PNG, and stays transparent", async ({ page }) => {
      await open(page, width, "media");
      await page.getByTestId("photo-grid").waitFor();
      const png4800 = await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 4800;
        canvas.height = 1200;
        const context = canvas.getContext("2d")!;
        // A logo on a see-through background.
        let seed = 5;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 3000; i++) {
          context.fillStyle = `hsla(${Math.floor(rand() * 360)}, 70%, 45%, 0.9)`;
          context.beginPath();
          context.arc(600 + rand() * 3600, 200 + rand() * 800, 4 + rand() * 24, 0, Math.PI * 2);
          context.fill();
        }
        const blob = await new Promise<Blob>((resolve) =>
          canvas.toBlob((b) => resolve(b!), "image/png"),
        );
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      await page.getByRole("button", { name: "Add photos" }).click();
      await page
        .getByTestId("media-upload-dialog")
        .getByTestId("photo-file-input")
        .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(png4800) });
      await expect
        .poll(async () => (await mediaRequests(page)).some((r) => r.kind === "storage"), {
          timeout: 15_000,
        })
        .toBe(true);
      const sent = await mediaRequests(page);
      expect(sent.find((r) => r.kind === "start")!.body).toMatchObject({
        contentType: "image/png",
        filename: "logo.png",
      });
      await expect
        .poll(() => page.evaluate(() => window.__ambrosHarness!.lastStoredImageSize ?? null))
        .toEqual({ width: 2400, height: 600 });
      expect(await page.evaluate(() => window.__ambrosHarness!.lastStoredCornerAlpha)).toBe(0);
    });

    test("leaving the page while a photo is still on its way asks first", async ({ page }) => {
      await open(page, width, "media");
      await page.getByTestId("photo-grid").waitFor();
      await page.getByRole("button", { name: "Add photos" }).click();
      const dialog = page.getByTestId("media-upload-dialog");
      await dialog.getByTestId("photo-file-input").setInputFiles(png("pier.png"));
      await dialog.getByRole("button", { name: "Answer later" }).click();
      const asked = page.waitForEvent("dialog");
      await page.close({ runBeforeUnload: true });
      const prompt = await asked;
      expect(prompt.type()).toBe("beforeunload");
      await prompt.dismiss();
    });
  });
}
