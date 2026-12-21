import { expect, test, type Page, type Route } from "@playwright/test";
import { catalogBody, stubCatalog } from "./fixtures/current-catalog";

// Slice D1: a prize drawing winner in the Current app. The one-time "You won" notice, the "You
// won" card on Rewards, and booking the free prize pickup (store, day, time). Hermetic: the API
// and media hosts are `.invalid` and every call is stubbed. Member and codes are synthetic.

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-1",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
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

const prizePickup = {
  confirmation_code: "CG-WIN234",
  kind: "pickup",
  status: "pending_pickup",
  item: {
    id: "synthetic-cooler",
    title: "Synthetic Island Cooler",
    short_name: "cooler",
    kind: "raffle",
  },
  selected_size: null,
  entries: 1,
  points_spent: 0,
  pickup_store: {
    id: "synthetic-tamuning",
    name: "Tamuning Pickup Point",
    village: "Tamuning",
    address: null,
  },
  pickup_date: "2027-01-04",
  pickup_window: "am",
  pickup_window_label: "10 AM – 12 PM",
  expires_at: "2027-01-11T02:00:00Z",
  cancellable: true,
  prize: true,
  created_at: "2026-12-12T00:00:00Z",
};

async function winner(page: Page) {
  let booked = false;
  const booking: unknown[] = [];
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem("cg_rewards_member_v1")) {
      localStorage.setItem("cg_rewards_member_v1", "1");
    }
  });
  await page.route("**/api/v1/rewards/token/refresh", (route) =>
    json(route, 200, { session: SESSION }),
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
      redemptions: booked ? [prizePickup] : [],
      points_balance: 40,
      wins: [
        {
          id: 5,
          item_title: "Synthetic Island Cooler",
          status: booked ? "booked" : "choose_pickup",
          drawn_at: new Date().toISOString(),
          claim_by: new Date(Date.now() + 10 * 86400_000).toISOString(),
          pickup_code: booked ? "CG-WIN234" : null,
        },
      ],
    }),
  );
  await page.route("**/api/v1/rewards/wins/5/pickup", (route) => {
    booking.push(route.request().postDataJSON());
    booked = true;
    return json(route, 201, { redemption: prizePickup, points_balance: 40, replayed: false });
  });
  return booking;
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

for (const width of [390, 1280]) {
  test(`a winner sees the notice and books the free prize pickup at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const booking = await winner(page);
    await page.goto("/rewards");

    await expect(page.getByTestId("member-notice")).toContainText("You won a prize drawing!");
    const card = page.getByTestId("win-5");
    await expect(card).toContainText("You won the Synthetic Island Cooler drawing!");
    const choose = card.getByRole("button", { name: "Choose a pickup" });
    expect((await choose.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await choose.click();

    await page.getByRole("group", { name: "Pickup store" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("group", { name: "Pickup day" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("group", { name: "Pickup time" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("prize-review")).toContainText("Free");
    await page.getByRole("button", { name: "Confirm pickup" }).click();

    await expect(page.getByTestId("prize-done")).toContainText("CG-WIN234");
    expect(booking).toHaveLength(1);
    expect(booking[0]).toMatchObject({
      pickup_window: expect.any(String),
      request_key: expect.any(String),
    });
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("order-CG-WIN234")).toContainText("Drawing prize · free");
    await expect(page.getByTestId("win-5")).toContainText("Your pickup is booked (code CG-WIN234)");
  });
}

test("a winner can book only the chosen store’s own times", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const booking = await winner(page);
  await page.route(/media\.current-e2e\.invalid/, (route) =>
    route.fulfill({ path: "apps/current/public/favicon.svg", contentType: "image/svg+xml" }),
  );
  const catalog = catalogBody();
  const store = {
    ...catalog.stores[0],
    id: "inarajan-papa-niyoc",
    name: "Inarajan Papa Niyoc",
    village: "Inalåhan",
    pickup_weekdays: [3],
    pickup_windows: [{ id: "1400-1600", label: "2 – 4 PM" }],
  };
  await stubCatalog(page, () => ({
    ...catalog,
    stores: [store, { ...store, id: "empty", name: "No hours", pickup_windows: [] }],
  }));
  await page.goto("/rewards");
  await page.getByTestId("win-5").getByRole("button", { name: "Choose a pickup" }).click();
  const stores = page.getByTestId("prize-store");
  await expect(stores.getByRole("button", { name: /No hours/ })).toBeDisabled();
  await stores.getByRole("button", { name: /Inarajan Papa Niyoc.*2 – 4 PM/ }).click();
  await stores.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("group", { name: "Pickup day" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  const times = page.getByRole("group", { name: "Pickup time" });
  await expect(times.getByRole("button")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await times.getByRole("button", { name: /2 – 4 PM/ }).click();
  if (process.env.E2E_SCREENSHOT_DIR) {
    await page.screenshot({
      path: `${process.env.E2E_SCREENSHOT_DIR}/prize-inarajan-390.png`,
      animations: "disabled",
    });
  }
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("prize-review")).toContainText("2 – 4 PM");
  await page.getByRole("button", { name: "Confirm pickup" }).click();
  await expect(page.getByTestId("prize-done")).toContainText("CG-WIN234");
  expect(booking[0]).toMatchObject({ pickup_store_id: store.id, pickup_window: "1400-1600" });
});

test("each step of the prize sheet starts at its top", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 308 });
  await winner(page);
  await page.goto("/rewards");
  await page.getByTestId("win-5").getByRole("button", { name: "Choose a pickup" }).click();
  for (const step of ["prize-store", "prize-day", "prize-window"]) {
    await expectStepAtTop(page, step);
    await page.getByTestId(step).getByRole("group").getByRole("button").first().click();
    await page.locator(".pbody").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.getByTestId(step).getByRole("button", { name: "Continue" }).click();
  }
  await expectStepAtTop(page, "prize-review");
  await page.getByRole("button", { name: "Confirm pickup" }).click();
  await expectStepAtTop(page, "prize-done");
});

test("each step of the prize sheet puts focus on its heading", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await winner(page);
  await page.goto("/rewards");
  await page.getByTestId("win-5").getByRole("button", { name: "Choose a pickup" }).click();
  const press = async (name: string, step: string, heading: string | RegExp) => {
    await page.getByTestId("sheet").getByRole("button", { name }).press("Enter");
    const target = page.getByTestId(step).locator("[data-autofocus]");
    await expect(target).toBeFocused();
    await expect(target).toHaveText(heading);
  };
  const pick = (step: string) =>
    page.getByTestId(step).getByRole("group").getByRole("button").first().press("Enter");
  await pick("prize-store");
  await press("Continue", "prize-day", /^Pick a day at /);
  await press("Back", "prize-store", "Where do you want to pick it up?");
  await press("Continue", "prize-day", /^Pick a day at /);
  await pick("prize-day");
  await press("Continue", "prize-window", /^Pick a time/);
  await pick("prize-window");
  await press("Continue", "prize-review", "Check your pickup");
  await press("Confirm pickup", "prize-done", /booked/);
});
