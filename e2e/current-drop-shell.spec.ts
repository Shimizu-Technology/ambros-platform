import { expect, test, type Page, type Route } from "@playwright/test";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
import { relativeFeed, stubEventsFeed } from "./fixtures/current-events";
import { promotionRow, stubPromotionsFeed } from "./fixtures/current-promotions";

// p2.01: Current Guam "Drop" shell. Hermetic: the build's API and media hosts are `.invalid`, and
// every Rewards API call is stubbed here. No real phone numbers or birth dates of real people.

const API = "**/api/v1/rewards/**";
const ROUTES = [
  "/",
  "/events",
  "/scan",
  "/rewards",
  "/rewards/shop/hats",
  "/terms",
  "/privacy",
  "/rules",
];

async function blockMedia(page: Page) {
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
}

/** The sheet has finished sliding in (phone: translateY(0); desktop side sheet: none). */
async function sheetSettled(page: Page) {
  const sheet = page.getByTestId("sheet");
  await expect(sheet).toHaveClass(/open/);
  await expect
    .poll(() => sheet.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

/** Fills Join only once the sheet is still, so no keystroke lands mid-animation. */
async function fillJoin(page: Page, dob: [string, string, string]) {
  await sheetSettled(page);
  await page.getByLabel("Mobile number", { exact: true }).fill("6710000000");
  await page.getByLabel("Month, 2 digits").fill(dob[0]);
  await page.getByLabel("Day, 2 digits").fill(dob[1]);
  await page.getByLabel("Year, 4 digits").fill(dob[2]);
  await page.getByText("I’m 21 or older and live in Guam.").click();
}

/**
 * Turnstile is on in the e2e build (Cloudflare's public always-pass test site key), as on the
 * preview site. This stub stands in for the Cloudflare script: each render gets a new widget id
 * and passes a fresh token (tok-1, tok-2, ...) a moment later. No network.
 */
async function stubTurnstile(page: Page) {
  await page.addInitScript(() => {
    const log = { renders: 0, removed: [] as string[] };
    (window as unknown as { __ts: typeof log }).__ts = log;
    (window as unknown as { turnstile: unknown }).turnstile = {
      render(_el: HTMLElement, opts: { callback: (t: string) => void }) {
        log.renders += 1;
        const n = log.renders;
        setTimeout(() => opts.callback(`tok-${n}`), 50);
        return `w${n}`;
      },
      reset() {},
      remove(id: string) {
        log.removed.push(id);
      },
    };
  });
}

test.beforeEach(async ({ page }) => {
  await stubPage(page);
});

/** What every page in this file starts with (beforeEach, and a second tab opened in a test). */
async function stubPage(page: Page) {
  await stubTurnstile(page);
  await blockMedia(page);
  // Catch-all: any API call a test doesn't stub fails fast instead of waiting on DNS. Routes added
  // later in a test take precedence over this one.
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  // The Rewards shop catalog (p2.06) is live in this build too.
  await stubCatalog(page);
  // The events feed (p2.02) is live in this build: serve a small synthetic list.
  await stubEventsFeed(page, () => relativeFeed());
  // So is the promotions feed (p2.03); drops stay demo until the p2.06 catalog.
  await stubPromotionsFeed(page, () => [
    promotionRow(1, { title: "Synthetic Watch Party Flyaway" }),
  ]);
}

test.describe("open browsing, no age gate", () => {
  for (const path of ROUTES) {
    test(`${path} keeps browsing open with only the closed sheet inert`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("#age-gate")).toHaveCount(0);
      await expect(page.locator("[inert]")).toHaveCount(1);
      await expect(page.getByTestId("sheet")).toHaveAttribute("inert", "");
      await expect(page.locator("[data-ag-reset]")).toHaveCount(0);
      expect(await page.textContent("body")).not.toMatch(
        /Verify age|Reset age gate|Enter your birth date to continue/i,
      );
      const cookies = await page.context().cookies();
      expect(cookies.map((c) => c.name)).not.toContain("cg_age");
    });
  }

  test("Scan names the packs before joining", async ({ page }) => {
    await page.goto("/scan");
    await expect(page.getByTestId("scan-stage")).toContainText(
      "Budweiser, Bud Light and Michelob Ultra 12-packs",
    );
  });

  test("alcohol events carry the 21+ event marker", async ({ page }) => {
    await page.goto("/events");
    await page.getByTestId("event-row-201").click();
    const sheet = page.getByTestId("sheet");
    await expect(sheet.getByText("21+ event. Bring a valid photo ID.")).toBeVisible();
    await expect(page).toHaveTitle("Event · Current Guam");
  });
});

