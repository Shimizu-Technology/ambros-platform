import { expect, test, type Page, type Request, type Route } from "@playwright/test";
import { catalogBody, stubCatalog } from "./fixtures/current-catalog";

// p2.05: the Scan tab on the live claims API (PR #54 contract), stubbed. Hermetic: the build's API
// and media hosts are `.invalid`, and every API call is stubbed here or aborted by the catch-all.
// The code and the account below are synthetic.

const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";
const TYPED = "7k2m 9qxr-4htw 3n8d-pz6v 1bc5-je0a";

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-1",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
  refresh_token_expires_at: "2099-01-01T00:00:00Z",
};

const CONSUMER = {
  public_reference: "cg_synthetic",
  status: "active",
  phone_masked: "•••-•••-0000",
  age_verified: true,
  sms_marketing_opt_in: false,
};

const claimed = (points: number, balance: number, replayed = false) => ({
  status: "claimed",
  replayed,
  points_earned: points,
  balance,
  claimed_at: "2026-12-09T00:00:00Z",
  brand: { name: "Synthetic Brand", slug: "synthetic-brand" },
});

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

/** The sheet has finished sliding in (phone: translateY(0); desktop side sheet: none). */
async function sheetSettled(page: Page) {
  const sheet = page.getByTestId("sheet");
  await expect(sheet).toHaveClass(/open/);
  await expect
    .poll(() => sheet.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

/** Stands in for the Cloudflare Turnstile script, as in current-drop-shell.spec.ts. */
async function stubTurnstile(page: Page) {
  await page.addInitScript(() => {
    let renders = 0;
    (window as unknown as { turnstile: unknown }).turnstile = {
      render(_el: HTMLElement, opts: { callback: (t: string) => void }) {
        renders += 1;
        const n = renders;
        setTimeout(() => opts.callback(`tok-${n}`), 50);
        return `w${n}`;
      },
      reset() {},
      remove() {},
    };
  });
}

/**
 * A member signed in earlier on this device: the app's "signed in" flag is set, and the API's
 * httpOnly cookie (which the app never sees) is the session. Each refresh hands out a new access
 * token (`synthetic-access-N`), and what the app sends to refresh is recorded in order: never a
 * body, since the token is the cookie.
 */
async function signedIn(page: Page, balance: number) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("cg_rewards_member_v1")) {
      localStorage.setItem("cg_rewards_member_v1", "1");
    }
  });
  const refreshesSent: unknown[] = [];
  await page.route("**/api/v1/rewards/token/refresh", (route) => {
    refreshesSent.push(route.request().postData());
    const n = refreshesSent.length;
    return json(route, 200, { session: { ...SESSION, access_token: `synthetic-access-${n}` } });
  });
  await page.route("**/api/v1/rewards/me", (route) =>
    json(route, 200, { consumer: CONSUMER, age_verified: true, points_balance: balance }),
  );
  return refreshesSent;
}

/** Stubs the claim endpoint with `replies` in order and records each request. */
async function stubClaims(page: Page, replies: Array<[number, unknown]>) {
  const requests: Request[] = [];
  await page.route("**/api/v1/rewards/claims", (route) => {
    requests.push(route.request());
    const [status, body] = replies.shift() ?? [500, { error: "unexpected" }];
    return json(route, status, body);
  });
  return requests;
}

/**
 * Every URL the page shows, plus every request URL the page makes and every Referer it sends
 * (as `referer:<value>`, so a leaked code in a Referer is caught even though the landing URL
 * itself is allowed).
 */
function watchUrls(page: Page) {
  const seen: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) seen.push(frame.url());
  });
  page.on("request", (req) => {
    seen.push(req.url());
    const referer = req.headers().referer;
    if (referer) seen.push(`referer:${referer}`);
  });
  return seen;
}

/**
 * Nothing after the first load carries the code: no address-bar URL, no request URL, no
 * Referer header, no storage.
 * `landing` is the printed link the test opened; its own request and first navigation (two
 * entries at most) are the only ones allowed to contain the code.
 */
async function expectCodeNowhere(page: Page, seen: string[], landing?: string, code = CODE) {
  let allowance = landing ? 2 : 0;
  for (const url of seen) {
    if (allowance > 0 && landing && url.endsWith(landing)) {
      allowance -= 1;
      continue;
    }
    expect(url, "a URL or Referer carried the code").not.toContain(code);
  }
  expect(page.url()).not.toContain(code);
  expect(new URL(page.url()).hash).toBe("");
  const stored = await page.evaluate(
    () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }),
  );
  expect(stored).not.toContain(code);
}

/** The header's points chip. Phones hide the header on the full-screen Scan tab, so read its text. */
const headerPoints = (page: Page) => page.getByTestId("site-header").locator(".ptschip b");

