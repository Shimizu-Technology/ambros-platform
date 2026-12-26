import { expect, test, type Page, type Route } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";

// Slice CG-Motion: the drop go-live reveal, the scan burst, the static prize result, sheets and list
// entrances. Every CSS animation may move only transform and opacity, and under reduced motion no
// animation runs and each screen shows its end state. Hermetic: API and media hosts are `.invalid`
// and every call is stubbed. Runs at 390px (Chromium, and WebKit with E2E_WEBKIT=1).

test.use({ viewport: { width: 390, height: 844 } });

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

async function offline(page: Page) {
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
}

/** A signed-in member who won a drawing (synthetic), as in current-drawing-win.spec.ts. */
async function winner(page: Page) {
  await offline(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem("cg_rewards_member_v1")) {
      localStorage.setItem("cg_rewards_member_v1", "1");
    }
  });
  await page.route("**/api/v1/rewards/token/refresh", (route) =>
    json(route, 200, {
      session: {
        token_type: "Bearer",
        access_token: "synthetic-access-1",
        access_token_expires_at: "2099-01-01T00:00:00Z",
        expires_in: 900,
        refresh_token_expires_at: "2099-01-01T00:00:00Z",
      },
    }),
  );
  await page.route("**/api/v1/rewards/me", (route) =>
    json(route, 200, {
      consumer: {
        public_reference: "CGR-SYNTHETIC7",
        status: "active",
        phone_masked: "•••-•••-0000",
        age_verified: true,
        sms_marketing_opt_in: false,
        won_at: new Date(Date.now() - 3600_000).toISOString(),
      },
      age_verified: true,
      points_balance: 40,
    }),
  );
  await page.route("**/api/v1/rewards/history*", (route) =>
    json(route, 200, { history: [], history_next: null, points_balance: 40 }),
  );
  await page.route("**/api/v1/rewards/redemptions", (route) =>
    json(route, 200, {
      redemptions: [],
      points_balance: 40,
      wins: [
        {
          id: 5,
          item_title: "Synthetic Island Cooler",
          status: "choose_pickup",
          drawn_at: new Date().toISOString(),
          claim_by: new Date(Date.now() + 10 * 86400_000).toISOString(),
          pickup_code: null,
        },
      ],
    }),
  );
}

/** What the page's running CSS animations change: their names and the properties they move. */
function cssAnimations(page: Page) {
  return page.evaluate(() => {
    const names = new Set<string>();
    const props = new Set<string>();
    for (const a of document.getAnimations()) {
      if (!("animationName" in a)) continue;
      names.add((a as CSSAnimation).animationName);
      for (const frame of (a.effect as KeyframeEffect).getKeyframes()) {
        for (const key of Object.keys(frame)) {
          if (!["offset", "computedOffset", "easing", "composite"].includes(key)) props.add(key);
        }
      }
    }
    return { names: [...names].sort(), props: [...props].sort() };
  });
}

const COMPOSITE_ONLY = /^(opacity|transform)$/;