test.describe("shell at phone and desktop widths", () => {
  for (const width of [375, 390, 1280]) {
    test(`no sideways scroll at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      for (const path of ROUTES) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const [scrollW, innerW] = await page.evaluate(() => [
          document.documentElement.scrollWidth,
          window.innerWidth,
        ]);
        expect(scrollW, `${path} at ${width}px`).toBeLessThanOrEqual(innerW);
      }
    });
  }

  test("bottom tabs switch screens with 44px targets on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    for (const [label, path] of [
      ["events", "/events"],
      ["scan", "/scan"],
      ["rewards", "/rewards"],
      ["drop", "/"],
    ] as const) {
      const tab = page.getByTestId(`tab-${label}`);
      const box = await tab.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await tab.click();
      await expect(page).toHaveURL(new RegExp(`${path === "/" ? "/$" : path}`));
      await expect(tab).toHaveAttribute("aria-current", "page");
    }
  });

  test("desktop shows the top nav and hides the tab bar", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await expect(page.locator(".tabbar")).toBeHidden();
    await page.locator(".dnav").getByRole("link", { name: "Rewards" }).click();
    await expect(page).toHaveURL(/\/rewards$/);
    await expect(page.getByRole("heading", { name: "The ladder" })).toBeVisible();
  });

  test("event chips are one scroll row that never wraps", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/events");
    const row = page.getByTestId("events-chips");
    await expect(row).toHaveCSS("flex-wrap", "nowrap");
    await expect(row).toHaveCSS("overflow-x", "auto");
    const chips = row.locator(".chip");
    const tops = await chips.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().top)),
    );
    expect(new Set(tops).size).toBe(1);
    for (const h of await chips.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height),
    )) {
      expect(h).toBeGreaterThanOrEqual(44);
    }
    await row.getByRole("button", { name: "This Weekend" }).click();
    await expect(row.getByRole("button", { name: "This Weekend" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page).toHaveURL(/filter=weekend/);
  });

  test("shop categories scroll in one row on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/rewards/shop/new");
    const row = page.getByTestId("shop-chips");
    await expect(row.locator(".chip").first()).toBeVisible();
    const tops = await row
      .locator(".chip")
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  });
});

test.describe("sheets", () => {
  test("open, then close by Escape, the close button and a swipe down", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/events");
    const sheet = page.getByTestId("sheet");
    const row = page.getByTestId("event-row-202");

    await row.click();
    await expect(sheet).toHaveClass(/open/);
    // The link goes through the API's click counter, which redirects to HafaGolf.
    await expect(sheet.getByRole("link", { name: /Register on HafaGolf/ })).toHaveAttribute(
      "href",
      "https://api.current-e2e.invalid/api/v1/public/outbound/events/202",
    );
    await page.keyboard.press("Escape");
    await expect(sheet).not.toHaveClass(/open/);

    await row.click();
    await expect(sheet).toHaveClass(/open/);
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).not.toHaveClass(/open/);

    await row.click();
    await expect(sheet).toHaveClass(/open/);
    // Let the slide-up finish so the grab bar is where the finger lands.
    await expect(sheet).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
    const grab = await page.getByTestId("sheet-grab").boundingBox();
    await page.mouse.move(grab!.x + grab!.width / 2, grab!.y + grab!.height / 2);
    await page.mouse.down();
    await page.mouse.move(grab!.x + grab!.width / 2, grab!.y + 260, { steps: 4 });
    await page.mouse.up();
    await expect(sheet).not.toHaveClass(/open/);
  });
});

test.describe("Join (live API, stubbed)", () => {
  test("an impossible date is caught before anything is sent", async ({ page }) => {
    let calls = 0;
    await page.route(API, (route) => {
      calls += 1;
      return route.abort();
    });
    await page.goto("/rewards");
    await page
      .getByTestId("rewards-pitch")
      .getByRole("button", { name: "Join, it’s free" })
      .click();
    await fillJoin(page, ["02", "30", "1995"]);
    await page.getByRole("button", { name: "Text me a code" }).click();
    await expect(page.getByTestId("join-error")).toHaveText(
      "That date doesn’t exist. Check the month and day.",
    );
    expect(calls).toBe(0);
  });

  test("under 21 gets a calm message and no code step", async ({ page }) => {
    let body: Record<string, unknown> | null = null;
    await page.route("**/api/v1/rewards/signup", async (route: Route) => {
      body = route.request().postDataJSON();
      await route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({ error: "age_requirement_not_met", code: "under_21", message: "x" }),
      });
    });
    await page.goto("/");
    await page.getByTestId("points-strip").getByRole("button", { name: "Join Rewards" }).click();
    await fillJoin(page, ["06", "15", "2010"]);
    await page.getByRole("button", { name: "Text me a code" }).click();
    await expect(page.getByTestId("join-under-21")).toBeVisible();
    await expect(page.getByText("Come see us when you hit the big 2‑1.")).toBeVisible();
    await expect(page.getByText("We didn’t save your birth date.")).toBeVisible();
    await expect(page.getByTestId("join-otp")).toHaveCount(0);
    expect(body).toMatchObject({ birth_date: "2010-06-15", phone: "+16710000000" });
    // Nothing about the birth date is kept in browser storage.
    const stored = await page.evaluate(
      () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }),
    );
    expect(stored).not.toContain("2010");
  });

  test("21+ joins by typing the code they were sent; no code is ever shown", async ({ page }) => {
    await page.route("**/api/v1/rewards/signup", (route) =>
      route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          status: "otp_sent",
          message: "sent",
          preview_mode: true,
          expires_in_seconds: 600,
          sandbox_otp: "246810",
        }),
      }),
    );
    await page.route("**/api/v1/rewards/otp/verify", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session: {
            token_type: "Bearer",
            access_token: "synthetic-access",
            access_token_expires_at: "2099-01-01T00:00:00Z",
            expires_in: 900,
            refresh_token_expires_at: "2099-01-01T00:00:00Z",
          },
          consumer: {
            public_reference: "cg_synthetic",
            status: "active",
            phone_masked: "•••-•••-0000",
            age_verified: true,
            sms_marketing_opt_in: false,
          },
          age_verified: true,
        }),
      }),
    );
    await page.goto("/rewards");
    await page
      .getByTestId("rewards-pitch")
      .getByRole("button", { name: "Join, it’s free" })
      .click();
    await fillJoin(page, ["01", "15", "1990"]);
    await page.getByRole("button", { name: "Text me a code" }).click();
    await expect(page.getByTestId("join-otp")).toBeVisible();
    await expect(page.getByTestId("sandbox-otp-banner")).toHaveCount(0);
    await expect(page.getByTestId("join-otp")).not.toContainText("246810");
    await page.getByLabel("6-digit code").fill("246810");
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByTestId("join-done")).toBeVisible();
    await expect(page.getByTestId("join-done-note")).toContainText(
      "Bud Family and Michelob Ultra 12-packs",
    );
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("rewards-points")).toBeVisible();
  });

  test("joins by email: no texts box, code by email, no phone sent", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const bodies: Record<string, unknown>[] = [];
    const sent = {
      status: "otp_sent",
      message: "If this email can get a code, we sent one. It expires in 10 minutes.",
      preview_mode: true,
      expires_in_seconds: 600,
    };
    for (const path of ["signup", "otp"]) {
      await page.route(`**/api/v1/rewards/${path}`, (route) => {
        bodies.push({ path, ...route.request().postDataJSON() });
        return route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify(sent),
        });
      });
    }
    await page.route("**/api/v1/rewards/otp/verify", (route) => {
      bodies.push({ path: "verify", ...route.request().postDataJSON() });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session: {
            token_type: "Bearer",
            access_token: "synthetic-access",
            access_token_expires_at: "2099-01-01T00:00:00Z",
            expires_in: 900,
            refresh_token_expires_at: "2099-01-01T00:00:00Z",
          },
          consumer: {
            public_reference: "cg_synthetic",
            status: "active",
            phone_masked: null,
            email: "member@example.test",
            email_verified: true,
            age_verified: true,
            sms_marketing_opt_in: false,
          },
          age_verified: true,
        }),
      });
    });
    await page.goto("/rewards");
    await page
      .getByTestId("rewards-pitch")
      .getByRole("button", { name: "Join, it’s free" })
      .click();
    await sheetSettled(page);
    // A phone: the choice is two 44px targets and nothing scrolls sideways.
    for (const id of ["join-method-phone", "join-method-email"]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.getByTestId("join-method-email").click();
    await expect(page.getByTestId("join-sms-opt-in")).toHaveCount(0);
    await page.getByLabel("Email", { exact: true }).fill("member@example.test");
    await page.getByLabel("Month, 2 digits").fill("01");
    await page.getByLabel("Day, 2 digits").fill("15");
    await page.getByLabel("Year, 4 digits").fill("1990");
    await page.getByText("I’m 21 or older and live in Guam.").click();
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(page.getByTestId("join-otp")).toContainText("member@example.test");
    await page.getByLabel("6-digit code").fill("135790");
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByTestId("join-done")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("site-footer")).toContainText("Signed in as member@example.test");

    expect(bodies[0]).toMatchObject({
      path: "signup",
      email: "member@example.test",
      birth_date: "1990-01-15",
    });
    expect(bodies[0]).not.toHaveProperty("phone");
    expect(bodies[0]).not.toHaveProperty("sms_marketing_opt_in", true);
    expect(bodies[1]).toEqual({ path: "verify", email: "member@example.test", code: "135790" });
  });
});

test.describe("staying signed in (B-10)", () => {
  test("a new tab is still signed in, by the API cookie; after sign-out it isn't", async ({
    page,
  }) => {
    const refreshes: Array<string | null> = [];
    const session = {
      token_type: "Bearer",
      access_token: "synthetic-access",
      access_token_expires_at: "2099-01-01T00:00:00Z",
      expires_in: 900,
      refresh_token_expires_at: "2099-01-01T00:00:00Z",
    };
    const consumer = {
      public_reference: "cg_synthetic",
      status: "active",
      phone_masked: "•••-•••-0000",
      age_verified: true,
      sms_marketing_opt_in: false,
    };
    let signedOut = false;
    // Page routes win over context routes (and beforeEach's catch-all is a page route), so each
    // tab gets these after its own stubs.
    const stubAuth = async (target: Page) => {
      await target.route("**/api/v1/rewards/otp", (route) =>
        route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({
            status: "otp_sent",
            message: "sent",
            preview_mode: true,
            expires_in_seconds: 600,
          }),
        }),
      );
      await target.route("**/api/v1/rewards/otp/verify", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ session, consumer, age_verified: true }),
        }),
      );
      await target.route("**/api/v1/rewards/token/refresh", (route) => {
        refreshes.push(route.request().postData());
        return signedOut
          ? route.fulfill({
              status: 401,
              contentType: "application/json",
              body: '{"code":"invalid_refresh_token"}',
            })
          : route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ session }),
            });
      });
      await target.route("**/api/v1/rewards/me", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ consumer, age_verified: true, points_balance: 40 }),
        }),
      );
      await target.route("**/api/v1/rewards/session", (route) => {
        signedOut = true;
        return route.fulfill({ status: 204 });
      });
    };
    await stubAuth(page);
    const api = page.context();

    await page.goto("/rewards");
    await page.getByTestId("site-header").getByRole("button", { name: "Join" }).click();
    await sheetSettled(page);
    await page.getByRole("button", { name: "Already a member? Sign in" }).click();
    await page.getByLabel("Mobile number", { exact: true }).fill("6710000000");
    await page.getByRole("button", { name: "Text me a code" }).click();
    await page.getByLabel("6-digit code").fill("246810");
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("rewards-points")).toBeVisible();
    // No token is kept where page scripts can read it: only the signed-in flag.
    const stored = await page.evaluate(
      () => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }),
    );
    expect(stored).not.toContain("synthetic-access");
    expect(stored).toContain('"cg_rewards_member_v1":"1"');

    await page.close();
    const second = await api.newPage();
    await stubPage(second);
    await stubAuth(second);
    await second.goto("/rewards");
    await expect(second.getByTestId("rewards-points")).toBeVisible();
    expect(refreshes).toEqual([null]); // by cookie, never a token in the body

    await second.getByTestId("site-footer").getByRole("button", { name: "Sign out" }).click();
    await expect(
      second.getByTestId("site-header").getByRole("button", { name: "Join" }),
    ).toBeVisible();
    await second.close();

    const third = await api.newPage();
    await stubPage(third);
    await stubAuth(third);
    await third.goto("/rewards");
    await expect(
      third.getByTestId("site-header").getByRole("button", { name: "Join" }),
    ).toBeVisible();
    expect(refreshes).toEqual([null]); // a signed-out device doesn't ask
  });
});

test.describe("drop states and the scan moment", () => {
  test("before: countdown and Notify me sends a visitor to Join", async ({ page }) => {
    await page.goto("/?drop=before");
    await expect(page.getByTestId("drop-countdown")).toBeVisible();
    await page.getByTestId("notify-me").click();
    await expect(page.getByTestId("join-form")).toBeVisible();
  });

  test("live: N of M left and Redeem; over: falls back to the latest promotion", async ({
    page,
  }) => {
    await page.goto("/?drop=live");
    await expect(page.getByTestId("drop-left")).toHaveText("42 of 60 left");
    await expect(page.getByRole("button", { name: "Redeem · 100 pts" })).toBeVisible();
    const seg = page.getByTestId("demo-drop-state");
    await seg.getByRole("button", { name: "Over" }).click();
    await expect(page.getByTestId("drop-hero")).toHaveAttribute("data-phase", "over");
    await expect(page.getByTestId("drop-over")).toHaveText("Check here for the next drop.");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Synthetic Watch Party Flyaway",
    );
  });

  test("scan count-up shows its end state at once under reduced motion", async ({ browser }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await context.newPage();
      // A fresh context skips beforeEach's routes, so block media and the API here too.
      await blockMedia(page);
      await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
      // The Rewards shop catalog (p2.06) is live in this build too.
      await stubCatalog(page);
      await page.goto("/scan?as=member");
      await page.getByTestId("scan-shutter").click();
      await expect(page.getByTestId("scan-result")).toBeVisible();
      await expect(page.getByTestId("scan-plus")).toHaveText("+10");
      await expect(page.getByTestId("scan-balance")).toHaveText("95");
      await expect(page.getByTestId("scan-say")).toHaveClass(/\bin\b/);
      await expect(page.getByTestId("scan-say")).toContainText("5 away from the drop");
      await expect(page.getByTestId("scan-bar")).toHaveAttribute("style", /scaleX\(0\.95\)/);
    } finally {
      await context.close();
    }
  });
});

test.describe("printed QR landing (PR #54 contract) and CSP", () => {
  const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";

  test("/scan#code= is stripped from the URL at once and a visitor is asked to join", async ({
    page,
  }) => {
    await page.goto(`/scan#code=${CODE}`);
    await expect(page.getByTestId("join-form")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/scan");
    expect(new URL(page.url()).hash).toBe("");
    expect(page.url()).not.toContain(CODE);
    await expect(page.locator('meta[name="referrer"][content="no-referrer"]')).toHaveCount(1);
  });

  test("an in-app /s/:code lands on /scan with no code in the URL", async ({ page }) => {
    await page.goto(`/s/${CODE}`);
    await expect(page.getByTestId("join-form")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/scan");
    expect(page.url()).not.toContain(CODE);
  });

  test("a demo member's typed 28-character code earns points", async ({ page }) => {
    await page.goto("/scan?as=member");
    await page.getByRole("button", { name: "Type the code instead" }).click();
    await sheetSettled(page);
    await page.getByLabel("12-pack code").fill("7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    await page.getByRole("button", { name: "Add my points" }).click();
    await expect(page.getByTestId("scan-result")).toBeVisible();
  });

  test("the app is served under a CSP with no inline-script keyword", async ({ page }) => {
    const response = await page.goto("/");
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toMatch(/script-src 'self' https:\/\/challenges\.cloudflare\.com/);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    await expect(page.getByTestId("drop-hero")).toBeVisible();
  });
});

test.describe("Turnstile across Join, Sign in and the code step", () => {
  test("each phone step gets a fresh widget and token; a spent token is never resent", async ({
    page,
  }) => {
    const sentTokens: unknown[] = [];
    await page.route("**/api/v1/rewards/otp", async (route) => {
      sentTokens.push(route.request().postDataJSON()?.turnstile_token);
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          status: "otp_sent",
          message: "sent",
          preview_mode: true,
          expires_in_seconds: 600,
        }),
      });
    });
    const renders = () =>
      page.evaluate(() => (window as unknown as { __ts: { renders: number } }).__ts.renders);

    await page.goto("/rewards");
    await page
      .getByTestId("rewards-pitch")
      .getByRole("button", { name: "Join, it’s free" })
      .click();
    await sheetSettled(page);
    await expect.poll(renders).toBe(1);

    await page.getByRole("button", { name: "Already a member? Sign in" }).click();
    await expect.poll(renders).toBe(2);
    await page.getByLabel("Mobile number", { exact: true }).fill("6710000000");
    const send = page.getByTestId("join-signin").getByRole("button", { name: "Text me a code" });
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.getByTestId("join-otp")).toBeVisible();

    await page.getByRole("button", { name: "Send a new code" }).click();
    await expect(page.getByTestId("join-signin")).toBeVisible();
    await expect.poll(renders).toBe(3);
    await page.getByLabel("Mobile number", { exact: true }).fill("6710000000");
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.getByTestId("join-otp")).toBeVisible();

    expect(sentTokens).toEqual(["tok-2", "tok-3"]);
  });
});

