import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page, type Route } from "@playwright/test";
import { catalogBody } from "./fixtures/current-catalog";
import { relativeFeed } from "./fixtures/current-events";
import { dropPhoto, promotionRow } from "./fixtures/current-promotions";

// p3.02: what the first load asks for and shows, so a phone gets to the Drop and Rewards sooner.
// Hermetic: the build's API and media hosts are `.invalid`, and every call is stubbed here or
// aborted by the catch-all. The member and promotion are synthetic.

const FEEDS = {
  "/api/v1/public/promotions": () => ({ promotions: [promotionRow(1)] }),
  "/api/v1/public/rewards_catalog": () => catalogBody(),
  "/api/v1/public/current_events": () => ({ events: relativeFeed() }),
} as const;

const MEMBER = {
  consumer: {
    public_reference: "CGR-SYNTHETIC1",
    status: "active",
    phone_masked: "•••-•••-0000",
    age_verified: true,
    sms_marketing_opt_in: false,
  },
  age_verified: true,
  points_balance: 30,
};

/** A request a test lets through when it's ready. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

/** Stubs the API and returns every API and media path asked for, in order. */
async function stubApi(page: Page, hold: Record<string, Promise<void>> = {}) {
  const asked: string[] = [];
  const json = (route: Route, body: unknown) =>
    route.fulfill({
      contentType: "application/json",
      headers: { "Cache-Control": "no-store" },
      body: JSON.stringify(body),
    });
  await page.route(/media\.current-e2e\.invalid/, (route) => {
    asked.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="350" height="149"/>',
    });
  });
  await page.route(/api\.current-e2e\.invalid/, async (route) => {
    const { pathname } = new URL(route.request().url());
    const feed = FEEDS[pathname as keyof typeof FEEDS];
    if (feed) asked.push(pathname);
    await hold[pathname];
    if (feed) return json(route, feed());
    return route.abort();
  });
  return asked;
}

async function signedIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("cg_rewards_member_v1", "1"));
  const answers: Record<string, unknown> = {
    "token/refresh": {
      session: {
        token_type: "Bearer",
        access_token: "synthetic-access-1",
        access_token_expires_at: "2099-01-01T00:00:00Z",
        expires_in: 900,
        refresh_token_expires_at: "2099-01-01T00:00:00Z",
      },
    },
    me: MEMBER,
    redemptions: { redemptions: [], points_balance: 30 },
    history: { history: [], history_next: null, points_balance: 30 },
    notify_interests: { interests: [] },
  };
  for (const [path, body] of Object.entries(answers)) {
    await page.route(`**/api/v1/rewards/${path}`, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(body) }),
    );
  }
}

const top = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!.y;

test.use({ viewport: { width: 390, height: 844 } });

for (const path of ["/", "/rewards", "/promos/synthetic-promo-1", "/events", "/scan"]) {
  test(`${path} asks for its data and logo before the app runs, and only once`, async ({
    page,
  }) => {
    const asked = await stubApi(page);
    const app = gate();
    await page.route(/\/assets\/index-.*\.js/, async (route) => {
      await app.opened;
      await route.continue();
    });
    await page.goto(path, { waitUntil: "commit" });

    const early = [
      ...Object.keys(FEEDS),
      "/poc-v1/current-guam/brand/current-logo-blk.png",
      "/poc-v1/current-guam/brand/current-logo-wht.png",
    ].sort();
    await expect.poll(() => [...asked].sort()).toEqual(early);

    app.open();
    await expect(page.getByTestId("screen")).toBeAttached();
    await page.waitForLoadState("networkidle");
    // The app takes those answers instead of asking the API again.
    const again = asked.filter((p) => early.includes(p)).sort();
    expect(again).toEqual(early);
  });
}

/**
 * The built app and its feeds over real HTTP, with the real API's `Vary` and `Cache-Control`.
 * Safari's engine reuses an early answer only when the app's request matches it on every header
 * `Vary` names. A `page.route` stub never gets that far, so it can't catch a second request.
 */
