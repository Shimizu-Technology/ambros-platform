import { expect, test, type Page } from "@playwright/test";
import { checkToolbar, phones } from "./fixtures/toolbar";

// p1.13 mosaic hero: the settled Harmon photo is the prerendered, no-JS and reduced-motion
// state; with motion, open-safe tiles (already filtered by the API) form the photo on scroll
// or Play. Hermetic: API and media requests are stubbed.

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());
const MEDIA = "https://media.ambros-e2e.invalid";
// 1×1 warm-paper PNG so tiles and photos load without network.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4/+L1fwAJYwPvZRUJxgAAAABJRU5ErkJggg==",
  "base64",
);

function siteSettings(tiles: number, target: "safe" | "none" = "safe") {
  return {
    age_gate_copy_version: 1,
    hero_eyebrow: "Ambros Inc. · Family-owned since 1949",
    hero_headline: "Generations serving Micronesia.",
    hero_subheadline:
      "Beverages, household goods and industrial supplies for Guam, Saipan, Palau and American Samoa.",
    home_brand_names: ["Budweiser", "Bacardi", "Fiji Water", "Huggies", "Ziploc"],
    hero_then_label: "Ypao Road · 1960s",
    hero_now_label: "Harmon · Today",
    hero_then_media: null,
    hero_now_media: null,
    hero_mosaic_caption: "Synthetic headquarters",
    hero_mosaic: {
      target:
        target === "none"
          ? null
          : {
              id: 1,
              object_key: "poc-v1/ambros-archive/ambros-front.jpg",
              url: `${MEDIA}/poc-v1/ambros-archive/ambros-front.jpg`,
              alt_text: "Synthetic Harmon headquarters photo",
              license_status: "licensed",
              usage_scope: "open_corporate",
            },
      tiles: Array.from({ length: tiles }, (_, i) => ({
        id: 100 + i,
        object_key: `poc-v1/ambros-mosaic/synthetic-${i}.jpg`,
        url: `${MEDIA}/poc-v1/ambros-mosaic/synthetic-${i}.jpg`,
        alt_text:
          i === 2
            ? "Synthetic founder portrait"
            : i === 23
              ? "Synthetic portrait"
              : `Synthetic mosaic photo ${i}`,
        focal_point: "50% 40%",
      })),
    },
    responsible_drinking_notice: "21+ · Enjoy responsibly",
    current_guam_bridge_copy: "Synthetic bridge copy.",
    terms_markdown: "# Terms",
    privacy_markdown: "# Privacy",
    applicant_privacy_notice: "Synthetic applicant notice.",
    footer_greeting: "Håfa adai.",
  };
}

async function installRoutes(page: Page, tiles = 30, target: "safe" | "none" = "safe") {
  await page.route("**/api/v1/public/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/site_settings")
      ? { site_settings: siteSettings(tiles, target) }
      : path.endsWith("/branches")
        ? { branches: [] }
        : path.endsWith("/jobs")
          ? { jobs: [], departments: [], platform_mode: "preview" }
          : path.endsWith("/history_milestones")
            ? { history_milestones: [] }
            : path.endsWith("/community_initiatives")
              ? { community_initiatives: [] }
              : path.endsWith("/events")
                ? { events: [] }
                : { announcements: [] };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await page.route(/\.(jpg|jpeg|png)(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }),
  );
}

