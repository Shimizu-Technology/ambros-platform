import { expect, test, type Page } from "@playwright/test";
import { checkToolbar, phones } from "./fixtures/toolbar";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
import { feedRow, guamTime, stubEventsFeed } from "./fixtures/current-events";
import { dropPhoto, stubPromotionsFeed } from "./fixtures/current-promotions";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/media\.current-e2e\.invalid/, (route) =>
    route.fulfill({ path: "apps/current/public/favicon.svg", contentType: "image/svg+xml" }),
  );
  await stubEventsFeed(page, []);
  await stubPromotionsFeed(page, []);
});

test.describe("between drops on a 3x phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });

  test("requests the medium reward photo and keeps the header dark through the first scroll", async ({
    page,
  }) => {
    const photo = dropPhoto("https://media.current-e2e.invalid");
    const items = catalogItems().map((item) =>
      item.id === "fokai-towel"
        ? { ...item, image: { ...item.image, ...photo, path: null, framed: true } }
        : item,
    );
    await stubCatalog(page, () => catalogBody(items));
    const files: string[] = [];
    await page.route("**/drop-photo/*.webp", (route) => {
      const file = new URL(route.request().url()).pathname;
      files.push(file);
      return route.fulfill({ path: `e2e/fixtures${file}` });
    });
    await page.goto("/?drop=over");
    await expect(page.getByTestId("drop-hero")).toContainText(
      "Budweiser, Bud Light and Michelob Ultra 12-packs",
    );
    const hero = page.getByTestId("drop-hero").locator("img");
    await expect
      .poll(() => hero.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect(files).toEqual(["/drop-photo/medium.webp"]);
    const header = page.getByTestId("site-header");
    for (const y of [1, 24, 25]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
      await expect(header).toHaveCSS(
        "background-color",
        y === 25 ? "rgb(255, 255, 255)" : "rgb(22, 22, 22)",
      );
    }
  });
});

test("six rewards fit in a single ascending row at narrow desktop widths", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/rewards");
  await expect(page.getByTestId("points-guide")).toContainText(
    "Choose your gear and a pickup time.",
  );
  const cards = page.getByTestId("ladder").getByRole("button");
  await expect(cards).toHaveCount(6);
  const next = page.getByTestId("next-drop");
  await expect(next).toContainText("The Fōkai drop");
  await expect(next.locator("time")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1024, 1100, 1160]) {
    await page.setViewportSize({ width, height: 900 });
    const steps = await page
      .getByTestId("ladder")
      .getByRole("listitem")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const { left, top, right } = node.getBoundingClientRect();
          return { left, top, right, overflow: node.scrollWidth - node.clientWidth };
        }),
      );
    for (const [index, step] of steps.entries()) {
      expect(step.overflow).toBe(0);
      expect(step.right).toBeLessThanOrEqual(width);
      if (index > 0) {
        expect(step.left).toBeGreaterThan(steps[index - 1]!.right);
        expect(step.top).toBeLessThan(steps[index - 1]!.top);
      }
    }
  }
});

test("Shop all spans the page below active prize drawings", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/rewards");
  await expect(page.getByRole("region", { name: "Prize drawings" })).toBeVisible();
  const categories = page.getByTestId("shop-categories");
  const label = categories.getByText("Prize drawings", { exact: true });
  await expect(label).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1024, 1280, 1536]) {
    await page.setViewportSize({ width, height: 900 });
    const lists = (await page.getByTestId("rewards-lists").boundingBox())!;
    const grid = (await categories.boundingBox())!;
    expect(grid.width).toBe(lists.width);
    expect(grid.y).toBeGreaterThanOrEqual(lists.y + lists.height);
    expect(
      await categories.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length),
    ).toBe(3);
    expect(
      await label.evaluate(
        (el) => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
      ),
    ).toBe(true);
  }
});

for (const { width, framed, nativeWidth } of [
  { width: 1280, framed: false, nativeWidth: 300 },
  { width: 390, framed: true, nativeWidth: 200 },
  { width: 1280, framed: true, nativeWidth: 200 },
]) {
  test(`a small ${framed ? "framed" : "unframed"} upload keeps its native size at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const url = "https://media.current-e2e.invalid/upload/small.webp";
    const sizes = [{ url, width: nativeWidth, height: 200 }];
    const items = catalogItems().map((item) =>
      item.id === "fokai-towel"
        ? { ...item, image: { ...item.image, path: null, url, framed, sizes } }
        : item,
    );
    await stubCatalog(page, () => catalogBody(items));
    await page.route(url, (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${nativeWidth}" height="200"/>`,
      }),
    );
    await page.goto("/?drop=over");
    const photo = page.locator(".merch-photo img");
    await expect(photo).toHaveAttribute("srcset", `${url} ${nativeWidth}w`);
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(nativeWidth);
    if (framed) await expect(photo).toHaveCSS("object-fit", "cover");
    expect(await photo.boundingBox()).toMatchObject({ width: nativeWidth, height: 200 });
  });
}