async function realFeeds(baseURL: string) {
  const asked: string[] = [];
  const down = new Set<string>();
  let api = "";
  const here = (text: string) => text.replaceAll("https://api.current-e2e.invalid", api);
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url!, baseURL);
    if (!pathname.startsWith("/api/")) {
      const file = await fetch(new URL(pathname, baseURL));
      const csp = file.headers.get("content-security-policy");
      if (csp) res.setHeader("Content-Security-Policy", here(csp));
      const type = file.headers.get("content-type") ?? "";
      res.setHeader("Content-Type", type);
      const body = Buffer.from(await file.arrayBuffer());
      res.end(/html|javascript/.test(type) ? here(body.toString()) : body);
      return;
    }
    asked.push(pathname);
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
    res.setHeader("Vary", "Accept, X-Requested-With, Origin");
    res.setHeader("Content-Type", "application/json");
    const feed = FEEDS[pathname as keyof typeof FEEDS];
    if (!feed || down.has(pathname)) {
      res.writeHead(feed ? 500 : 404).end("{}");
      return;
    }
    const maxAge = pathname.endsWith("rewards_catalog") ? 15 : 60;
    res.setHeader("Cache-Control", `max-age=${maxAge}, public`);
    res.end(JSON.stringify(feed()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  // Two names for one server, so the API is another origin, as it is live.
  api = `http://localhost:${port}`;
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { app: `http://127.0.0.1:${port}`, asked, down, close };
}

test("each feed reaches the API once, with the headers the real API sends", async ({
  page,
  baseURL,
}) => {
  const feeds = await realFeeds(baseURL!);
  try {
    await page.goto(`${feeds.app}/`);
    await expect(page.getByText("Synthetic promotion 1")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const asked = feeds.asked.filter((p) => p in FEEDS).sort();
    expect(asked).toEqual(Object.keys(FEEDS).sort());
  } finally {
    feeds.close();
  }
});

test("Try again after a failed catalog gets a fresh answer from the API", async ({
  page,
  baseURL,
}) => {
  const feeds = await realFeeds(baseURL!);
  const catalog = () => feeds.asked.filter((p) => p.endsWith("/rewards_catalog")).length;
  feeds.down.add("/api/v1/public/rewards_catalog");
  try {
    await page.goto(`${feeds.app}/rewards`);
    await expect(page.getByTestId("screen-error")).toBeVisible();
    const before = catalog();
    feeds.down.clear();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("ladder")).toBeVisible();
    expect(catalog()).toBe(before + 1);
  } finally {
    feeds.close();
  }
});

test("nothing about a promotion is written into the page before the API answers", async ({
  page,
}) => {
  await stubApi(page);
  const html = await (await page.request.get("/")).text();
  expect(html).not.toMatch(/synthetic|promos\/|hero/i);
  const media = [...html.matchAll(/https:\/\/media\.current-e2e\.invalid\/[^"]+/g)].map(([u]) => u);
  expect(media.map((url) => url.split("/").pop()).sort()).toEqual([
    "current-logo-blk.png",
    "current-logo-wht.png",
  ]);
});

for (const [width, height] of [
  [412, 823],
  [375, 667],
] as const) {
  test(`a slow empty promotions feed reserves the featured photo before it loads at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const promotions = gate();
    const photo = gate();
    await stubApi(page);
    await page.route("**/api/v1/public/promotions", async (route) => {
      await promotions.opened;
      await route.fulfill({ json: { promotions: [] } });
    });
    await page.route("**/merch/fokai-towel.webp", async (route) => {
      await photo.opened;
      await route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"/>',
      });
    });
    await page.goto("/?drop=over", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("drop-hero-loading")).toBeAttached();
    promotions.open();
    const image = page.locator(".merch-photo img");
    await expect(image).toHaveJSProperty("complete", false);
    await page.evaluate(() => document.fonts.ready);
    const positions = () =>
      Promise.all([top(page, ".merch-caption"), top(page, ".wrap.b-low"), top(page, "#h-wk")]);
    const before = await positions();
    photo.open();
    await image.evaluate((img: HTMLImageElement) => img.decode());
    expect(await positions()).toEqual(before);
  });
}

test("Rewards shows its heading while the ladder loads, and nothing above the ladder moves", async ({
  page,
}) => {
  const catalog = gate();
  await stubApi(page, { "/api/v1/public/rewards_catalog": catalog.opened });
  await page.goto("/rewards");
  await expect(page.getByRole("heading", { name: "The ladder" })).toBeVisible();
  await expect(page.getByTestId("screen-loading")).toBeVisible();
  await expect(page.getByTestId("ladder")).toHaveCount(0);
  const before = [await top(page, "#h-ladder"), await top(page, ".slim")];

  // Join already works, and what's typed stays when the ladder arrives underneath.
  // Opened from the keyboard, because Safari doesn't focus a tapped button.
  const join = page.getByTestId("rewards-pitch").getByRole("button", { name: "Join, it’s free" });
  await join.press("Enter");
  const field = page.getByTestId("sheet").locator("input").first();
  await field.fill("6710000000");
  const typed = await field.inputValue();
  catalog.open();
  await expect(page.getByTestId("ladder")).toBeAttached();
  await expect(field).toHaveValue(typed);
  expect([await top(page, "#h-ladder"), await top(page, ".slim")]).toEqual(before);

  // Closing Join goes back to the button that opened it.
  await page.keyboard.press("Escape");
  await expect(join).toBeFocused();
});

test("a member never sees the visitor pitch or a guessed goal while the ladder loads", async ({
  page,
}) => {
  const catalog = gate();
  await stubApi(page, { "/api/v1/public/rewards_catalog": catalog.opened });
  await signedIn(page);
  await page.goto("/rewards");
  // The session is back (the header has the points), the catalog isn't.
  await expect(page.getByTestId("site-header").getByText("30")).toBeVisible();
  await expect(page.getByTestId("rewards-restoring")).toBeAttached();
  await expect(page.getByTestId("rewards-pitch")).toHaveCount(0);
  await expect(page.getByTestId("rewards-points")).toHaveCount(0);
  const before = [await top(page, "#h-ladder"), await top(page, ".slim")];

  catalog.open();
  await expect(page.getByTestId("rewards-to-next")).toHaveText("10 to the Fōkai towel");
  expect([await top(page, "#h-ladder"), await top(page, ".slim")]).toEqual(before);
});

test("a catalog that fails still says so, and Try again loads the ladder", async ({ page }) => {
  await stubApi(page);
  let down = true;
  await page.route("**/api/v1/public/rewards_catalog", (route) =>
    down ? route.fulfill({ status: 500, body: "{}" }) : route.fallback(),
  );
  await page.goto("/rewards");
  await expect(page.getByTestId("screen-error")).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("ladder")).toBeVisible();
});

test("a catalog request that hangs doesn't hold up Try again", async ({ page }) => {
  await stubApi(page);
  let requests = 0;
  await page.route("**/api/v1/public/rewards_catalog", async (route) => {
    requests += 1;
    if (requests > 1) await route.fallback();
  });
  await page.goto("/rewards");
  await expect(page.getByTestId("screen-loading")).toBeVisible();
  // The app gives up on the request the HTML started after its usual 8 seconds.
  await expect(page.getByTestId("screen-error")).toBeVisible({ timeout: 12_000 });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("ladder")).toBeVisible();
  expect(requests).toBe(2);
});

test("Join opened while the catalog loads gives focus back when the catalog fails", async ({
  page,
}) => {
  const catalog = gate();
  await stubApi(page);
  await page.route("**/api/v1/public/rewards_catalog", async (route) => {
    await catalog.opened;
    await route.fulfill({ status: 500, body: "{}" });
  });
  await page.goto("/rewards");
  const join = page.getByTestId("rewards-pitch").getByRole("button", { name: "Join, it’s free" });
  await join.press("Enter");
  await expect(page.getByTestId("sheet").locator("input").first()).toBeFocused();
  catalog.open();
  await expect(page.getByTestId("screen-error")).toBeAttached();

  await page.keyboard.press("Escape");
  await expect(join).toBeFocused();
  await expect(join).toBeInViewport();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
});

test("a member whose catalog fails sees their points, and no guessed goal", async ({ page }) => {
  await stubApi(page);
  await signedIn(page);
  await page.route("**/api/v1/public/rewards_catalog", (route) =>
    route.fulfill({ status: 500, body: "{}" }),
  );
  await page.goto("/rewards");
  await expect(page.getByTestId("screen-error")).toBeVisible();
  await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("30");
  await expect(page.getByTestId("rewards-to-next")).toHaveCount(0);
});

test("only the part of Rewards that is loading says it is busy", async ({ page }) => {
  const catalog = gate();
  await stubApi(page, { "/api/v1/public/rewards_catalog": catalog.opened });
  await page.goto("/rewards");
  await expect(page.getByTestId("screen-loading")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator('[aria-busy="true"]:has(h1)')).toHaveCount(0);
  catalog.open();
  await expect(page.getByTestId("ladder")).toBeVisible();
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
});

// The stand-in row has the same parts as the real one, so it wraps the same way. Between two phone
// widths a long goal can still take one more line than the stand-in: nobody knows its words until
// the catalog and the points are both in.
for (const { points, says, width } of [
  { points: 30, says: "10 to the Fōkai towel", width: 390 },
  { points: 30, says: "10 to the Fōkai towel", width: 1280 },
  { points: 900, says: "Top of the ladder", width: 360 },
  { points: 900, says: "Top of the ladder", width: 390 },
  { points: 900, says: "Top of the ladder", width: 1280 },
]) {
  test(`a member with ${points} points sees nothing move when the ladder loads (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const catalog = gate();
    await stubApi(page, { "/api/v1/public/rewards_catalog": catalog.opened });
    await signedIn(page);
    await page.route("**/api/v1/rewards/me", (route) =>
      route.fulfill({ json: { ...MEMBER, points_balance: points } }),
    );
    await page.goto("/rewards");
    await expect(page.getByTestId("site-header").getByText(String(points))).toBeVisible();
    const waiting = (await page.getByTestId("rewards-restoring").boundingBox())!;
    catalog.open();
    await expect(page.getByTestId("rewards-to-next")).toHaveText(says);
    const row = (await page.getByTestId("rewards-points").boundingBox())!;
    expect(row).toEqual(waiting);
  });
}

const MARKUP = /[*#_]|\]\(/;
// As long as the rules staff start from (api/app/services/promotion_compliance_template.rb).
const RULES = [
  "**NO PURCHASE NECESSARY TO ENTER OR WIN.** A purchase does not improve your chances of winning.",
  "**Who can enter.** Guam residents 21 or older at the time of entry. People who work for the sponsor, and the people in their households, can't enter.",
  "**How to enter.** Scan an eligible synthetic code, or enter free by mail:",
  "- one card in each envelope\n- one entry for each card",
  "See the [Official Rules](/rules).",
  "_Synthetic template wording._",
].join("\n\n");

/** Holds the formatter's file until `open`, and says whether the page has asked for it. */
async function holdFormatter(page: Page, answer: (route: Route) => Promise<void>) {
  const held = { ...gate(), asked: 0 };
  await page.route(/\/assets\/dist-.*\.js/, async (route) => {
    held.asked += 1;
    await held.opened;
    await answer(route);
  });
  return held;
}

async function promoWithRules(page: Page) {
  await stubApi(page);
  await page.route("**/api/v1/public/promotions", (route) =>
    route.fulfill({ json: { promotions: [promotionRow(1, { official_rules_markdown: RULES })] } }),
  );
}

for (const width of [390, 1280]) {
  test(`a shared promo paints before it loads the formatter, shows no raw markup and stays put (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await promoWithRules(page);
    const formatter = await holdFormatter(page, (route) => route.continue());
    // The page draws no frame until this test says so.
    await page.addInitScript(() => {
      const real = window.requestAnimationFrame.bind(window);
      const held: FrameRequestCallback[] = [];
      let holding = true;
      window.requestAnimationFrame = (cb) => (holding ? -held.push(cb) : real(cb));
      (window as unknown as { paint: () => void }).paint = () => {
        holding = false;
        held.forEach((cb) => real(cb));
      };
    });
    await page.goto("/promos/synthetic-promo-1");
    const sheet = page.getByTestId("promo-sheet");
    await expect(sheet.getByRole("status").first()).toHaveText("Loading…");
    // Long enough for a formatter that didn't wait to have been asked for.
    await page.waitForTimeout(500);
    expect(formatter.asked, "the formatter waits for the first paint").toBe(0);

    await page.evaluate(() => (window as unknown as { paint: () => void }).paint());
    await expect.poll(() => formatter.asked).toBe(1);
    await page.evaluate(() => document.fonts.ready);
    expect(await sheet.innerText()).not.toMatch(MARKUP);
    await expect(sheet.getByText("Who can enter")).toBeHidden();
    const before = [await top(page, "#h-promo-rules"), await top(page, "#h-promo-free")];

    formatter.open();
    await expect(page.getByTestId("promo-rules").getByRole("link")).toBeVisible();
    await expect(sheet.getByRole("status")).toHaveCount(0);
    expect(await sheet.innerText()).not.toMatch(MARKUP);
    const after = [await top(page, "#h-promo-rules"), await top(page, "#h-promo-free")];
    expect(after[0]).toBe(before[0]);
    // What follows the rules moves by a line or two at most.
    expect(Math.abs(after[1]! - before[1]!)).toBeLessThanOrEqual(45);
  });
}

test("rules whose formatter fails can still be read, with no raw markup, and Try again formats them", async ({
  page,
}) => {
  await promoWithRules(page);
  let down = true;
  const formatter = await holdFormatter(page, (route) => (down ? route.abort() : route.continue()));
  formatter.open();
  await page.goto("/promos/synthetic-promo-1");
  const failure = page.getByTestId("rich-text-unavailable").first();
  await expect(failure).toContainText("We couldn’t load the formatting for this text.");
  await expect(failure.getByText("Who can enter. Guam residents 21 or older")).toBeVisible();
  await expect(failure.getByText("- one entry for each card")).toBeVisible();
  // Free entry by mail is its own block of staff text.
  await expect(page.getByText("hand-print your name and mailing address")).toBeVisible();
  expect(await page.getByTestId("promo-sheet").innerText()).not.toMatch(MARKUP);
  down = false;
  await failure.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("promo-rules").getByRole("link")).toBeVisible();
});

for (const path of ["/terms", "/privacy", "/rules"]) {
  test(`${path} loads the formatter alongside its text, and never shows raw markup`, async ({
    page,
  }) => {
    await stubApi(page);
    const text = gate();
    await page.route("**/api/v1/public/current_legal_pages", async (route) => {
      await text.opened;
      const row = { markdown: RULES, updated_at: null };
      await route.fulfill({
        json: { legal_pages: { terms: row, privacy: row, official_rules: row } },
      });
    });
    const formatter = await holdFormatter(page, (route) => route.continue());
    await page.goto(path);
    await expect(page.getByTestId("legal-loading")).toBeVisible();
    await expect.poll(() => formatter.asked).toBe(1);

    text.open();
    await expect(page.getByTestId("rich-text-loading")).toBeVisible();
    expect(await page.locator("main").innerText()).not.toMatch(MARKUP);
    formatter.open();
    await expect(page.getByTestId("legal-body").getByRole("link")).toBeVisible();
  });
}

test("Terms whose formatter fails can still be read", async ({ page }) => {
  await stubApi(page);
  const row = { markdown: RULES, updated_at: null };
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    route.fulfill({ json: { legal_pages: { terms: row, privacy: row, official_rules: row } } }),
  );
  await page.route(/\/assets\/dist-.*\.js/, (route) => route.abort());
  await page.goto("/terms");
  await expect(page.getByText("Who can enter. Guam residents 21 or older")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(await page.locator("main").innerText()).not.toMatch(MARKUP);
});

const DROP_FILE = /media\.current-e2e\.invalid\/drop-photo\/(\w+)\.webp/;

/** A promotion with the test photo. Returns the photo files asked for, in order. */
async function promoWithPhoto(page: Page, hero: Parameters<typeof promotionRow>[1]) {
  await stubApi(page);
  await page.route("**/api/v1/public/promotions", (route) =>
    route.fulfill({ json: { promotions: [promotionRow(1, hero)] } }),
  );
  const files: string[] = [];
  await page.route(DROP_FILE, (route) => {
    const name = DROP_FILE.exec(route.request().url())![1]!;
    files.push(name);
    return route.fulfill({
      contentType: "image/webp",
      // As PublicMediaStorage writes them. Without it Safari downloads the photo a second time.
      headers: { "Cache-Control": "public, max-age=31536000, immutable" },
      body: fs.readFileSync(`e2e/fixtures/drop-photo/${name}.webp`),
    });
  });
  return files;
}

const HERO = dropPhoto("https://media.current-e2e.invalid");

for (const { screen, viewport, scale, file } of [
  { screen: "a 3x phone", viewport: { width: 390, height: 844 }, scale: 3, file: "medium" },
  { screen: "a large 3x phone", viewport: { width: 440, height: 956 }, scale: 3, file: "medium" },
  { screen: "a 2x laptop", viewport: { width: 1440, height: 900 }, scale: 2, file: "large" },
]) {
  test.describe(screen, () => {
    test.use({ viewport, deviceScaleFactor: scale });
    test(`takes the ${file} Drop photo, once, before the app's code arrives`, async ({ page }) => {
      const files = await promoWithPhoto(page, { hero: HERO });
      const app = gate();
      await page.route(/\/assets\/startApp-.*\.js/, async (route) => {
        await app.opened;
        await route.continue();
      });
      await page.goto("/promos/synthetic-promo-1", { waitUntil: "commit" });
      await expect.poll(() => files).toEqual([file]);
      app.open();
      const photo = page.getByTestId("promo-sheet").locator("img");
      await expect(photo).toBeVisible();
      await expect
        .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      await page.waitForLoadState("networkidle");
      // The promo row behind the sheet shows a small one.
      expect(files.filter((name) => name !== "thumb")).toEqual([file]);
    });
  });
}

test("a photo with one file still shows, from that file", async ({ page }) => {
  const files = await promoWithPhoto(page, { hero: { url: HERO.url, alt_text: HERO.alt_text } });
  await page.goto("/promos/synthetic-promo-1");
  const photo = page.getByTestId("promo-sheet").locator("img");
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2400);
  expect(files).toEqual(["large"]);
});

test.describe("a phone whose photo file is gone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });

  test("shows the photo from its single address", async ({ page }) => {
    const files = await promoWithPhoto(page, { hero: HERO });
    await page.route(/drop-photo\/(thumb|medium)\.webp/, (route) => route.fulfill({ status: 404 }));
    await page.goto("/promos/synthetic-promo-1");
    const photo = page.getByTestId("promo-sheet").locator("img");
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect(new Set(files)).toEqual(new Set(["large"]));
  });

  test("stops asking when the single address is gone too", async ({ page }) => {
    await promoWithPhoto(page, { hero: HERO });
    const asked: string[] = [];
    await page.route(DROP_FILE, (route) => {
      asked.push(DROP_FILE.exec(route.request().url())![1]!);
      return route.fulfill({ status: 404 });
    });
    await page.goto("/promos/synthetic-promo-1");
    await expect.poll(() => asked).toContain("large");
    await page.waitForTimeout(1000);
    // Once for the sheet's photo and once for its row behind it; Chromium merges the two.
    expect(asked.filter((name) => name === "large").length).toBeLessThanOrEqual(2);
  });
});

test("pages that don't show the Drop photo don't ask for it", async ({ page }) => {
  const files = await promoWithPhoto(page, { hero: HERO });
  await page.goto("/rewards");
  await expect(page.getByTestId("ladder")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(files).toEqual([]);
});
