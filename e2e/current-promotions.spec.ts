import { expect, test, type Page } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";
import { relativeFeed, stubEventsFeed } from "./fixtures/current-events";
import { promotionRow, stubPromotionsFeed, type PromotionRow } from "./fixtures/current-promotions";

// p2.03: multi-brand promotions on the Drop tab, from the live promotions feed (stubbed).
// Hermetic: the API and media hosts are `.invalid`. Synthetic brands and copy only.

const ADVISORY = "Please don't share with anyone under 21";

// One shared "now" for every row, so the feed's run windows are fixed for the whole file.
const NOW = Date.now();

const FEED: PromotionRow[] = [
  promotionRow(
    7,
    {
      title: "Synthetic Watch Party Flyaway with a deliberately long title to wrap",
      slug: "synthetic-watch-party",
    },
    NOW,
  ),
  promotionRow(
    8,
    {
      title: "Synthetic scan and spin night",
      slug: "synthetic-spin-night",
      kicker: "Synthetic Island Lager 01 × Synthetic Island Tea 01 × Synthetic Island Crunch 01",
      is_raffle_demo: false,
      raffle_demo_notice: null,
    },
    NOW,
  ),
];

async function open(
  page: Page,
  path: string,
  rows: PromotionRow[] | null = FEED,
  stubs?: (page: Page) => Promise<void>,
) {
  // navigator.share is captured, not shown: the test reads what the page asked to share.
  await page.addInitScript(() => {
    const shared: ShareData[] = [];
    (window as unknown as { __shared: ShareData[] }).__shared = shared;
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: ShareData) => {
        shared.push(data);
      },
    });
  });
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  // The Rewards shop catalog (p2.06) is live in this build too.
  await stubCatalog(page);
  await stubEventsFeed(page, () => relativeFeed());
  if (rows) await stubPromotionsFeed(page, rows);
  if (stubs) await stubs(page);
  await page.goto(path);
}

async function noSidewaysScroll(page: Page, label: string) {
  const [scrollW, innerW] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scrollW, label).toBeLessThanOrEqual(innerW);
}