test("Drop restores keyboard focus to Join Rewards after Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const opener = page.getByTestId("points-strip").getByRole("button", { name: "Join Rewards" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await sheetSettled(page);
  await expect(page.locator("#suPhone")).toBeFocused();
  await expect(page.getByTestId("sheet")).not.toHaveAttribute("inert");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sheet")).toBeHidden();
  await expect(opener).toBeFocused();
});

test("route titles use only public screen labels", async ({ page }) => {
  for (const [route, title] of Object.entries({
    "/": "Drop",
    "/events": "Events",
    "/scan": "Scan",
    "/join": "Join Rewards",
    "/rewards": "Rewards",
    "/member": "Rewards",
    "/rewards/preferences": "Preferences",
    "/member/preferences": "Preferences",
    "/rewards/shop": "Shop",
    "/rewards/shop/hats": "Shop",
    "/terms": "Terms",
    "/privacy": "Privacy",
    "/rules": "Official Rules",
    "/missing": "Page not found",
  })) {
    await page.goto(route + "?ref=synthetic");
    await expect(page).toHaveTitle(title + " · Current Guam");
  }
});

test("a shared event keeps its address until Escape returns to the list", async ({ page }) => {
  await page.goto("/events/synthetic-201?ref=synthetic");
  await expect(page.getByTestId("event-sheet")).toBeVisible();
  await expect(page).toHaveURL(/\/events\/synthetic-201\?ref=synthetic$/);
  await expect(page).toHaveTitle("Event · Current Guam");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/events\?ref=synthetic$/);
  await expect(page).toHaveTitle("Events · Current Guam");

  await page.goto("/events/missing");
  const missing = page.getByRole("heading", { name: "This event isn’t available" });
  await expect(missing).toBeVisible();
  await expect(missing).toHaveCSS("color", "rgb(22, 22, 22)");
  await expect(missing).toHaveCSS("margin-bottom", "8px");
  await expect(page).toHaveURL(/\/events\/missing$/);
  await expect(page).toHaveTitle("Event · Current Guam");
  await page.getByRole("link", { name: "All events" }).click();
  await expect(page).toHaveURL(/\/events$/);
  await expect(page).toHaveTitle("Events · Current Guam");
});