test.describe("Mosaic hero (p1.13)", () => {
  test.skip(IS_LIVE_ENV, "Hermetic mosaic checks run against the local build only.");

  for (const width of [320, 390, 768]) {
    test(`mobile menu covers the running mosaic and opens Community at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await installRoutes(page);
      await page.goto("/");
      await expect(page.getByTestId("mosaic-hero")).toHaveAttribute("data-hero-state", "running");
      await page.getByRole("button", { name: "Open navigation menu" }).click();
      const menu = page.getByTestId("mobile-menu");
      await expect(menu).toHaveCSS("background-color", "rgb(244, 239, 230)");
      const box = (await menu.boundingBox())!;
      expect(box.y + box.height).toBe(844);
      expect(box.width).toBe(width);
      await menu.getByRole("link", { name: "Community" }).click();
      await expect(page).toHaveURL(/\/community$/);
      await expect(menu).toBeHidden();
    });
  }

  test("prerendered HTML and the no-JS page show the settled hero photo and headline", async ({
    browser,
    baseURL,
    request,
  }) => {
    const html = await (await request.get(`${baseURL}/`)).text();
    expect(html).toMatch(/<h1[^>]*>Generations serving Micronesia\.<\/h1>/);
    // Built from the public site-settings payload (hermetic fixture), never a hardcoded key.
    expect(html).toContain(
      '<img class="hero-photo" src="https://media.ambros-e2e.invalid/poc-v1/e2e/harmon.jpg"',
    );
    expect(html).not.toContain("ambros-front.jpg");

    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await installRoutes(page);
    await page.goto(`${baseURL}/`);
    const photo = page.locator("img.hero-photo");
    await expect(photo).toBeVisible();
    expect(await photo.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    await context.close();
  });

  test("reduced motion shows the settled photo with no tiles and no Play button", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await installRoutes(page);
    await page.goto(`${baseURL}/`, { waitUntil: "networkidle" });
    const hero = page.getByTestId("mosaic-hero");
    await expect(hero).toHaveAttribute("data-hero-state", "settled");
    await expect(page.getByTestId("mosaic-hero-photo")).toBeVisible();
    expect(
      await page.getByTestId("mosaic-hero-photo").evaluate((el) => getComputedStyle(el).opacity),
    ).toBe("1");
    await expect(hero.locator(".tile")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Play mosaic/ })).toHaveCount(0);
    for (const width of [390, 700, 768, 900, 1024, 1280, 1536]) {
      await page.setViewportSize({ width, height: 844 });
      const frame = page.getByTestId("mosaic-hero-frame");
      await expect(frame).toHaveCSS("overflow", "hidden");
      await expect(frame.locator("img")).toHaveCSS("transition-property", "none");
      await expect(hero).toHaveAttribute("data-hero-state", "settled");
      await expect(hero.locator(".tile")).toHaveCount(0);
      await expect(hero.locator(".play")).toBeHidden();
      if (width < 900) {
        expect(
          await frame.evaluate((el) => el.clientHeight / el.querySelector("img")!.clientHeight),
        ).toBeLessThan(0.93);
      }
    }
    await context.close();
  });

  test("desktop 1440: scroll forms the photo and the mosaic settles on it; no horizontal scroll", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await installRoutes(page);
    await page.goto(`${baseURL}/`, { waitUntil: "networkidle" });
    const hero = page.getByTestId("mosaic-hero");
    await expect(hero).toHaveAttribute("data-hero-state", "running");
    await expect(hero.locator(".tile")).toHaveCount(24);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    ).toBe(false);

    // Scroll past the pinned stretch: progress eases to 1 and the full photo shows.
    await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>("[data-testid=mosaic-hero]")!;
      window.scrollTo(0, root.offsetTop + root.offsetHeight);
    });
    await expect(hero).toHaveClass(/is-formed/, { timeout: 5000 });
    expect(
      await page.getByTestId("mosaic-hero-photo").evaluate((el) => getComputedStyle(el).opacity),
    ).toBe("1");
    await context.close();
  });

  test("a fast phone scroll hides Play on the first frame past the pin", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installRoutes(page);
    await page.goto("/");
    const hero = page.getByTestId("mosaic-hero");
    await expect(hero.locator(".play")).toBeVisible();
    const frame = await hero.evaluate(
      (root) =>
        new Promise((resolve) => {
          window.addEventListener(
            "scroll",
            () =>
              requestAnimationFrame(() => {
                const play = root.querySelector(".play")!;
                resolve({
                  formed: root.classList.contains("is-formed"),
                  visibility: getComputedStyle(play).visibility,
                });
              }),
            { once: true },
          );
          window.scrollTo({
            top: root.getBoundingClientRect().bottom + scrollY,
            behavior: "instant",
          });
        }),
    );
    expect(frame).toEqual({ formed: true, visibility: "hidden" });
  });

  test("the caption replaces Play and the scroll hint as soon as the photo is opaque", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installRoutes(page);
    await page.goto("/");
    const hero = page.getByTestId("mosaic-hero");
    await expect(hero.locator(".hero-strip .play")).toBeVisible();
    await hero.evaluate((root) => {
      const header = document.querySelector<HTMLElement>("[data-header]")!;
      const stage = root.querySelector<HTMLElement>(".hero-stage")!;
      const start = root.getBoundingClientRect().top + scrollY - header.offsetHeight;
      const span = root.offsetHeight - stage.offsetHeight;
      window.scrollTo({ top: start + span * 0.982, behavior: "instant" });
    });
    await expect(page.getByTestId("mosaic-hero-photo")).toHaveCSS("opacity", "1");
    await expect(hero.locator(".play")).toBeHidden();
    await expect(hero.locator(".hero-cap")).toHaveText("Synthetic headquarters");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(hero.locator(".play")).toBeVisible();
    await expect(hero.locator(".hero-cap")).toContainText("Scroll");
  });

  for (const width of [320, 390, 700, 768, 900, 999, 1024, 1280, 1536]) {
    test(`Play keeps portraits clear and focuses the named photo at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 768 ? 1024 : 844 });
      await installRoutes(page);
      await page.goto("/", { waitUntil: "networkidle" });
      const hero = page.getByTestId("mosaic-hero");
      await expect(hero).toHaveAttribute("data-hero-state", "running");
      await expect(hero.locator(".tile")).toHaveCount(width < 700 ? 12 : width < 1000 ? 16 : 24);
      await page.evaluate(() => document.fonts.ready);
      const frame = (await hero.locator(".hero-frame").boundingBox())!;
      const play = (await hero.locator(".play").boundingBox())!;
      expect(play.y).toBeGreaterThanOrEqual(frame.y + frame.height);
      expect(play.y + play.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      if (width >= 1280) {
        const clear = await hero.locator('.t-mem img[src$="synthetic-2.jpg"]').evaluate((img) => {
          const founder = img.closest<HTMLElement>(".tile")!;
          const later = document
            .querySelector('.t-mem img[src$="synthetic-23.jpg"]')!
            .closest<HTMLElement>(".tile")!;
          // Force a crossing so this checks stacking even when the scattered cells are far apart.
          const original = later.style.cssText;
          later.style.cssText = founder.style.cssText;
          const r = img.getBoundingClientRect();
          const visible = [0.3, 0.5, 0.7].every(
            (y) =>
              document
                .elementsFromPoint(r.x + r.width / 2, r.y + y * r.height)
                .find((el) => el.closest(".tile")) === img,
          );
          later.style.cssText = original;
          return visible;
        });
        expect(clear).toBe(true);
      }
      await expect(hero.locator(".tile--portrait img").first()).toHaveCSS("object-fit", "contain");
      const photos = hero.locator(".tile:not(.tile--portrait) .t-mem img");
      const fills = await photos.evaluateAll((images: HTMLImageElement[]) =>
        images.map((img) => {
          const { objectFit, objectPosition } = getComputedStyle(img);
          const { clientWidth: w, clientHeight: h, naturalWidth, naturalHeight } = img;
          const scale = (objectFit === "cover" ? Math.max : Math.min)(
            w / naturalWidth,
            h / naturalHeight,
          );
          return (
            w > 0 &&
            h > 0 &&
            naturalWidth * scale >= w - 0.5 &&
            naturalHeight * scale >= h - 0.5 &&
            objectPosition === "50% 40%"
          );
        }),
      );
      expect(fills.length).toBeGreaterThan(0);
      expect(fills.every(Boolean)).toBe(true);
      const photo = hero.locator(".hero-photo");
      await expect(photo).toHaveCSS("object-position", width < 900 ? "82% 56%" : "62% 56%");
      if (width < 900) {
        const visible = await photo.evaluate(
          (img) => img.parentElement!.clientHeight / img.clientHeight,
        );
        expect(visible).toBeLessThan(0.93);
      }
      // Compare the final tile's background origin with the settled photo crop.
      const cropError = await hero.evaluate((root) => {
        const tile = root.querySelector<HTMLElement>(".tile:last-child")!;
        const slice = tile.querySelector<HTMLElement>(".t-slice")!;
        const photo = root.querySelector<HTMLElement>(".hero-photo")!;
        const [x, y] = getComputedStyle(photo).objectPosition.split(" ").map(parseFloat);
        const [w, h] = slice.style.backgroundSize.split(" ").map(parseFloat);
        return Math.max(
          Math.abs(
            tile.offsetLeft +
              parseFloat(slice.style.backgroundPositionX) -
              ((photo.clientWidth - w!) * x!) / 100,
          ),
          Math.abs(
            tile.offsetTop +
              parseFloat(slice.style.backgroundPositionY) -
              ((photo.clientHeight - h!) * y!) / 100,
          ),
        );
      });
      expect(cropError).toBeLessThan(1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      ).toBe(false);

      await expect(hero.locator(".hero-cap")).toContainText("Scroll");
      await page.getByRole("button", { name: "Play mosaic" }).press("Enter");
      await expect(hero).toHaveClass(/is-formed/, { timeout: 6000 });
      await expect(page.getByRole("figure", { name: "Synthetic headquarters" })).toBeFocused();
      await expect(hero.locator(".hero-cap")).toHaveText("Synthetic headquarters");
    });
  }

  test("short phones keep both actions and the headquarters crest", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await installRoutes(page);
    await page.goto("/");
    const hero = page.getByTestId("mosaic-hero");
    await expect(hero).toHaveAttribute("data-hero-state", "settled");
    await expect(page.getByTestId("brands-door").getByText(/Fiji Water/)).toBeVisible();
    for (const link of await hero.getByRole("link").all())
      await expect(link).toBeInViewport({ ratio: 1 });
    await expect(hero.locator(".hero-frame")).toBeInViewport({ ratio: 1 });
    await expect(hero.locator(".hero-photo")).toHaveCSS("object-position", "82% 56%");
    // Exercise wider system font metrics even on machines with narrow defaults.
    await page.addStyleTag({
      content: ".hero-side { letter-spacing: 1px } .hero-side .btn { letter-spacing: 2px }",
    });
    await expect(hero.locator(".hero-lede")).toBeInViewport({ ratio: 1 });
    for (const link of await hero.getByRole("link").all())
      await expect(link).toBeInViewport({ ratio: 1 });
    await expect(hero.locator(".hero-frame")).toBeInViewport({ ratio: 1 });
  });

  test("a tap on the photos starts the same reveal", async ({ page }) => {
    await installRoutes(page);
    await page.goto("/");
    const hero = page.getByTestId("mosaic-hero");
    await expect(hero.locator(".play")).toBeVisible();
    await hero.locator(".hero-frame").click();
    await expect(hero).toHaveClass(/is-formed/, { timeout: 6000 });
  });

  test("an API with no open-safe tiles settles straight on the photo", async ({ page }) => {
    await installRoutes(page, 0);
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByTestId("mosaic-hero")).toHaveAttribute("data-hero-state", "settled");
    await expect(page.getByTestId("mosaic-hero-photo")).toBeVisible();
  });

  test("a flagged target (API returns target null) shows no hero photo, even with tiles", async ({
    page,
  }) => {
    await installRoutes(page, 6, "none");
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByTestId("mosaic-hero")).toHaveAttribute("data-hero-state", "settled");
    await expect(page.getByTestId("mosaic-hero-photo")).toHaveCount(0);
  });

  test("inner routes get a neutral app shell, never the homepage hero", async ({
    request,
    baseURL,
  }) => {
    const shell = await (await request.get(`${baseURL}/app-shell.html`)).text();
    expect(shell).toContain('<div id="app">');
    expect(shell).not.toContain("hero-photo");
    expect(shell).not.toContain("Generations serving Micronesia.");
  });
});