/** The sheet has finished sliding in (phone: translateY(0); desktop side sheet: none). */
async function sheetSettled(page: Page) {
  const sheet = page.getByTestId("sheet");
  await expect(sheet).toHaveClass(/open/);
  await expect
    .poll(() => sheet.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

for (const width of [390, 1280]) {
  test.describe(`multi-brand promotions at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("promo rows, the promo sheet and its share advisory render cleanly", async ({ page }) => {
      await open(page, "/");
      const rows = page.getByTestId("promo-row");
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText("Synthetic Watch Party Flyaway");
      await expect(rows.nth(1)).toContainText("Synthetic Island Tea 01");
      for (const row of await rows.all()) {
        const box = await row.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await noSidewaysScroll(page, `Drop tab at ${width}px`);

      await rows.first().click();
      await sheetSettled(page);
      const sheet = page.getByTestId("promo-sheet");
      await expect(sheet.getByTestId("promo-brands")).toHaveText(
        "Synthetic Island Lager 01 · Synthetic Island Light 01",
      );
      await expect(sheet.getByTestId("promo-rules")).toContainText(
        "NO PURCHASE NECESSARY TO ENTER OR WIN.",
      );
      await expect(sheet.getByTestId("promo-free-entry")).toContainText("SASE");
      await expect(sheet.getByTestId("promo-raffle-notice")).toHaveText(
        "Demo — Official Rules / AMOE required before live launch",
      );
      await expect(sheet).toContainText("Rewards are for Guam residents 21 and older.");
      await expect(sheet.getByTestId("share-advisory")).toHaveText(`${ADVISORY}.`);

      const share = sheet.getByTestId("promo-share");
      await share.scrollIntoViewIfNeeded();
      await expect(share).toBeVisible();
      const shareBox = await share.boundingBox();
      expect(shareBox!.height).toBeGreaterThanOrEqual(44);
      expect(shareBox!.x + shareBox!.width).toBeLessThanOrEqual(width);
      await noSidewaysScroll(page, `promo sheet at ${width}px`);

      await share.click();
      const shared = await page.evaluate(
        () => (window as unknown as { __shared: ShareData[] }).__shared,
      );
      expect(shared).toHaveLength(1);
      expect(shared[0]!.text).toContain(ADVISORY);
      expect(shared[0]!.url).toMatch(/\/promos\/synthetic-watch-party$/);
    });
  });
}

test.describe("shared promo links", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a shared link opens the promo with the default 21+ social card", async ({ page }) => {
    await open(page, "/promos/synthetic-spin-night");
    await sheetSettled(page);
    await expect(page.getByTestId("promo-sheet")).toContainText("Synthetic scan and spin night");
    await expect(page.getByTestId("tab-drop")).toHaveAttribute("aria-current", "page");
    const origin = new URL(page.url()).origin;
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${origin}/og-default.png`,
    );
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      "21+ · Enjoy responsibly.",
    );
  });

  test("a link to a promo that's gone lands on the Drop tab", async ({ page }) => {
    await open(page, "/promos/synthetic-gone");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("drop-hero")).toBeVisible();
    await expect(page.getByTestId("promo-sheet")).toHaveCount(0);
  });

  test("a link to an ended promo says when it ended (slice W4)", async ({ page }) => {
    const ended = (p: Page) =>
      p.route("**/api/v1/public/promotions/synthetic-ended", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            promotion: {
              id: 99,
              slug: "synthetic-ended",
              title: "Synthetic Summer Flyaway",
              kicker: "Current Guam",
              starts_at: "2026-11-01T00:00:00Z",
              ends_at: "2026-11-30T14:00:00Z",
              timezone: "Pacific/Guam",
              ended: true,
            },
          }),
        }),
      );
    await open(page, "/promos/synthetic-ended", FEED, ended);
    await sheetSettled(page);
    const notice = page.getByTestId("promo-not-running");
    await expect(notice).toContainText("Synthetic Summer Flyaway");
    await expect(notice).toContainText("This promotion ended on Tue, Dec 1.");
    await expect(page.getByTestId("promo-sheet")).toHaveCount(0);
    await notice.getByRole("button", { name: "See what’s on now" }).click();
    await expect(page.getByTestId("drop-hero")).toBeVisible();
  });

  test("a link to a promo that hasn't started offers Notify me; a visitor joins first (slice N3)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const later = promotionRow(
      12,
      {
        title: "Synthetic Night Market",
        slug: "synthetic-later",
        starts_at: new Date(NOW + 2 * 86_400_000).toISOString(),
        ends_at: new Date(NOW + 9 * 86_400_000).toISOString(),
      },
      NOW,
    );
    const lookup = (p: Page) =>
      p.route("**/api/v1/public/promotions/synthetic-later", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ promotion: later }),
        }),
      );
    await open(page, "/promos/synthetic-later", [...FEED, later], lookup);
    await sheetSettled(page);
    const notice = page.getByTestId("promo-not-running");
    await expect(notice).toHaveAttribute("data-state", "scheduled");
    const notify = notice.getByTestId("promo-notify");
    await expect(notify).toContainText("Notify me when it starts");
    expect((await notify.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noSidewaysScroll(page, "scheduled promo");
    await notify.click();
    await expect(page.getByTestId("join-form")).toContainText(
      "we’ll tell you when Synthetic Night Market starts",
    );
    await noSidewaysScroll(page, "join from Notify me");
  });

  test("a promotions outage leaves the Drop tab working, with no promo rows", async ({ page }) => {
    await open(page, "/", null);
    await expect(page.getByTestId("drop-hero")).toBeVisible();
    await expect(page.getByTestId("points-strip")).toBeVisible();
    await expect(page.getByTestId("promo-row")).toHaveCount(0);
  });
});

test("the ladder's Next promotion label never splits a word", async ({ page }) => {
  const scheduled = promotionRow(
    21,
    {
      title: "Synthetic scheduled night",
      slug: "synthetic-scheduled-night",
      starts_at: new Date(NOW + 2 * 86_400_000).toISOString(),
      ends_at: new Date(NOW + 9 * 86_400_000).toISOString(),
    },
    NOW,
  );
  await open(page, "/?drop=over", [scheduled]);
  await page.evaluate(() => document.fonts.ready);
  for (const path of ["/", "/rewards"]) {
    if (path === "/rewards") {
      await page.getByRole("link", { name: "Browse Rewards" }).first().click();
      await expect(page).toHaveURL(/\/rewards/);
    }
    for (const width of [320, 390, 768, 1024, 1280, 1536]) {
      await page.setViewportSize({ width, height: 900 });
      const label = page.getByTestId("next-drop").locator("strong");
      await expect(label).toHaveText("Next promotion");
      // Each word sits on one line: a word split mid-way has more line boxes than words.
      // Home remounts the ladder at 768px, so measure again until the label is the attached one.
      const fits = () =>
        label.evaluate((el) => {
          if (!el.isConnected) return false;
          const text = el.firstChild!;
          const words = [...(text.textContent ?? "").matchAll(/\S+/g)];
          return (
            words.every((word) => {
              const range = document.createRange();
              range.setStart(text, word.index!);
              range.setEnd(text, word.index! + word[0].length);
              return range.getClientRects().length === 1;
            }) && el.scrollWidth <= el.clientWidth + 1
          );
        });
      await expect.poll(fits, { message: `${path} at ${width}px` }).toBe(true);
    }
  }
});
