import { expect, test, type Page, type Route } from "@playwright/test";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";

// p2.06: the Rewards shop on the live catalog and redemptions API, stubbed. Hermetic: the build's
// API and media hosts are `.invalid`, and every API call is stubbed here or aborted by the
// catch-all. The member, stores and codes are synthetic.

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-1",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
  refresh_token_expires_at: "2099-01-01T00:00:00Z",
};

const CONSUMER = {
  public_reference: "CGR-SYNTHETIC1",
  status: "active",
  phone_masked: "•••-•••-0000",
  age_verified: true,
  sms_marketing_opt_in: false,
};

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 900 },
] as const;

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

/** A member signed in earlier in this tab, with `balance` points and these redemptions. */
async function signedIn(page: Page, balance: number, redemptions: unknown[] = []) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("cg_rewards_member_v1")) {
      localStorage.setItem("cg_rewards_member_v1", "1");
    }
  });
  await page.route("**/api/v1/rewards/token/refresh", (route) =>
    json(route, 200, { session: SESSION }),
  );
  await page.route("**/api/v1/rewards/me", (route) =>
    json(route, 200, { consumer: CONSUMER, age_verified: true, points_balance: balance }),
  );
  await page.route("**/api/v1/rewards/redemptions", (route) => {
    if (route.request().method() === "GET") {
      return json(route, 200, { redemptions, points_balance: balance });
    }
    return route.fallback();
  });
}

function redemption(overrides: Record<string, unknown> = {}) {
  return {
    confirmation_code: "CG-SYN234",
    kind: "pickup",
    status: "pending_pickup",
    item: {
      id: "bl-trucker",
      title: "Bud Light Trucker Hat",
      short_name: "trucker hat",
      kind: "merch",
    },
    selected_size: null,
    entries: 1,
    points_spent: 80,
    pickup_store: {
      id: "synthetic-tamuning",
      name: "Tamuning Pickup Point",
      village: "Tamuning",
      address: null,
    },
    pickup_date: "2027-01-04",
    pickup_window: "mid",
    pickup_window_label: "1 – 3 PM",
    pickup_window_ends_at: "2027-01-04T05:00:00Z",
    expires_at: "2027-01-11T05:00:00Z",
    cancelled_at: null,
    expired_at: null,
    cancellable: true,
    created_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

/** No sideways scroll at this width (UX-05). */
async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function sheetSettled(page: Page) {
  const sheet = page.getByTestId("sheet");
  await expect(sheet).toHaveClass(/open/);
  await expect
    .poll(() => sheet.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

/** Each step of a sheet starts at its top, even after the one before was scrolled to its end. */
async function expectStepAtTop(page: Page, step: string) {
  const body = page.locator(".pbody");
  await expect(page.getByTestId(step)).toBeVisible();
  expect(await body.evaluate((el) => el.scrollTop), step).toBe(0);
  expect(
    await body.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    }),
    `${step} is long enough to scroll`,
  ).toBeGreaterThan(0);
}

test.beforeEach(async ({ page }) => {
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  // Catch-all: any API call a test doesn't stub fails fast. Later routes take precedence.
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
});

for (const width of [390, 1280]) {
  test(`books only Inarajan’s own pickup time at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    // Serve the local app mark in place of remote media in this isolated fixture.
    await page.route(/media\.current-e2e\.invalid/, (route) =>
      route.fulfill({ path: "apps/current/public/favicon.svg", contentType: "image/svg+xml" }),
    );
    await page.route("**/api/v1/rewards/history*", (route) =>
      json(route, 200, { history: [], history_next: null, points_balance: 200 }),
    );
    const catalog = catalogBody();
    const store = {
      id: "inarajan-papa-niyoc",
      name: "Inarajan Papa Niyoc",
      village: "Inalåhan",
      hours_text: null,
      pickup_weekdays: [3],
      address: null,
      pickup_windows: [{ id: "1400-1600", label: "2 – 4 PM" }],
    };
    await stubCatalog(page, () => ({ ...catalog, stores: [store, ...catalog.stores] }));
    await signedIn(page, 200);
    await page.route("**/api/v1/rewards/redemptions", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const booking = route.request().postDataJSON();
      expect(booking).toMatchObject({ pickup_store_id: store.id, pickup_window: "1400-1600" });
      return json(route, 201, {
        redemption: redemption({
          ...booking,
          pickup_store: store,
          pickup_window_label: "2 – 4 PM",
          confirmation_code: "CG-SLOT23",
        }),
        points_balance: 120,
      });
    });
    await page.goto("/rewards");
    await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("200");
    await page.getByTestId("rung-bl-trucker").click();
    await sheetSettled(page);
    await page.getByRole("button", { name: /Redeem · 80 pts/ }).click();
    const stores = page.getByTestId("pickup-store");
    await stores.getByRole("button", { name: /Inarajan Papa Niyoc/ }).click();
    await stores.getByRole("button", { name: "Continue" }).click();
    const days = page.getByTestId("pickup-day");
    await days
      .getByRole("button", { name: /Wednesday/ })
      .first()
      .click();
    await days.getByRole("button", { name: "Continue" }).click();
    const times = page.getByRole("group", { name: "Pickup time" });
    await expect(times.getByRole("button")).toHaveCount(1);
    await times.getByRole("button", { name: /2 – 4 PM/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    if (process.env.E2E_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.E2E_SCREENSHOT_DIR}/current-inarajan-${width}.png`,
        animations: "disabled",
      });
    }
    await page.getByTestId("pickup-window").getByRole("button", { name: "Continue" }).click();
    const review = page.getByTestId("pickup-review");
    await expect(review).toContainText("2 – 4 PM");
    await review.getByRole("button", { name: "Confirm pickup" }).click();
    await expect(page.getByTestId("pickup-done")).toContainText("CG-SLOT23");
  });
}