test("a small shirt upload keeps its width in the category and ladder", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const url = "https://media.current-e2e.invalid/upload/shirt.webp";
  const items = catalogItems().map((item) =>
    item.id === "bl-summer-tee"
      ? {
          ...item,
          on_ladder: true,
          image: {
            ...item.image,
            framed: true,
            path: null,
            url,
            sizes: [{ url, width: 120, height: 80 }],
          },
        }
      : item,
  );
  await stubCatalog(page, () => catalogBody(items));
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"/>',
    }),
  );
  await page.goto("/rewards");
  const category = page.getByTestId("shop-categories").getByRole("link", { name: /^Shirts/ });
  for (const tile of [page.getByTestId("rung-bl-summer-tee"), category]) {
    const photo = tile.locator("img");
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toHaveAttribute("srcset", `${url} 120w`);
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(120);
    await expect(photo).toHaveCSS("object-fit", "scale-down");
  }
});

test("a missing photo fills the featured reward area with the light placeholder", async ({
  page,
}) => {
  const items = catalogItems();
  items.find((item) => item.id === "fokai-towel")!.image.path = null;
  await stubCatalog(page, () => catalogBody(items));
  await page.goto("/?drop=over");
  const area = page.locator(".merch-photo");
  const placeholder = area.getByTestId("item-photo-placeholder");
  await expect(placeholder).toHaveCSS("background-color", "rgb(247, 248, 248)");
  for (const width of [320, 390, 1280, 1536]) {
    await page.setViewportSize({ width, height: 844 });
    const box = (await area.boundingBox())!;
    expect(box.height).toBeGreaterThan(120);
    expect(await placeholder.boundingBox()).toEqual(box);
  }
});

for (const width of [320, 390, 1280, 1536]) {
  test(`between drops, the featured reward opens from photo and price at ${width}px`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(guamTime(2026, 12, 11, 12));
    await stubEventsFeed(page, [
      feedRow(1, guamTime(2026, 12, 11, 20)),
      feedRow(2, guamTime(2026, 12, 14, 0)),
      feedRow(3, guamTime(2026, 12, 15, 9)),
      feedRow(4, guamTime(2026, 12, 16, 9)),
    ]);
    const catalog = catalogBody(catalogItems().filter((item) => item.kind === "merch"));
    catalog.items[0]!.image.framed = true;
    const shirt = catalog.items.find((item) => item.id === "bl-summer-tee")!;
    shirt.image.path = null;
    shirt.image.url = "https://media.current-e2e.invalid/uploads/replacement.webp";
    shirt.image.framed = width >= 1024;
    await stubCatalog(page, () => catalog);
    await page.route("**/merch/fokai-towel.webp", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="teal"/></svg>',
      }),
    );
    await page.goto("/?drop=over");
    const hero = page.getByTestId("drop-hero");
    const feature = hero.locator(".merch-feature");
    const photo = feature.locator("img");
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(200);
    await page.evaluate(() => document.fonts.ready);
    expect((await photo.boundingBox())!.width).toBeLessThanOrEqual(200);
    const ladder = page.getByTestId("ladder").getByRole("button");
    await expect(ladder).toHaveCount(4);
    const first = (await ladder.first().boundingBox())!;
    const last = (await ladder.last().boundingBox())!;
    expect(last.x).toBeGreaterThan(first.x);
    if (width >= 1024) expect(last.y).toBeLessThan(first.y);
    else expect(last.y).toBeGreaterThan(first.y);
    for (const target of [photo, feature.locator(".price-points")]) {
      await target.click();
      const detail = page.getByTestId("item-detail");
      await expect(detail).toContainText(catalog.items[0]!.title);
      await detail.locator(".pickup-locations summary").click();
      await expect(detail.locator("dt").first()).toContainText(catalog.stores[0]!.name);
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(/\/\?drop=over$/);
      // WebKit clicks don't focus a button, so Sheet falls back to the main landmark.
      await expect(browserName === "webkit" ? page.locator("#main") : feature).toBeFocused();
    }
    await feature.press("Enter");
    await expect(page.getByTestId("item-detail")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(feature).toBeFocused();
    const upcoming = page.getByRole("region", { name: "Coming up" });
    await expect(upcoming.getByRole("button")).toHaveCount(2);
    await expect(upcoming.getByTestId("event-row-2")).toBeVisible();
    await expect(page.getByTestId("event-row-4")).toHaveCount(0);
    await expect(page.locator(".ev-when span").first()).toHaveText("Tonight");
    for (const label of await page.locator(".tab:visible, .ev-when span").all()) {
      await expect(label).toHaveCSS("font-size", "13px");
      expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await hero.getByRole("link", { name: "Browse Rewards" }).click();
    const categories = page.getByTestId("shop-categories");
    await expect(categories.locator("img")).toHaveCount(6);
    expect(
      await categories
        .locator("img")
        .evaluateAll((images) => new Set(images.map((image) => image.getAttribute("src"))).size),
    ).toBe(6);
    const shirts = categories.getByRole("link", { name: /^Shirts/ });
    await expect(shirts.locator("img")).toHaveAttribute("src", shirt.image.url);
    await expect(shirts.locator("img")).toHaveCSS("object-fit", "scale-down");
    const columns = await categories.evaluate(
      (el) => new Set([...el.children].map((tile) => tile.getBoundingClientRect().left)).size,
    );
    expect(columns).toBe(width >= 1024 ? 3 : 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await shirts.click();
    const tee = page.getByTestId("tile-bl-summer-tee");
    await expect(tee.locator("img")).toHaveCSS("object-fit", "scale-down");
    await expect(tee.locator("img")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await tee.click();
    await expect(page.locator(".p-mat img")).toHaveCSS("border-top-width", "0px");
    await expect(page.locator(".p-mat img")).toHaveCSS("object-fit", "scale-down");
  });
}

for (const upcoming of [false, true]) {
  test(`the phone ladder follows an empty weekend ${upcoming ? "with" : "without"} upcoming events`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(guamTime(2026, 12, 11, 12));
    await stubCatalog(page, () => catalogBody());
    if (upcoming) await stubEventsFeed(page, [feedRow(1, guamTime(2026, 12, 14, 9))]);
    await page.goto("/?drop=over");
    const weekend = page.getByRole("region", { name: "This weekend" });
    await expect(weekend.locator(".empty")).toBeVisible();
    const coming = page.getByRole("region", { name: "Coming up" });
    await expect(coming).toHaveCount(upcoming ? 1 : 0);
    const events = (await (upcoming ? coming : weekend).boundingBox())!;
    const ladder = (await page.locator("#home-ladder").boundingBox())!;
    expect(events.y + events.height).toBeLessThanOrEqual(ladder.y);
  });
}

