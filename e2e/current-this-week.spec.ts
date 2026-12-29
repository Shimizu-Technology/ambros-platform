import { expect, test, type Page } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";
import { API_ORIGIN, feedRow, guamTime, stubEventsFeed } from "./fixtures/current-events";

// p2.02: the revived "This Week on Guam" tab on the live events feed, stubbed. Hermetic: the API and
// media hosts are `.invalid`. The page clock is pinned to Thu Dec 10, 2026, 8 PM in Guam, and the
// browser runs in Los Angeles time, so every filter must work from Guam's calendar, not the device's.

test.use({ timezoneId: "America/Los_Angeles", viewport: { width: 390, height: 844 } });

const NOW = guamTime(2026, 12, 10, 20);

const FEED = [
  feedRow(301, guamTime(2026, 12, 10, 21), { title: "Synthetic Thursday trivia", giveaway: true }),
  feedRow(302, guamTime(2026, 12, 11, 0, 30), {
    title: "Synthetic midnight set",
    source_kind: "hafapass",
    age_gate_21: true,
  }),
  feedRow(303, guamTime(2026, 12, 12, 7), {
    title: "Michelob Ultra Guam Golf Invitational",
    source_kind: "hafagolf",
    venue: "Guam",
    age_gate_21: true,
  }),
  feedRow(304, guamTime(2026, 12, 13, 23, 30), { title: "Synthetic Sunday late show" }),
  feedRow(305, guamTime(2026, 12, 14, 0, 0), { title: "Synthetic Monday sunrise swim" }),
];

async function open(page: Page, path: string, rows = FEED, now = NOW) {
  await page.clock.setFixedTime(new Date(now));
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  // The Rewards shop catalog (p2.06) is live in this build too.
  await stubCatalog(page);
  await stubEventsFeed(page, rows);
  await page.goto(path);
}

const rowIds = (page: Page) =>
  page
    .locator('[data-testid^="event-row-"]')
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-testid")!.replace("event-row-", "")),
    );