test("promotion and reward detail titles survive data loading", async ({ page }) => {
  await page.goto("/promos/synthetic-promo-1");
  await expect(page.getByTestId("promo-sheet")).toBeVisible();
  await expect(page).toHaveTitle("Promotion · Current Guam");
  const item = catalogItems()[0]!;
  for (const prefix of ["/items", "/rewards/items"]) {
    await page.goto(`${prefix}/${item.id}?ref=synthetic`);
    await expect(page.getByTestId("item-detail")).toBeVisible();
    await expect(page).toHaveTitle("Reward item · Current Guam");
  }
});

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [1280, 800],
  [1536, 960],
] as const) {
  test(`Back keeps the list, item selection and Join context at ${width}px`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/events");
    const row = page.getByTestId("event-row-202");
    await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const y = await page.evaluate(() => scrollY);
    // WebKit doesn't focus buttons on click. Use keyboard activation there to test focus return.
    if (browserName === "webkit") await row.press("Enter");
    else await row.click();
    await expect(page.getByTestId("event-sheet")).toBeVisible();
    await expect(page).toHaveURL(/\/events\/synthetic-202$/);
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/events$/);
    await expect(row).toBeFocused();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
    await page.goForward();
    await expect(page.getByTestId("event-sheet")).toBeVisible();
    await page.goBack();
    await expect(row).toBeFocused();

    // Exercise the full photo height even though the suite blocks real media.
    await page.route("**/merch/bl-summer-tee.webp*", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#ddd"/></svg>',
      }),
    );
    await page.goto("/rewards/shop/shirts");
    const shirt = page.getByTestId("tile-bl-summer-tee");
    if (browserName === "webkit") await shirt.press("Enter");
    else await shirt.click();
    const size = page.getByRole("button", { name: "M", exact: true });
    await expect(size).toBeVisible();
    const photo = page.locator(".item-detail .p-mat img");
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalHeight)).toBe(900);
    if (width >= 390) {
      const bounds = (await size.boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(
        (await page.locator(".pbody .pfoot").boundingBox())!.y,
      );
    }
    await size.click();
    await page.locator(".pickup-locations summary").click();
    const locations = page.locator(".pickup-locations dl");
    await expect(locations).toContainText("Tamuning Pickup Point · Tamuning");
    await expect(locations).toContainText("10 AM – 12 PM");
    await locations.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
    const itemScroll = await page.locator(".pbody").evaluate((el) => el.scrollTop);
    expect(itemScroll).toBeGreaterThan(0);
    const join = page.getByRole("button", { name: "Join Rewards to redeem" });
    if (browserName === "webkit") await join.press("Enter");
    else await join.click();
    await expect(page.locator("#suPhone")).toBeFocused();
    await page.locator("#dobY").focus();
    // On macOS WebKit, Option-Tab includes checkboxes in keyboard navigation.
    await page.keyboard.press(
      browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab",
    );
    await expect(page.locator("#suAttest")).toBeFocused();
    await expect(async () => {
      const label = (await page.locator("label:has(#suAttest)").boundingBox())!;
      const close = (await page.locator(".pclose").boundingBox())!;
      expect(label.y).toBeGreaterThanOrEqual(close.y + close.height);
      expect(label.y + label.height).toBeLessThanOrEqual(
        (await page.locator(".pbody .pfoot").boundingBox())!.y,
      );
    }).toPass({ timeout: 3000 });
    await page.goBack();
    await expect(join).toBeFocused();
    await expect(size).toHaveAttribute("aria-pressed", "true");
    expect(await page.locator(".pbody").evaluate((el) => el.scrollTop)).toBe(itemScroll);
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/rewards\/shop\/shirts$/);
    await expect(shirt).toBeFocused();
  });
}