test("a member books a pickup in four steps and gets a confirmation code", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page);
  await signedIn(page, 200);
  const sent: unknown[] = [];
  await page.route("**/api/v1/rewards/redemptions", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    expect(route.request().headers().authorization).toBe(`Bearer ${SESSION.access_token}`);
    return json(route, 201, {
      redemption: redemption({ confirmation_code: "CG-NEW234" }),
      points_balance: 120,
      receipt_queued: true,
      preview_mode: true,
    });
  });

  await page.goto("/rewards");
  await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("200");
  await page.getByTestId("rung-bl-trucker").click();
  await sheetSettled(page);
  await page
    .getByTestId("item-detail")
    .getByRole("button", { name: /Redeem · 80 pts/ })
    .click();

  const storeStep = page.getByTestId("pickup-store");
  await expect(storeStep.getByText("Step 1 of 4")).toBeVisible();
  await storeStep.getByRole("button", { name: /Tamuning Pickup Point/ }).click();
  await storeStep.getByRole("button", { name: "Continue" }).click();

  const dayStep = page.getByTestId("pickup-day");
  await expect(dayStep.getByText("Step 2 of 4")).toBeVisible();
  await dayStep.getByRole("group", { name: "Pickup day" }).getByRole("button").first().click();
  await dayStep.getByRole("button", { name: "Continue" }).click();

  const windowStep = page.getByTestId("pickup-window");
  await expect(windowStep.getByText("Step 3 of 4")).toBeVisible();
  await windowStep.getByRole("button", { name: /1 – 3 PM/ }).click();
  await windowStep.getByRole("button", { name: "Continue" }).click();

  const review = page.getByTestId("pickup-review");
  await expect(review.getByText("Step 4 of 4")).toBeVisible();
  await review.getByTestId("receipt-email").fill("member@example.test");
  await review.getByRole("button", { name: "Confirm pickup" }).click();

  const done = page.getByTestId("pickup-done");
  await expect(done.getByText("CG-NEW234")).toBeVisible();
  await expect(done.getByTestId("receipt-note")).toContainText("Do not forward to anyone under 21");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    reward_item_id: "bl-trucker",
    pickup_store_id: "synthetic-tamuning",
    pickup_window: "mid",
    receipt_email: "member@example.test",
  });
  expect((sent[0] as { pickup_date: string }).pickup_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // The balance comes from the server's answer.
  await done.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("120");
  await expect(page.getByTestId("order-CG-NEW234")).toBeVisible();
});

