import { expect, test } from "@playwright/test";
import { catalogBody, stubCatalog } from "./fixtures/current-catalog";
import { relativeFeed, stubEventsFeed } from "./fixtures/current-events";

test.use({ reducedMotion: "reduce" });
test.beforeEach(async ({ page }) => {
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/media\.current-e2e\.invalid/, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="240"><rect width="200" height="240" fill="teal"/><text x="4" y="228" fill="white">Edge of print</text></svg>',
    }),
  );
  const body = catalogBody();
  body.items.find((item) => item.id === "fokai-towel")!.image.framed = true;
  await stubCatalog(page, () => body);
  await stubEventsFeed(page, relativeFeed());
});

for (const width of [320, 390, 768, 1280, 1536]) {
  test(`a single pickup window fits beside its weekday at ${width}px`, async ({ page }) => {
    const catalog = catalogBody();
    await stubCatalog(page, () => ({
      ...catalog,
      stores: catalog.stores.map((store) => ({
        ...store,
        pickup_weekdays: [2],
        pickup_windows: catalog.pickup_windows.slice(-1),
      })),
    }));
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/rewards/shop");
    await page.getByTestId("tile-bl-summer-tee").click();
    await page.locator(".pickup-locations summary").click();
    const times = page.locator(".pickup-locations dd");
    await expect(times).toHaveCount(catalog.stores.length);
    for (const time of await times.all()) {
      await expect(time).toHaveText("Tue, 4 – 6 PM");
      expect(
        await time.evaluate(
          (el) => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
        ),
      ).toBe(true);
    }
  });

  test(`Shop opens with All fully visible and preserves the framed photo at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/rewards/shop");
    const chip = page.getByTestId("shop-chips").locator('[aria-current="page"]');
    await expect(chip).toHaveText(/^All/);
    await page.evaluate(() => document.fonts.ready);
    await expect
      .poll(() =>
        chip.evaluate((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left >= 12 && right <= innerWidth - 12;
        }),
      )
      .toBe(true);
    await expect(page.getByTestId("footer-support-email")).toHaveCount(0);
    await expect(page.getByTestId("footer-support-phone")).toHaveAttribute(
      "href",
      "tel:+16714771826",
    );
    for (const id of ["footer-support-phone", "footer-shimizu-credit"]) {
      expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const tile = page.getByTestId("tile-fokai-towel");
    await expect(tile.locator(".tile-ph.fr")).toHaveCSS("padding", "0px");
    await expect(tile.locator("img")).toHaveCSS("object-fit", "cover");
    await tile.press("Enter");
    const photo = page.locator(".p-mat.fr img");
    await expect(photo).toHaveCSS("object-fit", "scale-down");
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(200);
    expect((await photo.boundingBox())!.width).toBeLessThanOrEqual(200);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tile-fokai-towel")).toBeFocused();
  });
}

test("display accents clear the date, and keyboard focus follows the surface", async ({
  page,
  browserName,
}) => {
  await page.goto("/events?filter=hafapass");
  const heading = page.locator("#evH");
  await expect(heading).toBeVisible();
  await expect(page.locator(".evp-intro")).toHaveCSS("background-color", "rgb(39, 204, 192)");
  for (const line of await page.locator(".evp-intro > *").all()) {
    await expect(line).toHaveCSS("color", "rgb(22, 22, 22)");
  }
  expect(
    await heading.evaluate((el) => parseFloat(getComputedStyle(el).marginTop)),
  ).toBeGreaterThan(5);
  await page.keyboard.press("Tab");
  await page.locator(".chip[aria-pressed=true]").focus();
  await expect(page.locator(":focus-visible")).toHaveCSS("outline-color", "rgb(10, 106, 99)");
  for (const path of ["/", "/scan"]) {
    await page.goto(path);
    await expect(page.locator(".skip")).toBeAttached();
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(page.locator(".skip")).toBeFocused();
    await expect(page.locator(".skip")).toHaveCSS("outline-color", "rgb(39, 204, 192)");
  }
  await page.locator(".top .brand").focus();
  await expect(page.locator(":focus-visible")).toHaveCSS("outline-color", "rgb(39, 204, 192)");
});

test("footer links wrap separately and See also keeps its links on a row of their own", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/terms");
  const footer = page.locator(".foot-links");
  await expect(footer).toHaveCSS("flex-wrap", "wrap");
  for (const link of await footer.getByRole("link").all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // "See also" is its own row: its 44px links reach over no other line's words.
  const row = page.locator(".legal-x p").last();
  await expect(row).toContainText("See also");
  for (const link of await row.getByRole("link").all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(link).toHaveCSS("margin-top", "0px");
    await expect(link).toHaveCSS("margin-bottom", "0px");
  }
});

test("manual entry clears the tabs without scrolling on a short phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/scan");
  const manual = page.getByRole("button", { name: "Type the code instead" });
  await expect(manual).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const rect = (await manual.boundingBox())!;
  expect(rect.y + rect.height).toBeLessThanOrEqual(
    (await page.locator(".tabbar").boundingBox())!.y,
  );
  await manual.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Shop starts at All and reveals the selected category again on resize", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/rewards/shop");
  const row = page.getByTestId("shop-chips");
  await expect(row.getByRole("link").first()).toHaveText(/^All/);
  expect(await row.evaluate((el) => el.scrollLeft)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  const last = row.getByRole("link").last();
  await last.click();
  await expect(last).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(last).toBeInViewport({ ratio: 1 });
});

test("the contact switch has an unclipped keyboard ring", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/join");
  const method = page.getByTestId("join-method-phone");
  await expect(method).toBeVisible();
  await page.keyboard.press("Tab");
  await method.focus();
  await expect(method).toHaveCSS("outline-style", "solid");
  await expect(method).toHaveCSS("outline-offset", "-2px");
});

test("a short item sheet fits without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/merch/bl-trucker.webp", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"/>',
    }),
  );
  await page.goto("/rewards/shop");
  await page.getByTestId("tile-bl-trucker").click();
  await expect(page.getByTestId("item-detail")).toContainText("8 × 12-packs");
  await expect(page.getByTestId("item-detail")).not.toContainText("starting from zero");
  await page.locator(".p-mat img").evaluate((img: HTMLImageElement) => img.decode());
  await page.evaluate(() => document.fonts.ready);
  const body = page.locator(".pbody");
  expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});

test("the last line of item details can clear the sticky actions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/rewards/shop");
  await page.getByTestId("tile-bl-summer-tee").click();
  const actions = page.locator(".item-detail .pfoot");
  expect(await actions.evaluate((el) => getComputedStyle(el, "::before").height)).toBe("24px");
  const underlyingY = await page.evaluate(() => window.scrollY);
  await page.locator(".pickup-locations summary").click();
  const body = page.locator(".pbody");
  // The toggle event runs after the click. Wait for the disclosure to reach the sheet top.
  await expect
    .poll(() =>
      body.evaluate((el) => {
        const open = el.querySelector(".pickup-locations[open]");
        return open && Math.abs(open.getBoundingClientRect().top - el.getBoundingClientRect().top);
      }),
    )
    .toBeLessThan(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(underlyingY);
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const footer = (await actions.boundingBox())!;
  const last = (await page.locator(".item-copy .p-text").last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(footer.y);
});

test.describe("phone taps", () => {
  test.use({ hasTouch: true });

  for (const [path, last] of [
    ["/events?filter=tonight", '[data-testid="events-empty"] button'],
    ["/events?filter=hafagolf", '[data-testid="event-row-202"]'],
    ["/rewards/shop/holiday", '[data-testid="shop-grid"] > :last-child'],
  ] as const) {
    test(`short results keep the footer nearby on direct load of ${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      const content = page.locator(last);
      await expect(content).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const box = (await content.boundingBox())!;
      const footer = (await page.getByTestId("site-footer").boundingBox())!;
      expect(footer.y - (box.y + box.height)).toBeLessThan(150);
    });
  }

  test("scrolling again releases the space held for a second tap", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/events");
    const tonight = page.getByTestId("events-chips").getByRole("button", { name: "Tonight" });
    await expect(tonight).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => window.scrollTo(0, 214));
    const box = (await tonight.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId("events-empty")).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(214);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBe(844);
  });

  for (const area of ["shop", "events"]) {
    for (const scroll of [0, area === "shop" ? 220 : 214]) {
      test(`${area} repeat taps stay on every filter at scroll ${scroll}`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const feed = relativeFeed();
        feed[0]!.giveaway = true;
        await stubEventsFeed(page, feed);
        const shop = area === "shop";
        const path = shop ? "/rewards/shop" : "/events";
        const row = page.getByTestId(`${area}-chips`);
        const chips = row.getByRole(shop ? "link" : "button");
        await page.goto(path);
        await expect(chips.last()).toBeVisible();
        const count = await chips.count();
        expect(count).toBe(shop ? 7 : 6);
        for (let index = 0; index < count; index++) {
          if (index) await page.goto(path);
          const chip = chips.nth(index);
          await expect(chip).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          // Leave even partially visible chips where they are. Swipe only to reach hidden ones.
          await chip.evaluate((el) => {
            const box = el.getBoundingClientRect();
            if (box.left > innerWidth - 50)
              el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
          });
          await page.evaluate((y) => window.scrollTo(0, y), scroll);
          const box = (await chip.boundingBox())!;
          const x = Math.min(box.x + box.width / 2, 350);
          const y = box.y + box.height / 2;
          const name = await chip.textContent();
          const destination = shop ? await chip.getAttribute("href") : path;
          expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
          for (let tap = 0; tap < 2; tap++) {
            await page.touchscreen.tap(x, y);
            await page.waitForTimeout(500);
            await expect(page.getByRole("dialog"), name!).toHaveCount(0);
            expect(new URL(page.url()).pathname).toBe(destination);
            await expect(chip).toHaveAttribute(
              shop ? "aria-current" : "aria-pressed",
              shop ? "page" : "true",
            );
            const after = (await chip.boundingBox())!;
            expect(Math.abs(after.x - box.x), name!).toBeLessThanOrEqual(3);
            expect(Math.abs(after.y - box.y), name!).toBeLessThanOrEqual(3);
            expect(after.height).toBe(box.height);
            expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
          }
        }
      });
    }
  }

  for (const [width, height] of [
    [390, 844],
    [375, 667],
  ] as const) {
    test(`opening pickup shows two complete stores above the actions at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/rewards/shop");
      await page.getByTestId("tile-bl-summer-tee").tap();
      await page.locator(".pickup-locations summary").tap();
      const stores = page.locator(".pickup-locations dl > div");
      await expect(stores.nth(1)).toBeVisible();
      await expect
        .poll(
          async () => {
            const first = (await stores.first().boundingBox())!;
            const second = (await stores.nth(1).boundingBox())!;
            const top = (await page.locator(".pbody").boundingBox())!.y;
            const actions = (await page.locator(".item-detail .pfoot").boundingBox())!.y;
            return Math.min(first.y - top, actions - 24 - second.y - second.height);
          },
          { timeout: 2000 },
        )
        .toBeGreaterThanOrEqual(0);
    });
  }
});

test("the towel fills the sheet at every width, and light cutouts have a darker mat", async ({
  page,
}) => {
  const catalog = catalogBody();
  const towel = catalog.items.find((item) => item.id === "fokai-towel")!;
  towel.image.path = "merch/fokai-towel.jpg";
  towel.image.framed = true;
  // Keep both photos in the shop under fresh IDs. The demo lists the originals as past drops.
  for (const item of catalog.items) {
    if (["king-grill-tee", "bad-day-hat"].includes(item.id)) item.id = `shop-${item.id}`;
  }
  await stubCatalog(page, () => catalog);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/rewards/shop");
  for (const id of [
    "bud-corduroy-hat",
    "bl-nfl-tee",
    "bud-winter-hat",
    "shop-king-grill-tee",
    "shop-bad-day-hat",
  ]) {
    await expect(page.getByTestId(`tile-${id}`).locator(".tile-ph")).toHaveCSS(
      "background-color",
      "rgb(223, 214, 199)",
    );
  }
  await expect(page.getByTestId("tile-mich-golf-tee").locator(".tile-ph")).toHaveCSS(
    "background-color",
    "rgb(242, 236, 226)",
  );
  await page.getByTestId("tile-fokai-towel").click();
  const mat = page.locator(".p-mat");
  for (const width of [320, 390, 768, 1280, 1536]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(mat.locator("img")).toHaveCSS("object-fit", "cover");
    expect((await mat.locator("img").boundingBox())!.width).toBe((await mat.boundingBox())!.width);
  }
  await page.goto("/rewards");
  const rungPhoto = page.getByTestId("rung-bud-corduroy-hat").locator(".rc-ph");
  await expect(rungPhoto).toBeVisible();
  await expect(rungPhoto).not.toHaveCSS("background-color", "rgb(223, 214, 199)");
});

// undefined drops the key from the JSON, like an API that predates the setting: the legacy 10 applies.
for (const sent of [10, 25, null, undefined]) {
  test(`the catalog rate controls every price and explanation (${sent})`, async ({ page }) => {
    const rate = sent === undefined ? 10 : sent;
    await stubCatalog(page, () => ({ ...catalogBody(), points_per_pack: sent }));
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of ["/?drop=over", "/rewards", "/scan"]) {
      await page.goto(url);
      if (url === "/rewards")
        await expect(page.getByTestId("points-guide").getByRole("listitem").nth(1)).toContainText(
          "Scratch the card and scan the code.",
        );
      else
        await expect(
          page.getByText(/Scratch the card in each 12-pack to earn points/).first(),
        ).toBeVisible();
      if (url !== "/scan") {
        await expect(page.getByTestId("ladder")).toBeVisible();
        if (url === "/rewards" && !rate)
          await expect(page.getByTestId("points-guide").locator(".price-points")).toHaveCount(0);
        const rung = page.getByTestId("rung-bl-trucker");
        await expect(rung).toContainText("80 pts");
        if (rate) await expect(rung).toContainText(`${Math.ceil(80 / rate)} × 12-packs`);
        else await expect(page.locator(".price-packs")).toHaveCount(0);
      }
      if (rate)
        await expect(page.locator("body")).toContainText(
          url.startsWith("/?") ? `${rate} pts per pack.` : `1 × 12-pack = ${rate} pts`,
        );
      else await expect(page.locator("body")).not.toContainText(/undefined|NaN|per pack|12-pack =/);
    }
    await page.goto("/rewards/shop");
    const tile = page.getByTestId("tile-bl-trucker");
    await expect(tile).toContainText("80 pts");
    await expect(tile.locator(".price-packs")).toHaveCount(rate ? 1 : 0);
    await tile.click();
    const detail = page.getByTestId("item-detail");
    await expect(detail).toContainText("80 pts");
    await expect(detail.locator(".price-packs")).toHaveCount(rate ? 1 : 0);
    if (!rate) await expect(detail).not.toContainText(/from zero|packs earn|undefined|NaN/);
  });
}