test("the last step gives no date between drops on Home and Rewards", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/?drop=over");
  await expect(page.locator(".merch-notice")).toContainText("Check here for the next drop.");
  for (const home of [true, false]) {
    if (!home) {
      await page.getByRole("link", { name: "Browse Rewards" }).click();
      await expect(page).toHaveURL(/\/rewards/);
    }
    const ladder = page.getByTestId("ladder");
    const next = ladder.getByTestId("next-drop");
    await expect(next).toContainText("Date to come.");
    await expect(next).toHaveCSS("border-top-style", "dashed");
    await expect(next.getByRole("button")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 390, 768, 1280, 1536]) {
      await page.setViewportSize({ width, height: 844 });
      // Home remounts the ladder when it swaps places with the weekend section.
      if (home) {
        await expect(page.locator("#home-ladder, #h-wk")).toHaveText(
          width < 768 ? ["This weekend", "The ladder"] : ["The ladder", "This weekend"],
        );
      }
      const cards = ladder.getByRole("button");
      const last = (await cards.last().boundingBox())!;
      const step = (await next.boundingBox())!;
      if (width !== 768) expect(step.x).toBeGreaterThan(last.x);
      if (width >= 1024) {
        expect(step.y).toBeLessThan(last.y);
        for (const card of await cards.all()) {
          const packs = card.locator(".price-packs");
          await expect(packs.locator(".price-separator")).toBeHidden();
          const points = (await card.locator(".price-points").boundingBox())!;
          expect((await packs.boundingBox())!.y).toBeGreaterThan(points.y);
        }
      } else expect(step.y).toBeGreaterThan(last.y);
      expect(step.x + step.width).toBeLessThanOrEqual(width);
    }
  }
});