test("desktop height-only resize updates the stable height and hero", async ({ page }) => {
  test.skip(IS_LIVE_ENV, "Requires synthetic mosaic data.");
  await page.setViewportSize({ width: 1280, height: 768 });
  await installRoutes(page);
  await page.goto("/");
  const hero = page.locator(".hero.is-pinned");
  await expect(hero.locator(".play")).toBeVisible();
  expect(await page.evaluate(() => matchMedia("(pointer: fine)").matches)).toBe(true);
  const height = () => hero.evaluate((el) => el.getBoundingClientRect().height);
  const before = await height();
  await page.setViewportSize({ width: 1280, height: 860 });
  await expect(page.locator("html")).toHaveCSS("--vh-stable", "860px");
  await expect.poll(height).toBeGreaterThan(before + 200);
});

test.describe("phone toolbars", () => {
  test.skip(IS_LIVE_ENV, "Requires synthetic mosaic data.");
  test.use({ hasTouch: true, isMobile: true });
  for (const phone of phones) {
    test(`toolbar resize keeps Home steady at ${phone.width}x${phone.height}`, async ({ page }) => {
      await page.setViewportSize(phone);
      await installRoutes(page);
      await page.goto("/");
      await expect(page.locator(".hero.is-pinned .play")).toBeVisible();
      await checkToolbar(page, phone);
    });
  }

  test("a toolbar change and fast flings keep the full grid and photo in frame", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 402, height: 702 });
    await installRoutes(page);
    await page.goto("/");
    const hero = page.locator(".hero.is-pinned");
    await expect(hero.locator(".play")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const photo = hero.locator(".hero-photo");
    const layer = hero.locator(".mosaic");
    for (const height of [796, 702, 796]) {
      await page.setViewportSize({ width: 402, height });
      await expect
        .poll(() => layer.evaluate((el) => el.getBoundingClientRect().width))
        .toBeCloseTo(402, 0);
      await expect(photo).toHaveCSS("opacity", "1");
      for (const top of [950, 0]) {
        const frame = await hero.evaluate(
          (root, y) =>
            new Promise((resolve) => {
              window.addEventListener(
                "scroll",
                () =>
                  requestAnimationFrame(() => {
                    const img = root.querySelector<HTMLImageElement>(".hero-photo")!;
                    resolve({
                      progress: root.dataset.progress,
                      mosaic: getComputedStyle(root.querySelector(".mosaic")!).opacity,
                      photo: getComputedStyle(img).opacity,
                      loaded: img.complete && img.naturalWidth > 0,
                    });
                  }),
                { once: true },
              );
              window.scrollTo({ top: y, behavior: "instant" });
            }),
          top,
        );
        expect(frame).toEqual({
          progress: top ? "1.000" : "0.000",
          mosaic: top ? "0" : "1",
          photo: "1",
          loaded: true,
        });
      }
    }
  });

  test("pinch zoom cannot shorten the pin or overwrite the layout height", async ({ page }) => {
    await page.setViewportSize({ width: 440, height: 768 });
    await installRoutes(page);
    await page.goto("/");
    const hero = page.locator(".hero.is-pinned");
    await expect(hero.locator(".play")).toBeVisible();
    // Simulate WebKit exposing visual dimensions, then a resize while still zoomed.
    await page.evaluate(() => {
      Object.defineProperties(window, { innerWidth: { value: 220 }, innerHeight: { value: 384 } });
      window.dispatchEvent(new Event("resize"));
      Object.defineProperty(window.visualViewport, "scale", { value: 2 });
      Object.defineProperty(document.documentElement, "clientWidth", { value: 860 });
      window.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).toHaveCSS("--vh-stable", "768px");
    await expect(hero.locator(".play")).toBeVisible();
  });

  for (const [width, hidden, shown] of [
    [440, 860, 768],
    [390, 745, 664],
  ] as const) {
    test(`returning toolbars keep Play on screen after loading with them hidden at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: hidden });
      await installRoutes(page);
      await page.goto("/");
      const hero = page.getByTestId("mosaic-hero");
      const play = hero.locator(".play");
      await expect(play).toBeVisible();
      await expect(page.locator("html")).toHaveCSS("--vh-stable", `${hidden}px`);
      await page.evaluate(() => window.scrollTo({ top: 120, behavior: "instant" }));
      await expect
        .poll(() => hero.evaluate((el) => Number(el.dataset.progress)))
        .toBeGreaterThan(0);
      await page.setViewportSize({ width, height: shown });
      await expect(page.locator("html")).toHaveCSS("--vh-stable", `${hidden}px`);
      await expect
        .poll(() => hero.locator(".hero-stage").evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeCloseTo(shown, 0);
      const box = (await play.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(shown);
      const frame = (await hero.locator(".hero-frame").boundingBox())!;
      const art = (await hero.locator(".mosaic").boundingBox())!;
      expect(art.y + art.height).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
      // Play parks the page on the pin's end: progress 1 there, and 2px more unpins it.
      const pinEnd = () =>
        hero.evaluate((root) => {
          const stage = root.querySelector<HTMLElement>(".hero-stage")!;
          return Math.round(
            root.getBoundingClientRect().bottom + scrollY - stage.getBoundingClientRect().bottom,
          );
        });
      const boundary = () =>
        hero
          .locator(".hero-stage")
          .evaluate((stage) =>
            Math.round(
              stage.getBoundingClientRect().top -
                document.querySelector("[data-header]")!.getBoundingClientRect().bottom,
            ),
          );
      const endsFlush = async () => {
        await expect(hero).toHaveAttribute("data-progress", "1.000", { timeout: 6000 });
        const end = await pinEnd();
        expect(await page.evaluate(() => scrollY)).toBe(end);
        expect(Math.abs(await boundary())).toBe(0);
        await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), end + 2);
        await expect.poll(boundary).toBe(-2);
        await expect(hero).toHaveAttribute("data-progress", "1.000");
      };
      await play.click();
      await endsFlush();

      // Toolbars returning while Play runs move the end with them.
      await page.setViewportSize({ width, height: hidden });
      await page.reload();
      await expect(play).toBeVisible();
      await play.click();
      await page.setViewportSize({ width, height: shown });
      await endsFlush();
    });
  }

  test("scroll, Play and rotation keep the pinned photo covered", async ({ page }) => {
    await page.setViewportSize({ width: 440, height: 768 });
    await installRoutes(page);
    await page.goto("/");
    const hero = page.getByTestId("mosaic-hero");
    const play = hero.locator(".play");
    await expect(play).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const tile = hero.locator(".tile").first();
    const size = await tile.evaluate((el) => [el.clientWidth, el.clientHeight]);
    await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" }));
    await expect
      .poll(() => hero.evaluate((el) => Number(el.dataset.progress)))
      .toBeGreaterThan(0.3);
    await page.setViewportSize({ width: 440, height: 860 });
    await expect
      .poll(() => hero.locator(".hero-stage").evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeCloseTo(860, 0);
    // The same three columns span the screen. Rows now fill the extra space
    // instead of uniformly magnifying the layer beyond the screen edges.
    expect(await tile.evaluate((el) => el.clientWidth)).toBe(size[0]);
    await expect.poll(() => tile.evaluate((el) => el.clientHeight)).toBeGreaterThan(size[1]!);
    const frame = (await hero.locator(".hero-frame").boundingBox())!;
    const art = (await hero.locator(".mosaic").boundingBox())!;
    expect(art.y + art.height).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
    const end = await hero.evaluate((root) => {
      const stage = root.querySelector<HTMLElement>(".hero-stage")!;
      return Math.round(
        root.getBoundingClientRect().bottom + scrollY - stage.getBoundingClientRect().bottom,
      );
    });
    const scroll = (top: number) =>
      page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), top);
    const boundary = () =>
      hero
        .locator(".hero-stage")
        .evaluate((stage) =>
          Math.round(
            stage.getBoundingClientRect().top -
              document.querySelector("[data-header]")!.getBoundingClientRect().bottom,
          ),
        );
    await scroll(end);
    await expect(hero).toHaveAttribute("data-progress", "1.000");
    expect(await boundary()).toBe(0);
    await scroll(end + 2);
    await expect.poll(boundary).toBe(-2);
    await scroll(200);
    await expect(play).toBeVisible();
    await play.click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(end);
    expect(await boundary()).toBe(0);
    await expect(hero).toHaveAttribute("data-progress", "1.000", { timeout: 6000 });
    await scroll(0);
    await page.setViewportSize({ width: 860, height: 440 });
    await expect(hero).toHaveAttribute("data-hero-state", "settled");
    await expect(hero.locator(".hero-frame")).toHaveJSProperty("clientWidth", 860);
    await page.setViewportSize({ width: 440, height: 860 });
    await expect(hero.locator(".tile")).toHaveCount(12);
    await expect(hero.locator(".hero-frame")).toHaveJSProperty("clientWidth", 440);
    expect(await tile.evaluate((el) => el.clientHeight)).toBeGreaterThan(size[1]!);
    await play.click();
    await expect(hero).toHaveClass(/is-formed/, { timeout: 6000 });
  });
});
