import { expect, test, type Page, type Route } from "@playwright/test";
import { catalogBody } from "./fixtures/current-catalog";
import { relativeFeed } from "./fixtures/current-events";
import { promotionRow } from "./fixtures/current-promotions";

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

test("a shared promo shows its rules at once, then loads the formatting", async ({ page }) => {
  const formatter = gate();
  await stubApi(page);
  await page.route(/\/assets\/dist-.*\.js/, async (route) => {
    await formatter.opened;
    await route.continue();
  });
  await page.goto("/promos/synthetic-promo-1");
  const sheet = page.getByTestId("promo-sheet");
  await expect(sheet).toContainText("NO PURCHASE NECESSARY TO ENTER OR WIN.");
  await expect(page.getByTestId("promo-rules")).toHaveCount(0);
  formatter.open();
  await expect(page.getByTestId("promo-rules").locator("strong").first()).toBeVisible();
});