test("a member cancels a pending pickup and gets the points back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page);
  await signedIn(page, 40, [redemption()]);
  await page.route("**/api/v1/rewards/redemptions/CG-SYN234/cancel", (route) =>
    json(route, 200, {
      redemption: redemption({ status: "cancelled", cancellable: false }),
      points_balance: 120,
      refunded_points: 80,
    }),
  );
  await page.goto("/rewards");
  const order = page.getByTestId("order-CG-SYN234");
  await expect(order).toContainText("Tamuning Pickup Point");
  await order.getByRole("button", { name: "Cancel pickup CG-SYN234" }).click();
  await page
    .getByRole("alertdialog", { name: "Cancel this pickup?" })
    .getByRole("button", { name: "Cancel pickup" })
    .click();
  await expect(order).toHaveCount(0);
  await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("120");
});

// Slice R4: a booked visit shows its store's address and moves to another open time.
test("a member changes the time of a booked pickup", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page);
  const store = {
    id: "synthetic-tamuning",
    name: "Tamuning Pickup Point",
    village: "Tamuning",
    address: "Sample address, Tamuning",
  };
  await signedIn(page, 120, [redemption({ pickup_store: store, reschedulable: true })]);
  const moves: unknown[] = [];
  await page.route("**/api/v1/rewards/redemptions/CG-SYN234/reschedule", (route) => {
    const body = route.request().postDataJSON();
    moves.push(body);
    return json(route, 200, {
      redemption: redemption({
        pickup_store: store,
        pickup_date: body.pickup_date,
        pickup_window: body.pickup_window,
        pickup_window_label: "4 – 6 PM",
        reschedulable: true,
      }),
      changed: true,
    });
  });
  await page.goto("/rewards");
  const order = page.getByTestId("order-CG-SYN234");
  await expect(order).toContainText("1 – 3 PM");
  await expect(page.getByTestId("order-address-CG-SYN234")).toHaveText("Sample address, Tamuning");
  await order.getByRole("button", { name: "Change the time for pickup CG-SYN234" }).click();
  const dayStep = page.getByTestId("reschedule-day");
  await dayStep.getByRole("group", { name: "Pickup day" }).getByRole("button").first().click();
  await dayStep.getByRole("button", { name: "Continue" }).click();
  const windowStep = page.getByTestId("reschedule-window");
  await windowStep.getByRole("button", { name: /4 – 6 PM/ }).click();
  await windowStep.getByTestId("reschedule-save").click();
  await expect(page.getByTestId("reschedule-done")).toContainText("4 – 6 PM at Tamuning");
  expect(moves).toEqual([{ pickup_date: expect.any(String), pickup_window: "pm" }]);
  await page.getByTestId("reschedule-done").getByRole("button", { name: "Done" }).click();
  await expect(order).toContainText("4 – 6 PM");
  await expectNoSidewaysScroll(page);
});

