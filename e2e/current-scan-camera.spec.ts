import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";

// The Scan tab's in-app camera, end to end in Chromium with a fake camera: Chromium plays a
// generated video of a QR (our short link, or a lookalike host) as the camera. Hermetic like
// current-scan-claims.spec.ts: the build's hosts are `.invalid`, every API call is stubbed or
// aborted, and the code and account are synthetic. WebKit has no fake-camera flags, so the iPhone
// check is a manual real-iPhone run (steps in the PR).

const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";
const qr = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures/current-scan-qr.json"), "utf8"),
) as Record<"ours" | "lookalike", { value: string; modules: string[] }>;

/** A still 480x360 Y4M video of `modules` (1 = dark), centred with a white quiet zone. */
function qrVideo(modules: string[], name: string): string {
  const W = 480;
  const H = 360;
  const scale = Math.floor((H - 40) / (modules.length + 8));
  const size = modules.length * scale;
  const x0 = Math.floor((W - size) / 2);
  const y0 = Math.floor((H - size) / 2);
  const y = Buffer.alloc(W * H, 235);
  modules.forEach((row, r) => {
    for (let c = 0; c < row.length; c += 1) {
      if (row[c] !== "1") continue;
      for (let dy = 0; dy < scale; dy += 1) {
        y.fill(
          16,
          (y0 + r * scale + dy) * W + x0 + c * scale,
          (y0 + r * scale + dy) * W + x0 + (c + 1) * scale,
        );
      }
    }
  });
  const chroma = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, chroma]);
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "current-scan-cam-")),
    `${name}.y4m`,
  );
  fs.writeFileSync(
    file,
    Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]),
  );
  return file;
}

const VIDEOS = {
  ours: qrVideo(qr.ours.modules, "ours"),
  lookalike: qrVideo(qr.lookalike.modules, "lookalike"),
};

test.afterAll(() => {
  for (const file of Object.values(VIDEOS)) {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});

/**
 * A page in its own Chromium whose camera plays `file`. The fake-camera flags are launch flags, so
 * each test launches the browser itself (Playwright can't set them per describe).
 */
async function cameraPage(
  playwright: typeof import("@playwright/test"),
  baseURL: string | undefined,
  file: string,
): Promise<{ browser: Browser; page: Page }> {
  const browser = await playwright.chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-video-capture=${file}`,
    ],
  });
  const context = await browser.newContext({
    baseURL,
    permissions: ["camera"],
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    (window as unknown as { turnstile: unknown }).turnstile = {
      render: () => "w1",
      reset() {},
      remove() {},
    };
  });
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
  return { browser, page };
}

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-1",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
  refresh_token: "cgr_synthetic",
  refresh_token_expires_at: "2099-01-01T00:00:00Z",
};

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

/** A member signed in earlier in this tab, with `balance` points; returns the claim requests. */
async function signedInWithClaims(page: Page, balance: number) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("cg_rewards_refresh_v1")) {
      sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_stub");
    }
  });
  await page.route("**/api/v1/rewards/token/refresh", (route) =>
    json(route, 200, { session: SESSION }),
  );
  await page.route("**/api/v1/rewards/me", (route) =>
    json(route, 200, {
      consumer: {
        public_reference: "cg_synthetic",
        status: "active",
        phone_masked: "•••-•••-0000",
        age_verified: true,
        sms_marketing_opt_in: false,
      },
      age_verified: true,
      points_balance: balance,
    }),
  );
  const claims: unknown[] = [];
  await page.route("**/api/v1/rewards/claims", (route) => {
    claims.push(route.request().postDataJSON());
    return json(route, 200, {
      status: "claimed",
      replayed: false,
      points_earned: 10,
      balance: balance + 10,
      claimed_at: "2026-12-09T00:00:00Z",
      brand: { name: "Synthetic Brand", slug: "synthetic-brand" },
    });
  });
  return claims;
}

/** Records every camera stream the page opens, so a test can check each track ended. */
async function recordStreams(page: Page, { noBarcodeDetector = false } = {}) {
  await page.addInitScript((dropDetector) => {
    const w = window as unknown as { __streams: MediaStream[]; BarcodeDetector?: unknown };
    w.__streams = [];
    if (dropDetector) delete w.BarcodeDetector;
    const md = navigator.mediaDevices;
    const original = md.getUserMedia.bind(md);
    md.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      w.__streams.push(stream);
      return stream;
    };
  }, noBarcodeDetector);
}

const streams = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __streams: MediaStream[] }).__streams.map((s) =>
      s.getTracks().map((t) => t.readyState),
    ),
  );

test.beforeEach(({ browserName }) => {
  test.skip(
    browserName === "webkit",
    "WebKit has no fake camera; the iPhone run is manual (see the PR).",
  );
});

test.describe("our printed QR", () => {
  for (const decoder of ["the browser's decoder", "jsQR"] as const) {
    test(`is read with ${decoder}, claimed once, and the camera stops`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await cameraPage(playwright, baseURL, VIDEOS.ours);
      try {
        const claims = await signedInWithClaims(page, 30);
        await recordStreams(page, { noBarcodeDetector: decoder === "jsQR" });
        const response = await page.goto("/scan");
        expect(response?.headers()["permissions-policy"]).toBe("camera=(self)");
        await expect(page.getByTestId("scan-how")).toBeVisible();
        // Nothing touches the camera before the tap.
        expect(await streams(page)).toEqual([]);

        await page.getByRole("button", { name: "Scan with camera" }).click();
        await expect(page.getByTestId("scan-result")).toBeVisible();
        await expect(page.getByTestId("scan-plus")).toHaveText("+10");
        expect(claims).toEqual([{ code: CODE }]);

        const tracks = await streams(page);
        expect(tracks.length).toBe(1);
        expect(tracks.flat().every((state) => state === "ended")).toBe(true);
        await expect(page.getByTestId("scan-cam")).toBeHidden();
        expect(page.url()).not.toContain(CODE);
        const stored = await page.evaluate(
          () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }),
        );
        expect(stored).not.toContain(CODE);
      } finally {
        await browser.close();
      }
    });
  }
});

test.describe("a QR on a lookalike host", () => {
  test("is ignored with a hint; leaving the tab stops the camera", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await cameraPage(playwright, baseURL, VIDEOS.lookalike);
    try {
      const claims = await signedInWithClaims(page, 30);
      await recordStreams(page, { noBarcodeDetector: true });
      const requests: string[] = [];
      page.on("request", (req) => requests.push(req.url()));
      await page.goto("/scan");
      await page.getByRole("button", { name: "Scan with camera" }).click();

      await expect(page.getByTestId("scan-not-ours")).toHaveText("That’s not a Current Guam code.");
      await expect(page.getByTestId("scan-cam")).toBeVisible();
      expect(claims).toEqual([]);
      // The decoded URL is never fetched, opened or shown.
      expect(requests.some((url) => url.includes("example.com"))).toBe(false);
      await expect(page.locator("body")).not.toContainText("example.com");
      expect((await streams(page)).flat()).toEqual(["live"]);

      await page.getByRole("link", { name: "Rewards" }).first().click();
      await expect(page).toHaveURL(/\/rewards$/);
      // The URL changes before React unmounts the Scan tab; the unmount stops the track.
      await expect.poll(async () => (await streams(page)).flat()).toEqual(["ended"]);
    } finally {
      await browser.close();
    }
  });
});