test.describe("This Week filters in Pacific/Guam", () => {
  for (const width of [320, 390, 768, 1280, 1536]) {
    test(`Tonight stays under a second tap at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await open(page, "/events", FEED.slice(1));
      const chips = page.getByTestId("events-chips");
      const tonight = chips.getByRole("button", { name: "Tonight" });
      await expect(tonight).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const bounds = () =>
        chips.getByRole("button").evaluateAll((buttons) =>
          buttons.map((button) => {
            const { x, y, width, height } = button.getBoundingClientRect();
            return [x, y, width, height];
          }),
        );
      const before = await bounds();
      const box = (await tonight.boundingBox())!;
      const tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await tap();
      await expect(page.getByTestId("events-empty")).toContainText("Quiet night");
      expect(await bounds()).toEqual(before);
      await tap();
      await expect(tonight).toHaveAttribute("aria-pressed", "true");
      await expect(chips.getByRole("button", { name: "All", exact: true })).toBeVisible();
      await expect(chips.getByText("Giveaways")).toHaveCount(0);
      await expect(page.locator(".evp-intro")).not.toContainText("Dec 10");
      await chips.getByRole("button", { name: "All", exact: true }).click();
      await expect(page.locator(".evp-main > .line")).toHaveText("Four picks. Dec 10 – Dec 16.");
      const row = page.getByTestId("event-row-302");
      await expect(page.getByRole("heading", { name: "Friday, Dec 11" })).toBeVisible();
      await expect(row.locator(".ev-when")).toHaveText("12:30 AM");
      await row.click();
      const sheet = page.getByTestId("event-sheet");
      await expect(sheet.locator(".p-date, .p-in > .k")).toHaveCount(1);
      await expect(sheet.locator(".p-date")).toHaveCSS("clip-path", /^polygon/);
      const venue = sheet.getByRole("link", { name: "Synthetic Hall, Tumon" });
      // Read both rectangles in the same frame while the sheet slides into view.
      const { height, offset } = await venue.evaluate((link) => {
        const pin = link.closest("li")!.querySelector("svg")!.getBoundingClientRect();
        const text = link.getBoundingClientRect();
        return { height: text.height, offset: text.y + text.height / 2 - pin.y - pin.height / 2 };
      });
      expect(height).toBeGreaterThanOrEqual(44);
      expect(Math.abs(offset)).toBeLessThan(2);
      await expect(sheet.locator(".p-date")).not.toHaveCSS("padding-inline-start", "0px");
      await expect(venue).toHaveAttribute(
        "href",
        "https://www.google.com/maps/search/?api=1&query=Synthetic%20Hall%2C%20Tumon%2C%20Guam",
      );
    });
  }

  test("at 6 AM Tonight leaves morning events in All and starts at 5 PM", async ({ page }) => {
    await open(
      page,
      "/events",
      [feedRow(1, guamTime(2026, 12, 10, 7, 30)), feedRow(2, guamTime(2026, 12, 10, 17))],
      guamTime(2026, 12, 10, 6),
    );
    await expect(page.getByTestId("event-row-1")).toBeVisible();
    await page.getByRole("button", { name: "Tonight", exact: true }).click();
    await expect.poll(() => rowIds(page)).toEqual(["2"]);
  });

  test("Tonight includes a 4–10 PM event still running at 6 PM", async ({ page }) => {
    await open(
      page,
      "/events?filter=tonight",
      [
        feedRow(1, guamTime(2026, 12, 10, 16), {
          ends_at: new Date(guamTime(2026, 12, 10, 22)).toISOString(),
        }),
      ],
      guamTime(2026, 12, 10, 18),
    );
    await expect(page.getByTestId("event-row-1").locator(".ev-when")).toContainText("Now");
  });

  test("a dated list keeps live and evening labels without repeating Today", async ({ page }) => {
    await open(
      page,
      "/events",
      [
        feedRow(1, guamTime(2026, 12, 10, 11)),
        feedRow(2, guamTime(2026, 12, 10, 13)),
        feedRow(3, guamTime(2026, 12, 10, 17)),
      ],
      guamTime(2026, 12, 10, 12),
    );
    await expect(page.getByRole("heading", { name: "Today · Thursday, Dec 10" })).toBeVisible();
    await expect(page.locator(".ev-when span")).toHaveText(["Now", "Tonight"]);
    await expect(page.getByTestId("event-row-2").locator(".ev-when")).toHaveText("1 PM");
  });

  test("each chip shows its events and the URL keeps the filter", async ({ page }) => {
    await open(page, "/events");
    const chips = page.getByTestId("events-chips");
    await expect(page.getByTestId("event-row-301")).toBeVisible();
    expect(await rowIds(page)).toEqual(["301", "302", "303", "304", "305"]);

    const cases: [string, string, string[]][] = [
      // 12:30 AM Friday in Guam is not tonight, even though it is Thursday in Los Angeles.
      ["Tonight", "tonight", ["301"]],
      // Friday 00:00 through Sunday 23:59 Guam; Monday 00:00 is outside.
      ["This Weekend", "weekend", ["302", "303", "304"]],
      ["HåfaPass 21+", "hafapass", ["302"]],
      ["HafaGolf", "hafagolf", ["303"]],
      ["Giveaways", "giveaways", ["301"]],
    ];
    for (const [label, param, expected] of cases) {
      await chips.getByRole("button", { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`filter=${param}$`));
      await expect(chips.getByRole("button", { name: label, exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect.poll(() => rowIds(page)).toEqual(expected);
    }
  });

  test("the filter survives reload and Back", async ({ page }) => {
    await open(page, "/events?filter=weekend");
    const chips = page.getByTestId("events-chips");
    await expect(chips.getByRole("button", { name: "This Weekend" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.reload();
    await expect(chips.getByRole("button", { name: "This Weekend" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect.poll(() => rowIds(page)).toEqual(["302", "303", "304"]);

    await page.getByTestId("tab-rewards").click();
    await expect(page).toHaveURL(/\/rewards$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/events\?filter=weekend$/);
    await expect(chips.getByRole("button", { name: "This Weekend" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

test.describe("event sheet and partner links", () => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1280, 800],
    [1536, 960],
  ] as const) {
    test(`Home keeps its weekend row, scroll and focus at ${width}px`, async ({
      page,
      browserName,
    }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/?drop=over");
      await expect(page.getByTestId("drop-hero")).toBeVisible();
      const row = page.getByTestId("event-row-303");
      await row.click({ trial: true });
      await page.evaluate(() => document.fonts.ready);
      await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await expect(row).toBeInViewport({ ratio: 1 });
      const y = await page.evaluate(() => scrollY);
      for (const action of ["close", "back"]) {
        // Use the keyboard for focus return on WebKit, which doesn't focus clicked buttons.
        if (browserName === "webkit") await row.press("Enter");
        else await row.click();
        await expect(page.getByTestId("event-sheet")).toBeVisible();
        await expect(page).toHaveURL(/\/\?drop=over$/);
        await expect(page.locator("body")).toHaveAttribute("data-view", "drop");
        if (action === "close")
          await page.getByRole("button", { name: "Close", exact: true }).click();
        else await page.goBack();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(row).toBeFocused();
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
      }
    });
  }

  test("tapping an event opens the sheet; its HafaGolf link goes through the click counter", async ({
    page,
    context,
  }) => {
    const counted: string[] = [];
    await context.route(`${API_ORIGIN}/api/v1/public/outbound/events/**`, (route) => {
      counted.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 200, contentType: "text/html", body: "<p>HafaGolf</p>" });
    });
    await open(page, "/events?filter=hafagolf");

    const row = page.getByTestId("event-row-303");
    await expect(row).toContainText("Choose your course on HafaGolf");
    await row.click();
    await expect(page).toHaveURL(/\/events\/synthetic-303\?filter=hafagolf$/);
    await expect(page.getByTestId("event-sheet")).toContainText("Choose your course on HafaGolf");
    await expect(page.locator('a[href*="maps/search"]')).toHaveCount(0);
    const sheet = page.getByTestId("sheet");
    await expect(sheet).toHaveClass(/open/);
    await expect(sheet.getByText("21+ event. Bring a valid photo ID.")).toBeVisible();
    const link = sheet.getByRole("link", { name: /Register on HafaGolf/ });
    await expect(link).toHaveAttribute("target", "_blank");

    const popup = page.waitForEvent("popup");
    await link.click();
    await (await popup).waitForLoadState();
    expect(counted).toEqual(["/api/v1/public/outbound/events/303"]);
  });
});

test.describe("calm empty and degraded states", () => {
  test("an empty feed makes no schedule promise", async ({ page }) => {
    await open(page, "/events", []);
    await expect(page.getByTestId("events-empty")).toHaveText("Nothing listed yet.");
  });

  test("an empty weekend on Home makes no schedule promise", async ({ page }) => {
    await open(page, "/", []);
    await expect(page.getByRole("region", { name: "This weekend" }).locator(".empty")).toHaveText(
      "Nothing on the list yet.",
    );
  });

  test("an empty filter says so and offers the next one", async ({ page }) => {
    await open(page, "/events?filter=tonight", []);
    const empty = page.getByTestId("events-empty");
    await expect(empty).toContainText("Quiet night");
    await empty.getByRole("button", { name: "See This Weekend" }).click();
    await expect(page).toHaveURL(/filter=weekend$/);
  });

  test("an unreachable events feed shows a calm retry and the Drop tab still works", async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
    await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
    // The Rewards shop catalog (p2.06) is live in this build too.
    await stubCatalog(page);
    await page.goto("/events");
    await expect(page.getByTestId("events-degraded")).toContainText("try again");
    await expect(page.getByTestId("screen-error")).toHaveCount(0);

    await page.getByTestId("tab-drop").click();
    await expect(page.getByRole("heading", { name: "This weekend" })).toBeVisible();
    await expect(page.getByText("This weekend’s list didn’t load.")).toBeVisible();
  });
});

test("rotating to portrait brings the selected filter back into view", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page, "/events");
  const chips = page.getByTestId("events-chips");
  const giveaways = chips.getByRole("button", { name: "Giveaways" });
  await giveaways.click();
  await expect(giveaways).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const chip = (await giveaways.boundingBox())!;
      const row = (await chips.boundingBox())!;
      return chip.x >= row.x && chip.x + chip.width <= row.x + row.width;
    })
    .toBe(true);
  await expect(giveaways).toHaveAttribute("aria-pressed", "true");
});

test("a HåfaPass 21+ event asks for photo ID without promising how age is checked", async ({
  page,
}) => {
  await open(page, "/events");
  await page.getByTestId("event-row-302").click();
  const sheet = page.getByTestId("sheet");
  await expect(sheet.getByText("21+ event. Bring a valid photo ID.")).toBeVisible();
  await expect(sheet).not.toContainText("checks age");
  await expect(sheet).not.toContainText("at the door");
  await page.goto("/events?filter=hafapass");
  await expect(page.locator(".evp-main .line")).toContainText(
    "Tickets run through HåfaPass. Bring your ID.",
  );
  await expect(page.locator(".evp-main")).not.toContainText("21+ check");
});

test.describe("keyboard focus brings the whole filter into view", () => {
  for (const [path, testId] of [
    ["/events", "events-chips"],
    ["/rewards/shop/all", "shop-chips"],
  ] as const) {
    test(`${path} at 390px`, async ({ page, browserName }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, path, FEED.slice(1));
      const chips = page.getByTestId(testId);
      const items = chips.locator("a, button");
      await expect(items.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const count = await items.count();
      expect(count).toBeGreaterThan(3);
      // Start from the item before the row so every chip is reached by Tab, not by a script.
      await items.first().focus();
      await page.keyboard.press(browserName === "webkit" ? "Shift+Alt+Tab" : "Shift+Tab");
      for (let i = 0; i < count; i++) {
        await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
        const item = items.nth(i);
        await expect(item).toBeFocused();
        await expect
          .poll(() =>
            item.evaluate((el) => {
              const { left, right } = el.getBoundingClientRect();
              const width = document.documentElement.clientWidth;
              return left >= 4 && right <= width - 4
                ? true
                : `${el.textContent} ${left} ${right} ${width}`;
            }),
          )
          .toBe(true);
      }
    });
  }
});