for (const [path, parent, sheet] of [
  ["/rewards/items/bl-trucker", "/rewards", "item-detail"],
  ["/items/bl-trucker", "/rewards", "item-detail"],
  ["/join", "/rewards", "join-form"],
  ["/promos/synthetic-promo-1", "/", "promo-sheet"],
] as const) {
  test(`refreshing ${path} keeps one sheet above its parent`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByTestId(sheet)).toBeVisible();
    const entries = await page.evaluate(() => history.length);
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await expect(page.getByTestId(sheet)).toBeVisible();
      await expect(page).toHaveURL(path);
      expect(await page.evaluate(() => history.length)).toBe(entries);
    }
    await page.goBack();
    await expect(page).toHaveURL(parent);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goForward();
    await expect(page).toHaveURL(path);
    await expect(page.getByTestId(sheet)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(parent);
  });
}

test("Tab reaches pickup times before a size is picked on a framed shirt", async ({ page }) => {
  const items = catalogItems();
  const shirt = items.find((item) => item.id === "bl-summer-tee")!;
  shirt.points_cost = 50;
  shirt.image.framed = true;
  await stubCatalog(page, () => catalogBody(items));
  await page.goto("/rewards/items/bl-summer-tee?as=member");
  await sheetSettled(page);
  // A size picker must not make the sheet enlarge a framed photo.
  await expect(page.locator(".item-detail .p-mat.fr img")).toHaveCSS("object-fit", "scale-down");
  await expect(page.getByRole("button", { name: "Pick a size" })).toBeDisabled();
  await page.getByRole("group", { name: "Size" }).getByRole("button").last().focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".pickup-locations summary")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".pickup-locations dl")).toBeVisible();
  await page.getByRole("group", { name: "Size" }).getByRole("button").last().click();
  await page.getByRole("button", { name: /^Redeem/ }).click();
  await expect(page.getByTestId("pickup-store").locator(".mini-ph.fr img")).toHaveCSS(
    "object-fit",
    "scale-down",
  );
});