test.beforeEach(async ({ page }) => {
  await stubTurnstile(page);
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  // Catch-all: any API call a test doesn't stub fails fast. Later routes take precedence.
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  // The Rewards shop catalog (p2.06) is live in this build too.
  await stubCatalog(page);
  await page.setViewportSize({ width: 390, height: 844 });
});

test.describe("signed-in member", () => {
  test("a legacy scan names Ambros HQ when no contact was supplied", async ({ page }) => {
    await signedIn(page, 40);
    await stubClaims(page, [[404, { code: "legacy_unavailable" }]]);
    await page.goto("/?qr=SYN-aBc123456789");
    await expect(page.getByTestId("scan-failed")).toContainText(
      "Call Ambros HQ at +1 (671) 477-1826",
    );
  });

  for (const rate of [10, null]) {
    test(`scan keeps the server award with a display rate of ${rate}`, async ({ page }) => {
      await stubCatalog(page, () => ({ ...catalogBody(), points_per_pack: rate }));
      await signedIn(page, 5);
      await stubClaims(page, [[200, claimed(15, 20)]]);
      await page.goto(`/scan#code=${CODE}`);
      await expect(page.getByTestId("scan-plus")).toHaveText("+15");
      const say = page.getByTestId("scan-say");
      await expect(say).toContainText("20 to the Fōkai towel");
      if (rate) await expect(say).toContainText("2 more packs to go.");
      else await expect(say.locator("small")).toHaveCount(0);
    });
  }
  for (const width of [390, 1280]) {
    test(`legacy landing offers support while batches move at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await signedIn(page, 40);
      await page.route("**/api/v1/public/current_legal_pages", (route) =>
        json(route, 200, { member_support: { email: "help@current-e2e.test" } }),
      );
      await stubClaims(page, [[404, { code: "legacy_unavailable" }]]);
      await page.goto("/?qr=SYN-aBc123456789");
      const failed = page.getByTestId("scan-failed");
      await expect(failed.locator("..")).toHaveCSS("opacity", "1");
      await expect(failed).toContainText("We’re moving Rewards");
      await expect(failed).toContainText("Contact Current Guam at help@current-e2e.test");
      await expect(headerPoints(page)).toHaveText("40");
      expect(await failed.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (process.env.LEGACY_EVIDENCE) {
        await page.screenshot({ path: `${process.env.LEGACY_EVIDENCE}/migration-${width}.png` });
      }
    });
  }

  test("a printed-QR scan counts up the real points and sets the new balance", async ({ page }) => {
    await signedIn(page, 135);
    const claims = await stubClaims(page, [[200, claimed(25, 160)]]);
    const seen = watchUrls(page);
    await page.goto(`/scan#code=${CODE}`);

    await expect(page.getByTestId("scan-result")).toBeVisible();
    await expect(page.getByTestId("scan-plus")).toHaveText("+25");
    await expect(page.getByTestId("scan-balance")).toHaveText("160");
    await expect(page.getByTestId("scan-say")).toHaveClass(/\bin\b/);
    await expect(page.getByText("Points added")).toBeVisible();
    await expect(headerPoints(page)).toHaveText("160");

    expect(claims).toHaveLength(1);
    expect(claims[0]!.url()).toMatch(/\/api\/v1\/rewards\/claims$/);
    expect(claims[0]!.postDataJSON()).toEqual({ code: CODE });
    expect(claims[0]!.headers().authorization).toBe(`Bearer ${SESSION.access_token}`);
    await expectCodeNowhere(page, seen, `/scan#code=${CODE}`);

    // The Rewards ladder reads the same balance.
    await page.getByRole("link", { name: "Rewards" }).first().click();
    await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("160");
    await expect(page.getByTestId("rewards-to-next")).toBeVisible();
  });

  test("the same member's retry replays with no new points", async ({ page }) => {
    await signedIn(page, 160);
    await stubClaims(page, [[200, claimed(25, 160, true)]]);
    await page.goto(`/scan#code=${CODE}`);
    const failed = page.getByTestId("scan-failed");
    await expect(failed).toContainText("Already scanned");
    await expect(failed).toContainText("That code is already on your account.");
    await expect(page.getByTestId("scan-result")).toHaveCount(0);
    await expect(headerPoints(page)).toHaveText("160");
  });

  test("409: another member already claimed it", async ({ page }) => {
    await signedIn(page, 40);
    await stubClaims(page, [
      [409, { error: "already_claimed", code: "already_claimed", message: "Already claimed" }],
    ]);
    await page.goto(`/scan#code=${CODE}`);
    await expect(page.getByTestId("scan-failed")).toContainText("Already claimed");
    await expect(page.getByTestId("scan-failed")).toContainText("Each code counts once.");
    await expect(headerPoints(page)).toHaveText("40");
  });

  for (const code of ["qr_code_expired", "qr_code_void"]) {
    test(`410 ${code}: the code no longer works`, async ({ page }) => {
      await signedIn(page, 40);
      await stubClaims(page, [[410, { error: "gone", code, message: "x" }]]);
      await page.goto(`/scan#code=${CODE}`);
      await expect(page.getByTestId("scan-failed")).toContainText(
        code === "qr_code_void" ? "This code is no longer valid" : "This code has expired",
      );
      await page.getByRole("button", { name: "Scan another" }).click();
      await expect(page.getByTestId("scan-failed")).toHaveCount(0);
    });
  }

  test("an expired access token is refreshed once and the claim retried", async ({ page }) => {
    const refreshes = await signedIn(page, 50);
    const claims = await stubClaims(page, [
      [401, { error: "unauthorized", code: "invalid_consumer_token" }],
      [200, claimed(10, 60)],
    ]);
    await page.goto(`/scan#code=${CODE}`);
    await expect(page.getByTestId("scan-balance")).toHaveText("60");
    expect(claims).toHaveLength(2);
    expect(claims[1]!.postDataJSON()).toEqual({ code: CODE });
    // Restore refreshed once, the 401 once more (both by cookie, no body), and the retry used the
    // new access token.
    expect(refreshes).toEqual([null, null]);
    expect(claims[0]!.headers().authorization).toBe("Bearer synthetic-access-1");
    expect(claims[1]!.headers().authorization).toBe("Bearer synthetic-access-2");
    expect(await page.evaluate(() => localStorage.getItem("cg_rewards_member_v1"))).toBe("1");
    const stored = await page.evaluate(
      () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }),
    );
    expect(stored).not.toContain("synthetic-access");

    // The Drop tab's points strip ("N to next" / "N away") follows the new balance.
    await page.getByTestId("tab-drop").click();
    const strip = page.getByTestId("points-strip");
    await expect(strip.locator(".pr-v b")).toHaveText("60");
    await expect(strip).toContainText(/\d+ (away from the drop|to the \w)/);
  });

  test("typing an older code preserves printed case", async ({ page }) => {
    const code = "SYN-aBc123456789";
    await signedIn(page, 0);
    const claims = await stubClaims(page, [[200, claimed(10, 10)]]);
    const seen = watchUrls(page);
    await page.goto("/scan");
    await expect(headerPoints(page)).toHaveText("0");
    await page.getByRole("button", { name: "Type the code instead" }).click();
    await sheetSettled(page);
    await page.getByLabel("12-pack code").fill(code);
    await page.getByRole("button", { name: "Add my points" }).click();
    await expect(page.getByTestId("scan-plus")).toHaveText("+10");
    expect(claims[0]!.postDataJSON()).toEqual({ code, source: "legacy" });
    await expectCodeNowhere(page, seen, undefined, code);
  });

  test("the typed code posts the same way", async ({ page }) => {
    await signedIn(page, 0);
    const claims = await stubClaims(page, [[200, claimed(10, 10)]]);
    const seen = watchUrls(page);
    await page.goto("/scan");
    await expect(headerPoints(page)).toHaveText("0");
    // A live member gets the camera prompt and the typed fallback, not the demo shutter.
    await expect(page.getByTestId("scan-shutter")).toHaveCount(0);
    await page.getByRole("button", { name: "Type the code instead" }).click();
    await sheetSettled(page);
    await page.getByLabel("12-pack code").fill(TYPED);
    await page.getByRole("button", { name: "Add my points" }).click();
    await expect(page.getByTestId("scan-plus")).toHaveText("+10");
    await expect(page.getByText("Your first points are in")).toBeVisible();
    expect(claims[0]!.postDataJSON()).toEqual({ code: CODE });
    await expectCodeNowhere(page, seen);
  });
});

