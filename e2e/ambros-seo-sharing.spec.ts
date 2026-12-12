import { expect, test } from "@playwright/test";

// A9 / D-37: sharing tags, canonical links and the preview build's three noindex signals. The
// public API is unreachable on purpose (stubbed to fail), so the pages fall back to their own copy.

const IS_LIVE_ENV = Boolean(process.env.E2E_BASE_URL?.trim());

test.beforeEach(async ({ page }) => {
  test.skip(IS_LIVE_ENV, "Hermetic: runs against the local preview build only.");
  await page.route("**/api/v1/**", (route) => route.abort());
});

test("the home page carries the default sharing card, icons and Organization data", async ({
  page,
}) => {
  await page.goto("/");
  const head = page.locator("head");
  await expect(head.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    /^https:\/\/.+\/og-card\.png$/,
  );
  await expect(head.locator('meta[name="twitter:card"]')).toHaveAttribute(
    "content",
    "summary_large_image",
  );
  await expect(head.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/apple-touch-icon.png",
  );
  const jsonLd = JSON.parse(
    (await head.locator('script[type="application/ld+json"]').textContent()) ?? "{}",
  );
  expect(jsonLd["@type"]).toBe("Organization");
  expect(jsonLd.name).toBe("Ambros Inc.");
  await expect(head.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/$/);

  for (const asset of ["/og-card.png", "/apple-touch-icon.png", "/favicon.ico"]) {
    const response = await page.request.get(asset);
    expect(response.status(), asset).toBe(200);
  }
});

test("each page gets its own description and canonical as visitors navigate", async ({ page }) => {
  await page.goto("/careers");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /Open jobs at Ambros/,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/careers$/);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    "Careers · Ambros Inc.",
  );

  await page.goto("/oceania");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /island companies/,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/oceania$/);
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
});

test("tobacco and a missing brand stay out of search: noindex and no canonical", async ({
  page,
}) => {
  await page.goto("/brands/tobacco");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);

  // The API is down here, so a brand page shows its error state, not not-found: stub a 404.
  // (Playwright tries the most recently added route first.)
  await page.route("**/api/v1/public/brands/no-such-brand", (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: "{}" }),
  );
  await page.goto("/brands/no-such-brand");
  await expect(page).toHaveTitle(/Brand not found/);
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);

  await page.goto("/careers");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/careers$/);
});

test("a preview build keeps all three noindex signals and ships a sitemap", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,nofollow");

  const robots = await (await page.request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /");
  expect(robots).not.toContain("Sitemap:");

  const sitemap = await page.request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  expect(xml).toContain("<urlset");
  expect(xml).toMatch(/<loc>https:\/\/[^<]+\/careers<\/loc>/);
  expect(xml).not.toContain("/brands/tobacco");
});