// Slice R6: one accidental tap at the counter must not cancel a pickup.
for (const { width, height } of [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
]) {
  test(`at ${width}px, Cancel asks first; Keep my pickup leaves it, Cancel pickup cancels`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await stubCatalog(page);
    await signedIn(page, 40, [redemption()]);
    let cancels = 0;
    await page.route("**/api/v1/rewards/redemptions/CG-SYN234/cancel", (route) => {
      cancels += 1;
      return json(route, 200, {
        redemption: redemption({ status: "cancelled", cancellable: false }),
        points_balance: 120,
        refunded_points: 80,
      });
    });
    await page.goto("/rewards");
    await expect(page.getByTestId("member-code")).toHaveText(
      `Member code ${CONSUMER.public_reference}`,
    );
    const order = page.getByTestId("order-CG-SYN234");
    const cancel = order.getByRole("button", { name: "Cancel pickup CG-SYN234" });
    await cancel.click();
    const dialog = page.getByRole("alertdialog", { name: "Cancel this pickup?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Keep my pickup" })).toBeFocused();
    for (const name of ["Keep my pickup", "Cancel pickup"]) {
      const box = await dialog.getByRole("button", { name }).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    await expectNoSidewaysScroll(page);
    await dialog.getByRole("button", { name: "Keep my pickup" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(order).toBeVisible();
    expect(cancels).toBe(0);

    await cancel.click();
    await dialog.getByRole("button", { name: "Cancel pickup" }).click();
    await expect(order).toHaveCount(0);
    expect(cancels).toBe(1);
    await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("120");
  });
}

test("a sold-out answer from the server is explained and spends nothing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page);
  await signedIn(page, 200);
  await page.route("**/api/v1/rewards/redemptions", (route) =>
    route.request().method() === "POST"
      ? json(route, 409, {
          error: "out_of_stock",
          code: "out_of_stock",
          message: "That item is out of stock.",
        })
      : route.fallback(),
  );
  await page.goto("/rewards");
  await page.getByTestId("rung-fokai-towel").click();
  await sheetSettled(page);
  await page
    .getByTestId("item-detail")
    .getByRole("button", { name: /Redeem/ })
    .click();
  await page
    .getByTestId("pickup-store")
    .getByRole("button", { name: /Dededo/ })
    .click();
  await page.getByTestId("pickup-store").getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("pickup-day").getByRole("group").getByRole("button").first().click();
  await page.getByTestId("pickup-day").getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("pickup-window").getByRole("button", { name: /10 AM/ }).click();
  await page.getByTestId("pickup-window").getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("pickup-review").getByRole("button", { name: "Confirm pickup" }).click();
  await expect(page.getByTestId("pickup-review").getByRole("alert")).toHaveText(
    "That one just ran out. Your points weren’t used.",
  );
  await expect(page.getByTestId("pickup-done")).toHaveCount(0);
});

