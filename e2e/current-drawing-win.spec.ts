import { expect, test, type Page, type Route } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";

// Slice D1: a prize drawing winner in the Current app. The one-time "You won" notice, the "You
// won" card on Rewards, and booking the free prize pickup (store, day, time). Hermetic: the API
// and media hosts are `.invalid` and every call is stubbed. Member and codes are synthetic.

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