test("the framed feature fits beside or above the name at every height", async ({ page }) => {
  const items = catalogItems().filter((item) => item.kind === "merch");
  const umbrella = items.find((item) => item.id === "fokai-umbrella")!;
  umbrella.image.framed = true;
  await stubCatalog(page, () => catalogBody(items));
  await page.clock.setFixedTime(guamTime(2026, 12, 11, 12));
  await stubEventsFeed(page, [feedRow(1, guamTime(2026, 12, 11, 20))]);
  await page.route("**/merch/fokai-umbrella.webp", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="420"/>',
    }),
  );
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/?drop=over");
  const box = page.locator(".merch-photo");
  const photo = box.locator("img");
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(420);
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [375, 667],
    [320, 568],
    [390, 844],
    [430, 932],
    [767, 1024],
    [768, 1024],
    [899, 1024],
    [1280, 800],
    [1536, 864],
  ] as const) {
    await page.setViewportSize({ width, height });
    // The stable height follows the resize event; measure once it has.
    await expect(page.locator("html")).toHaveCSS("--vh-stable", `${height}px`);
    const rect = (await box.boundingBox())!;
    expect(await photo.boundingBox(), String(width)).toEqual(rect);
    const caption = page.locator(".merch-caption");
    await expect(caption).toContainText(umbrella.title);
    await expect(caption).toContainText("100 pts");
    if (height <= 740) {
      expect(rect.x + rect.width).toBeLessThanOrEqual((await caption.boundingBox())!.x);
      if (width === 375) {
        const price = (await caption.locator(".price-packs").boundingBox())!;
        expect(price.y + price.height).toBeLessThanOrEqual(
          (await page.locator(".tabbar").boundingBox())!.y,
        );
      }
    } else {
      expect(rect.width).toBe((await page.locator(".merch-feature").boundingBox())!.width);
      expect(rect.width).toBeLessThanOrEqual(420);
      expect(rect.height).toBeCloseTo(width < 900 ? height * 0.3 : 420, 1);
      expect(rect.y + rect.height).toBeLessThanOrEqual(
        (await caption.locator("strong").boundingBox())!.y,
      );
    }
    await expect(photo).toHaveCSS("object-fit", "cover");
    const ladder = page.getByTestId("ladder");
    const rungs = ladder.getByRole("button");
    await expect(rungs).toHaveCount(4);
    const weekend = page.getByRole("region", { name: "This weekend" });
    await expect(page.locator("#home-ladder, #h-wk")).toHaveText(
      width < 768 ? ["This weekend", "The ladder"] : ["The ladder", "This weekend"],
    );
    const grid = (await ladder.boundingBox())!;
    const events = (await weekend.boundingBox())!;
    if (width < 768) {
      expect(events.y).toBeGreaterThan(rect.y + rect.height);
      expect(events.y + events.height).toBeLessThanOrEqual(grid.y);
    } else {
      expect(grid.y + grid.height).toBeLessThanOrEqual(events.y);
    }
    if (width === 768) {
      const next = (await ladder.getByTestId("next-drop").boundingBox())!;
      const last = (await rungs.last().boundingBox())!;
      expect(next.x).toBe(grid.x);
      expect(next.width).toBe(grid.width);
      expect(next.y).toBeGreaterThanOrEqual(last.y + last.height);
      const first = (await rungs.first().boundingBox())!;
      const second = (await rungs.nth(1).boundingBox())!;
      expect(second.y).toBeLessThan(first.y);
      const heading = (await page.locator("#h-drop").boundingBox())!;
      expect(rect.x).toBeGreaterThan(heading.x + heading.width);
      expect(rect.y).toBeLessThan(heading.y + heading.height);
      expect(second.x).toBeGreaterThan(first.x);
      expect((await rungs.nth(2).boundingBox())!.y).toBeGreaterThan(first.y);
    }
    if (width >= 1024) {
      await expect(page.locator("#home-ladder")).toHaveCSS(
        "font-size",
        await page.locator("#h-wk").evaluate((el) => getComputedStyle(el).fontSize),
      );
    }
  }
});

function brokenPacks(page: Page) {
  return page.evaluate(() => {
    const broken: string[] = [];
    const walker = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (const match of text.matchAll(/12-packs?/g)) {
        const range = document.createRange();
        range.setStart(node, match.index!);
        range.setEnd(node, match.index! + match[0].length);
        if (range.getClientRects().length > 1) broken.push(text);
      }
    }
    return broken;
  });
}

test("12-pack never breaks after the hyphen on Home and Rewards at 390px", async ({ page }) => {
  await stubCatalog(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const state of ["before", "live"]) {
    await page.goto(`/?drop=${state}`);
    await expect(page.getByTestId("drop-hero")).toContainText("12-pack");
    await page.evaluate(() => document.fonts.ready);
    expect(await brokenPacks(page), state).toEqual([]);
  }
  await page.goto("/?drop=over");
  for (const home of [true, false]) {
    if (!home) {
      await page.getByRole("link", { name: "Browse Rewards" }).click();
      await expect(page).toHaveURL(/\/rewards/);
    }
    const path = home ? "/" : "/rewards";
    await expect(page.getByTestId("ladder")).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    const split = await brokenPacks(page);
    expect(split, path).toEqual([]);
  }
});

test.describe("phone toolbars", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const phone of phones) {
    test(`toolbar resize keeps Home steady at ${phone.width}x${phone.height}`, async ({ page }) => {
      await page.setViewportSize(phone);
      await stubCatalog(page);
      await page.goto("/?drop=over");
      await expect(page.locator(".merch-feature")).toBeVisible();
      await expect(page.getByTestId("ladder")).toBeVisible();
      await checkToolbar(page, phone);
    });
  }
});