for (const vp of VIEWPORTS) {
  test.describe(`at ${vp.width}px (${vp.name})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });

    test("Shop all shows the API's rows in its order, a staff-made category, and All (C1-Shop)", async ({
      page,
    }) => {
      // Staff added "Beach Gear", moved it up, put the umbrella in it, and hid Holiday.
      const items = catalogItems().map((item) =>
        item.id === "fokai-umbrella" ? { ...item, category: "beach-gear", also_in: [] } : item,
      );
      const body = catalogBody(items);
      body.categories = [
        { id: "new", label: "New this week" },
        { id: "beach-gear", label: "Beach Gear" },
        { id: "hats", label: "Hats" },
        { id: "shirts", label: "Shirts" },
        { id: "outdoor", label: "Outdoor" },
        { id: "raffle", label: "Prize drawings" },
        { id: "all", label: "All" },
      ];
      await stubCatalog(page, () => body);
      await signedIn(page, 0);
      // Between drops the umbrella uses its catalog limit, without the demo drop banner.
      await page.goto("/rewards?drop=over");
      const account = page.locator(".foot-acct");
      for (const control of [
        account.getByRole("link", { name: "Preferences" }),
        account.getByRole("button", { name: "Sign out" }),
      ]) {
        await expect(control).toBeVisible();
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await expect(page.getByTestId("shop-categories").locator("a b")).toHaveText([
        "Featured",
        "Beach Gear",
        "Hats",
        "Shirts",
        "Outdoor",
        "Prize drawings",
        "All",
      ]);
      await expectNoSidewaysScroll(page);

      await page
        .getByTestId("shop-categories")
        .getByRole("link", { name: /Beach Gear/ })
        .click();
      await expect(page).toHaveURL(/\/rewards\/shop\/beach-gear$/);
      const grid = page.getByTestId("shop-grid");
      await expect(grid.getByTestId("tile-fokai-umbrella")).toBeVisible();
      await expect(grid.locator("[data-testid^='tile-']")).toHaveCount(1);
      await expectNoSidewaysScroll(page);

      await grid.getByTestId("tile-fokai-umbrella").click();
      await expect(page.locator(".item-detail .p-pts + .p-limit")).toHaveText("Limit 1 per member");
      await page.goto("/rewards/shop/new");
      await expect(page.getByText("A few picks from the shop.")).toBeVisible();

      // Holiday is hidden: its stein isn't moved to another row, it's under All.
      await page.goto("/rewards/shop/all");
      await expect(page.getByTestId("shop-grid").getByTestId("tile-bud-stein")).toBeVisible();
      await expect(page.getByTestId("shop-grid").getByTestId("tile-fokai-umbrella")).toBeVisible();
      await page.goto("/rewards/shop/hats");
      await expect(page.getByTestId("shop-grid").getByTestId("tile-bud-stein")).toHaveCount(0);
    });

    test("a zero-balance member sees how to start, and redeem stays off", async ({ page }) => {
      await stubCatalog(page);
      await signedIn(page, 0);
      await page.goto("/rewards");
      await expect(page.getByTestId("rewards-points").locator(".slim-n")).toHaveText("0");
      await expect(page.getByTestId("rewards-zero")).toBeVisible();
      await expect(page.getByTestId("rewards-zero")).toContainText("No points yet");
      await expect(page.locator('[data-can-get="true"]')).toHaveCount(0);
      await expectNoSidewaysScroll(page);

      await page.getByTestId("rung-fokai-towel").click();
      await sheetSettled(page);
      const detail = page.getByTestId("item-detail");
      await expect(detail.getByTestId("item-short")).toBeDisabled();
      await expect(detail).toContainText("You have 0 points so far");
      await expect(detail.getByTestId("item-short")).toBeInViewport();
    });

    test("out-of-stock items are marked on the ladder and in Shop all, and can't be redeemed", async ({
      page,
    }) => {
      const items = catalogItems().map((item) =>
        item.id === "bl-trucker" ? { ...item, stock_qty: 0, out_of_stock: true } : item,
      );
      await stubCatalog(page, () => catalogBody(items));
      await signedIn(page, 500);
      await page.goto("/rewards");
      const rung = page.getByTestId("rung-bl-trucker");
      await expect(rung).toHaveAttribute("data-sold-out", "true");
      await expect(rung).toHaveAttribute("data-can-get", "false");
      await expect(rung.getByText("Out of stock")).toBeVisible();
      await expectNoSidewaysScroll(page);

      await page.goto("/rewards/shop/shirts");
      const tile = page.getByTestId("tile-bud-henley");
      await expect(tile).toHaveAttribute("data-sold-out", "true");
      await expect(tile.getByText("Out of stock")).toBeVisible();
      // Only the photo dims; the name, points and marker keep full contrast.
      expect(await tile.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
      expect(
        Number(await tile.locator("img").evaluate((el) => getComputedStyle(el).opacity)),
      ).toBeLessThan(1);
      await expectNoSidewaysScroll(page);
      await tile.click();
      await sheetSettled(page);
      const detail = page.getByTestId("item-detail");
      await expect(detail.getByTestId("item-sold-out")).toBeDisabled();
      await expect(detail.getByTestId("item-sold-out")).toBeInViewport();
      await expect(detail.getByRole("button", { name: /Redeem/ })).toHaveCount(0);
    });
  });
}

test("a category with nothing in it isn't listed", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page, () => catalogBody(catalogItems().filter((i) => i.kind !== "raffle")));
  await signedIn(page, 0);
  await page.goto("/rewards");
  const rows = page.getByTestId("shop-categories");
  await expect(rows.getByRole("link", { name: /^All/ })).toBeVisible();
  await expect(rows).not.toContainText("Prize drawings");
  await page.goto("/rewards/shop/raffle");
  await expect(page).toHaveURL(/\/rewards\/shop\/all$/);
  await expect(page.getByTestId("shop-chips")).not.toContainText("Prize drawings");
});

test.describe("each step of an item's sheet starts at its top", () => {
  const answer = (page: Page, body: Record<string, unknown>) =>
    page.route("**/api/v1/rewards/redemptions", (route) =>
      route.request().method() === "POST"
        ? json(route, 201, { redemption: body, points_balance: 100, preview_mode: true })
        : route.fallback(),
    );

  test("booking a pickup", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 308 });
    await stubCatalog(page);
    await signedIn(page, 200);
    await answer(page, redemption());
    await page.goto("/rewards");
    await page.getByTestId("rung-bl-trucker").click();
    await sheetSettled(page);
    await expectStepAtTop(page, "item-detail");
    await page.getByRole("button", { name: /Redeem · 80 pts/ }).click();
    for (const step of ["pickup-store", "pickup-day", "pickup-window"]) {
      await expectStepAtTop(page, step);
      await page.getByTestId(step).getByRole("group").getByRole("button").first().click();
      await page.locator(".pbody").evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await page.getByTestId(step).getByRole("button", { name: "Continue" }).click();
    }
    await expectStepAtTop(page, "pickup-review");
    await page.getByRole("button", { name: "Back" }).click();
    await expectStepAtTop(page, "pickup-window");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Confirm pickup" }).click();
    await expectStepAtTop(page, "pickup-done");
  });

  test("entering a drawing", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 308 });
    await stubCatalog(page);
    await signedIn(page, 200);
    await answer(page, redemption({ kind: "raffle_entry", status: "entered" }));
    await page.goto("/rewards");
    await page.locator(".draw").first().click();
    await sheetSettled(page);
    await expectStepAtTop(page, "item-detail");
    await page.getByRole("button", { name: /^Enter · / }).click();
    await expectStepAtTop(page, "raffle-done");
  });
});

test.describe("each step of an item's sheet takes the focus", () => {
  for (const [width, height] of [
    [390, 844],
    [320, 308], // what a keypad leaves
  ] as const) {
    test(`booking by keyboard at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await stubCatalog(page);
      await signedIn(page, 200);
      await page.route("**/api/v1/rewards/redemptions", (route) =>
        route.request().method() === "POST"
          ? json(route, 201, {
              redemption: redemption(),
              points_balance: 120,
              preview_mode: true,
            })
          : route.fallback(),
      );
      await page.goto("/rewards");
      await page.getByTestId("rung-bl-trucker").click();
      await sheetSettled(page);
      /** Presses the button, then checks focus is on the new step's own heading, at its top. */
      const press = async (name: string | RegExp, step: string, heading: string | RegExp) => {
        await page.getByTestId("sheet").getByRole("button", { name }).press("Enter");
        const root = page.getByTestId(step);
        await expect(root.locator("[data-autofocus]")).toBeFocused();
        await expect(root.locator("[data-autofocus]")).toHaveText(heading);
        await expect(root.locator("[data-autofocus]")).toBeInViewport();
      };
      const pick = (step: string) =>
        page.getByTestId(step).getByRole("group").getByRole("button").first().press("Enter");

      await press(/Redeem · 80 pts/, "pickup-store", "Where do you want to pick it up?");
      // A second Enter on the spot used to press Back, which had taken Redeem's place.
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("pickup-store")).toBeVisible();
      await pick("pickup-store");
      await press("Continue", "pickup-day", /^Pick a day at /);
      await pick("pickup-day");
      await press("Continue", "pickup-window", /^Pick a time/);
      await press("Back", "pickup-day", /^Pick a day at /);
      await press("Continue", "pickup-window", /^Pick a time/);
      await pick("pickup-window");
      await press("Continue", "pickup-review", "Check your pickup");
      await press("Confirm pickup", "pickup-done", "Pickup booked");
    });
  }
});
