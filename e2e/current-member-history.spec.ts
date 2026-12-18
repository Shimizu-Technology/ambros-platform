import { expect, test, type Page, type Route } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";

// Slices M5/M6: a member's points history, the held-until line on a waiting pickup, the
// one-time status notice, and Redeem turned off at an item's per-member limit. Hermetic: the API
// and media hosts are `.invalid` and every call is stubbed. Member and codes are synthetic.

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-1",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
  refresh_token_expires_at: "2099-01-01T00:00:00Z",
};

const CONSUMER = {
  public_reference: "CGR-SYNTHETIC5",
  status: "active",
  phone_masked: "•••-•••-0000",
  age_verified: true,
  sms_marketing_opt_in: false,
};

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

const PENDING = {
  confirmation_code: "CG-HLD234",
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
  expires_at: "2027-01-11T05:00:00Z",
  cancellable: true,
  created_at: "2026-12-10T00:00:00Z",
};

function historyRow(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind: "qr_claim",
    points: 10,
    title: "Scanned a Synthetic Lager card",
    detail: null,
    notice: null,
    created_at: new Date(Date.now() - id * 3600_000).toISOString(),
    ...overrides,
  };
}

const HISTORY = [
  historyRow(1, {
    kind: "staff_adjustment",
    points: 15,
    title: "Adjusted by Current Guam: scan failed",
    notice: "Current Guam added 15 points (scan failed).",
  }),
  historyRow(2, {
    kind: "redemption",
    points: -80,
    title: "Bud Light Trucker Hat pickup CG-HLD234",
    detail: "Waiting at Tamuning Pickup Point. Held until Jan 11",
  }),
  historyRow(3, {
    kind: "redemption_refund",
    points: 90,
    title: "Points back: Synthetic Cap with a deliberately long name that has to wrap pickup",
    detail: "Missed: points returned Dec 8",
  }),
  historyRow(4),
];

async function signedIn(page: Page, history = HISTORY) {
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
    json(route, 200, { consumer: CONSUMER, age_verified: true, points_balance: 200 }),
  );
  await page.route("**/api/v1/rewards/redemptions", (route) =>
    json(route, 200, { redemptions: [PENDING], points_balance: 200 }),
  );
  await page.route("**/api/v1/rewards/history*", (route) =>
    json(route, 200, { history, history_next: null, points_balance: 200 }),
  );
}

for (const width of [390, 1280]) {
  test(`history, held-until and the one-time notice at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signedIn(page);
    await page.goto("/rewards");

    const notice = page.getByTestId("member-notice");
    await expect(notice).toContainText("Current Guam added 15 points (scan failed).");
    const ok = notice.getByRole("button", { name: "OK" });
    expect((await ok.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await expect(page.getByTestId("order-hold-CG-HLD234")).toHaveText(
      "Bring a photo ID. Held until Jan 11.",
    );
    const history = page.getByTestId("rewards-history");
    await expect(history.getByTestId("history-1")).toContainText(
      "Adjusted by Current Guam: scan failed",
    );
    await expect(history.getByTestId("history-1")).toContainText("+15");
    await expect(history.getByTestId("history-3")).toContainText("Missed: points returned Dec 8");
    await expect(history.getByTestId("history-2")).toContainText("−80");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await ok.click();
    await expect(notice).toHaveCount(0);
    // Once seen, it doesn't come back on the next open.
    await page.reload();
    await expect(history.getByTestId("history-1")).toBeVisible();
    await expect(page.getByTestId("member-notice")).toHaveCount(0);
  });
}

for (const width of [390, 1280]) {
  test(`on the Drop tab the notice sits below the fixed header at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signedIn(page);
    await page.route("**/api/v1/public/promotions", (route) =>
      json(route, 200, { promotions: [] }),
    );
    await page.route("**/api/v1/public/current_events", (route) =>
      json(route, 200, { events: [] }),
    );
    await page.goto("/");
    const notice = page.getByTestId("member-notice");
    await expect(notice).toBeVisible();
    const header = (await page.getByTestId("site-header").boundingBox())!;
    const box = (await notice.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
    await notice.getByRole("button", { name: "OK" }).click();
    await expect(notice).toHaveCount(0);
  });
}

// A returning member's session restore and reads (token refresh, me, pickups, history, Notify me)
// wait until the first screen's content is on the display, so on a phone they don't hold back the
// screen's largest paint. They still all arrive.
test("a returning member's reads start after the first screen's largest paint", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await signedIn(page);
  await page.route("**/api/v1/rewards/notify_interests", (route) =>
    json(route, 200, { interests: [] }),
  );
  await page.addInitScript(() => {
    const paints: { t: number; inMain: boolean; busy: boolean }[] = [];
    (window as unknown as { __paints: typeof paints }).__paints = paints;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as LargestContentfulPaint[]) {
        paints.push({
          t: e.startTime,
          inMain: Boolean(e.element?.closest("#main")),
          // A loading placeholder isn't the screen's content.
          busy: Boolean(e.element?.closest('[aria-busy="true"]')),
        });
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  await page.goto("/");
  // The member came back: their one-time notice (from history) shows.
  await expect(page.getByTestId("member-notice")).toBeVisible();
  const timing = () =>
    page.evaluate(() => ({
      paints: (window as unknown as { __paints: { t: number; inMain: boolean; busy: boolean }[] })
        .__paints,
      reads: performance
        .getEntriesByType("resource")
        .filter((r) => r.name.includes("/api/v1/rewards/"))
        .map((r) => ({
          name: r.name.replace(/.*\/api\/v1\/rewards/, "").split("?")[0]!,
          t: r.startTime,
        })),
    }));
  await expect
    .poll(async () => (await timing()).reads.map((r) => r.name).sort())
    .toEqual(
      expect.arrayContaining([
        "/history",
        "/me",
        "/notify_interests",
        "/redemptions",
        "/token/refresh",
      ]),
    );
  const { paints, reads } = await timing();
  const screenPaint = paints.find((p) => p.inMain && !p.busy);
  expect(screenPaint, JSON.stringify(paints)).toBeTruthy();
  for (const read of reads) {
    expect(read.t, `${read.name} started before the screen's largest paint`).toBeGreaterThanOrEqual(
      screenPaint!.t,
    );
  }
});