test.describe("signed-out visitor", () => {
  test("legacy landing signs in, then claims the exact code once", async ({ page }) => {
    const code = "SYN-aBc123456789";
    const landing = `/?qr=${code}`;
    await page.route("**/api/v1/rewards/otp", (route) =>
      json(route, 202, { status: "otp_sent", preview_mode: true, expires_in_seconds: 600 }),
    );
    await page.route("**/api/v1/rewards/otp/verify", (route) =>
      json(route, 200, { session: SESSION, consumer: CONSUMER, age_verified: true }),
    );
    await page.route("**/api/v1/rewards/me", (route) =>
      json(route, 200, { consumer: CONSUMER, age_verified: true, points_balance: 0 }),
    );
    const claims = await stubClaims(page, [[200, claimed(35, 35)]]);
    const seen = watchUrls(page);
    await page.goto(landing);
    await expect(page).toHaveURL(/\/scan$/);
    await sheetSettled(page);
    expect(claims).toHaveLength(0);
    await page.getByRole("button", { name: "Already a member? Sign in" }).click();
    await page.getByTestId("join-method-phone").click();
    await page.getByLabel("Mobile number", { exact: true }).fill("6710000000");
    await page.getByRole("button", { name: "Text me a code" }).click();
    await page.getByLabel("6-digit code").fill("246810");
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByTestId("scan-plus")).toHaveText("+35");
    await expect(page.getByTestId("scan-balance")).toHaveText("35");
    expect(claims).toHaveLength(1);
    expect(claims[0]!.postDataJSON()).toEqual({ code, source: "legacy" });
    expect(claims[0]!.headers().authorization).toBe(`Bearer ${SESSION.access_token}`);
    await expectCodeNowhere(page, seen, landing, code);
  });

  test("a malformed legacy landing is scrubbed without opening Join", async ({ page }) => {
    const claims = await stubClaims(page, []);
    await page.goto("/?qr=invalid");
    await expect(page).toHaveURL(/\/scan$/);
    await expect(page.getByTestId("scan-failed")).toContainText("Code not recognized");
    await expect(page.getByTestId("join-form")).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem("cg_pending_scan_v1"))).toBeNull();
    expect(claims).toHaveLength(0);
  });

  for (const legacy of [false, true]) {
    const title = legacy ? "legacy path → reload during OTP → Join" : "/s/{code} → Join";
    test(title + " → the code is claimed automatically", async ({ page }) => {
      const code = legacy ? "Test-aBc123" : CODE;
      const landing = legacy ? "/c/" + code : "/s/" + code;
      await page.route("**/api/v1/rewards/signup", (route) =>
        json(route, 202, {
          status: "otp_sent",
          message: "sent",
          preview_mode: true,
          expires_in_seconds: 600,
          sandbox_otp: "246810",
        }),
      );
      await page.route("**/api/v1/rewards/otp/verify", (route) =>
        json(route, 200, { session: SESSION, consumer: CONSUMER, age_verified: true }),
      );
      await page.route("**/api/v1/rewards/me", (route) =>
        json(route, 200, { consumer: CONSUMER, age_verified: true, points_balance: 0 }),
      );
      const claims = await stubClaims(page, [[200, claimed(10, 10)]]);
      const seen = watchUrls(page);

      await page.goto(landing);
      await expect(page).toHaveURL(/\/scan$/);
      const form = page.getByTestId("join-form");
      await expect(form).toContainText("Join or sign in to keep the points from that scan.");
      expect(claims).toHaveLength(0);

      if (!legacy) {
        // Dismissing Join keeps the scan until the visitor taps Cancel scan.
        await sheetSettled(page);
        await page.getByTestId("sheet").getByRole("button", { name: "Close" }).click();
        await page
          .getByTestId("scan-held")
          .getByRole("button", { name: "Join or sign in" })
          .click();
      }

      async function requestJoinCode() {
        await sheetSettled(page);
        await page.getByLabel("Mobile number", { exact: true }).fill("6710000000");
        await page.getByLabel("Month, 2 digits").fill("01");
        await page.getByLabel("Day, 2 digits").fill("15");
        await page.getByLabel("Year, 4 digits").fill("1990");
        await page.getByText("I’m 21 or older and live in Guam.").click();
        await page.getByRole("button", { name: "Text me a code" }).click();
        await expect(page.getByLabel("6-digit code")).toBeVisible();
      }
      await requestJoinCode();
      if (legacy) {
        // Reload discards the OTP form and contact details, but keeps the pending scan.
        expect(await page.evaluate(() => sessionStorage.getItem("cg_pending_scan_v1"))).toContain(
          code,
        );
        await page.reload();
        await expect(page).toHaveURL(/\/scan$/);
        await requestJoinCode();
        expect(claims).toHaveLength(0);
      }
      await page.getByLabel("6-digit code").fill("246810");
      await page.getByRole("button", { name: "Verify" }).click();

      // No extra tap: the claim fires as soon as the member is in.
      await expect(page.getByTestId("scan-plus")).toHaveText("+10");
      await expect(page.getByTestId("scan-balance")).toHaveText("10");
      await expect(page.getByText("Your first points are in")).toBeVisible();
      await expect(headerPoints(page)).toHaveText("10");
      expect(claims).toHaveLength(1);
      expect(claims[0]!.postDataJSON()).toEqual(legacy ? { code, source: "legacy" } : { code });
      expect(claims[0]!.headers().authorization).toBe(`Bearer ${SESSION.access_token}`);
      await expectCodeNowhere(page, seen, landing, code);
    });
  }
});