for (const width of [320, 390, 1280, 1536]) {
  test(`filtered prices, pickup maps and returning from Join at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Demo past drops hide the original 175-point hat from the shop.
    const items = catalogItems();
    items.find((item) => item.id === "bad-day-hat")!.id = "synthetic-hat";
    await stubCatalog(page, () => catalogBody(items));
    for (const [category, id, packs, total] of [
      ["Shirts", "mich-golf-tee", 17, 170],
      ["Hats", "synthetic-hat", 18, 180],
      ["Outdoor", "mich-umbrella", 19, 190],
    ] as const) {
      await page.goto("/rewards/shop/" + category.toLowerCase());
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(category);
      await page.getByTestId("tile-" + id).click();
      const detail = page.getByTestId("item-detail");
      await expect(detail).toContainText(
        `From zero, ${packs} packs earn ${total} pts. You’ll have 5 pts left.`,
      );
      const locations = detail.locator(".pickup-locations");
      await expect(locations.locator("summary")).toHaveText("See the 7 pickup stores and hours");
      await locations.locator("summary").click();
      await expect(locations.getByRole("link")).toHaveCount(7);
      await expect(locations.getByRole("link", { name: /Tamuning Pickup Point/ })).toHaveAttribute(
        "href",
        "https://www.google.com/maps/search/?api=1&query=Tamuning%20Pickup%20Point%2C%20Guam",
      );
      expect(await detail.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    await page.getByRole("button", { name: "Join Rewards to redeem" }).click();
    const form = page.getByTestId("join-form");
    await expect(form).toContainText("After joining, you’ll return to this item.");
    await expect(form.getByRole("checkbox", { name: /^Optional/ })).toHaveCount(2);
    await page.goBack();
    await expect(page.getByTestId("item-detail")).toBeVisible();
  });

  test(`camera refusal explains how to restore access at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          getUserMedia: async () => {
            throw new DOMException("Denied", "NotAllowedError");
          },
        },
      });
    });
    await page.goto("/scan");
    await page.getByRole("button", { name: "Scan with camera" }).click();
    const msg = page.getByTestId("scan-cam-failed");
    await expect(msg).toContainText(
      /Safari.*Website Settings.*Android Chrome.*Permissions.*Camera/,
    );
    expect(await msg.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.getByRole("button", { name: "Type the code instead" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}