test.describe("with motion", () => {
  test("going live plays the hero reveal on transform and opacity only", async ({ page }) => {
    await offline(page);
    await page.goto("/?drop=before");
    await expect(page.getByTestId("drop-countdown")).toBeVisible();
    // A second later, the seconds digit has ticked in.
    await expect(page.getByTestId("drop-countdown").locator(".tick").first()).toBeAttached({
      timeout: 2500,
    });
    await page.getByTestId("demo-drop-state").getByRole("button", { name: "Live" }).click();
    await expect(page.getByTestId("drop-hero")).toHaveClass(/go-live/);
    const { names, props } = await cssAnimations(page);
    expect(names).toEqual(expect.arrayContaining(["cg-rise-lg", "cg-stamp", "cg-spark"]));
    for (const p of props) expect(p).toMatch(COMPOSITE_ONLY);
    // It settles on the live state.
    await expect(page.getByTestId("drop-left")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Redeem · \d+ pts$/ })).toBeVisible();
  });

  test("a scan bursts, then the copy reacts at 1 s and the balance settles", async ({ page }) => {
    // The page's clock is paused, so the timeline is read off the app's own timers.
    await page.clock.install();
    await offline(page);
    // Wait until the catalog is ready (the ladder goal only renders then) before jumping
    // the clock. Otherwise the jump can fire the catalog deadline first, or the scan can
    // snapshot empty rungs, and the result renders without a balance. The tab keeps the
    // loaded catalog.
    await page.goto("/rewards?as=member");
    await expect(page.getByTestId("rewards-to-next")).toBeVisible();
    await page.getByTestId("tab-scan").click();
    await page.clock.pauseAt(Date.now() + 60_000);
    await page.getByTestId("scan-shutter").click();
    await expect(page.getByTestId("scan-result")).toBeVisible();
    const { names, props } = await cssAnimations(page);
    expect(names).toEqual(expect.arrayContaining(["cg-ring", "cg-spark"]));
    for (const p of props) expect(p).toMatch(COMPOSITE_ONLY);
    const say = page.getByTestId("scan-say");
    await expect(say).not.toHaveClass(/\bin\b/);
    await page.clock.runFor(990);
    await expect(say).not.toHaveClass(/\bin\b/);
    await page.clock.runFor(20);
    await expect(say).toHaveClass(/\bin\b/);
    await page.clock.runFor(200);
    await expect(page.getByTestId("scan-balance")).toHaveText("95");
  });

  test("opening a win shows a static result, with the stores ready", async ({ page }) => {
    await winner(page);
    await page.goto("/rewards");
    await page.getByTestId("win-5").getByRole("button", { name: "Choose a pickup" }).click();
    const reveal = page.getByTestId("prize-result");
    await expect(reveal).toContainText("You won");
    await expect(reveal).toContainText("Synthetic Island Cooler");
    await expect(page.getByTestId("burst")).toHaveCount(0);
    expect(
      await page
        .getByTestId("prize-store")
        .evaluate((el) => el.getAnimations({ subtree: true }).length),
    ).toBe(0);
    await page.getByRole("group", { name: "Pickup store" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("prize-day")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });

  test("a cold load paints its lists at rest", async ({ page }) => {
    await offline(page);
    await page.goto("/rewards");
    await expect(page.getByTestId("ladder")).toBeVisible();
    const { names } = await cssAnimations(page);
    expect(names).not.toContain("cg-rise");
    expect(names).not.toContain("cg-fade");
  });

  test("a tab change fades the screen in and its lists rise in, composite only", async ({
    page,
  }) => {
    await offline(page);
    await page.goto("/");
    await expect(page.getByTestId("drop-hero")).toBeVisible();
    // Keep finished ladder animations inspectable like the screen fade. On a busy runner
    // the 320ms rise can finish between the click and either getAnimations() call.
    await page.addStyleTag({ content: ".screen-in .lad-a > li { animation-fill-mode: both; }" });
    await page.getByTestId("tab-rewards").click();
    await expect(page.getByTestId("ladder")).toBeVisible();
    const { names, props } = await cssAnimations(page);
    expect(names).toEqual(expect.arrayContaining(["cg-fade", "cg-rise"]));
    for (const p of props) expect(p).toMatch(COMPOSITE_ONLY);
    const ladderRises = await page
      .getByTestId("ladder")
      .evaluate((ol) =>
        [...ol.children].some((li) =>
          li.getAnimations().some((a) => (a as CSSAnimation).animationName === "cg-rise"),
        ),
      );
    expect(ladderRises).toBe(true);
  });

  test("a sheet follows the finger with no easing while dragged", async ({ page }) => {
    await offline(page);
    await page.goto("/rewards");
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const sheet = page.getByTestId("sheet");
    await expect(sheet).toHaveClass(/open/);
    await expect
      .poll(() => sheet.evaluate((el) => getComputedStyle(el).transform))
      .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    const grab = (await page.getByTestId("sheet-grab").boundingBox())!;
    await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
    await page.mouse.down();
    await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2 + 40);
    await expect(sheet).toHaveClass(/dragging/);
    const during = await sheet.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { duration: cs.transitionDuration, transform: cs.transform };
    });
    expect(during.duration.split(",").every((d) => parseFloat(d) === 0)).toBe(true);
    // Already where the finger is, not easing toward it.
    expect(during.transform).toBe("matrix(1, 0, 0, 1, 0, 40)");
    await page.mouse.up();
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("going live shows the live state at once, with nothing animating", async ({ page }) => {
    await offline(page);
    await page.goto("/?drop=before");
    await page.getByTestId("demo-drop-state").getByRole("button", { name: "Live" }).click();
    await expect(page.getByTestId("drop-hero")).toHaveAttribute("data-phase", "live");
    expect((await cssAnimations(page)).names).toEqual([]);
    await expect(page.getByTestId("burst")).toHaveCount(0);
    await expect(page.getByTestId("drop-left")).toBeVisible();
    // The headline is in place, at full strength.
    const line = page.locator(".hero-line").first();
    expect(await line.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  });

  test("a scan shows its settled result with no burst", async ({ page }) => {
    await offline(page);
    await page.goto("/scan?as=member");
    await page.getByTestId("scan-shutter").click();
    await expect(page.getByTestId("scan-result")).toBeVisible();
    expect((await cssAnimations(page)).names).toEqual([]);
    await expect(page.getByTestId("burst")).toHaveCount(0);
    await expect(page.getByTestId("scan-plus")).toHaveText("+10");
    await expect(page.getByTestId("scan-balance")).toHaveText("95");
    await expect(page.getByTestId("scan-say")).toHaveClass(/\bin\b/);
  });

  test("a win opens on You won and the stores, with nothing animating", async ({ page }) => {
    await winner(page);
    await page.goto("/rewards");
    await page.getByTestId("win-5").getByRole("button", { name: "Choose a pickup" }).click();
    await expect(page.getByTestId("prize-result")).toContainText("You won");
    expect((await cssAnimations(page)).names).toEqual([]);
    await expect(page.getByTestId("burst")).toHaveCount(0);
    const store = page.getByRole("group", { name: "Pickup store" });
    expect(await store.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    // The sheet is already in place, not sliding.
    expect(
      await page.getByTestId("sheet").evaluate((el) => getComputedStyle(el).transform),
    ).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  });
});
