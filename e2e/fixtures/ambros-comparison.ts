import type { Page } from "@playwright/test";

const origin = "https://media.ambros-e2e.invalid";

function photo(side: "then" | "now") {
  const key = `poc-v1/e2e/synthetic-${side}.svg`;
  return {
    id: side === "then" ? 21 : 22,
    object_key: key,
    url: `${origin}/${key}`,
    alt_text: `Synthetic ${side} photo`,
    license_status: "licensed",
    usage_scope: "open_corporate",
  };
}

export const comparisonPhotos = {
  hero_then_media: photo("then"),
  hero_now_media: photo("now"),
};

export async function stubComparisonPhotos(page: Page) {
  await page.route(`${origin}/poc-v1/e2e/synthetic-*.svg`, (route) => {
    const fill = route.request().url().endsWith("then.svg") ? "#777" : "#a9875a";
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${fill}"/></svg>`,
    });
  });
}
