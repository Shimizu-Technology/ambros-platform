import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
import { expect, test, type Page } from "@playwright/test";

// Slice L1: Current Guam's Terms, Privacy and Official Rules come from the admin (site_settings)
// through GET /api/v1/public/current_legal_pages, with their Last updated dates. Hermetic: the
// build's API host is `.invalid` and this spec stubs the one call.

const LEGAL = {
  legal_pages: {
    terms: {
      markdown:
        "# Points\n\nCodes from Bud Family and Michelob Ultra 12-packs add points to your account once per code. Points can’t be sold or transferred, and have no cash value.\n\n# Drops and prize drawings\n\nPrize drawings run under their own [Official Rules](/rules).",
      // 20:00 UTC on Dec 10 is already Dec 11 in Guam.
      updated_at: "2026-12-10T20:00:00Z",
    },
    privacy: { markdown: "# What we collect\n\nYour mobile number.", updated_at: null },
    official_rules: {
      markdown:
        "# No purchase necessary\n\n**NO PURCHASE NECESSARY TO ENTER OR WIN.**\n\n# Free entry by mail\n\n- One entry per envelope\n- Same chance as any other entry",
      updated_at: "2026-12-11T03:00:00Z",
    },
  },
  member_support: { email: "help@current-e2e.test", phone: "(671) 000-0100", label: null },
};

async function stub(page: Page, status = 200) {
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(LEGAL) }),
  );
}

for (const width of [320, 390, 1280, 1536]) {
  test.describe(`Current Guam legal pages at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stub(page);
    });

    test("Terms show the staff text and its date, with no draft banner or expiry promise", async ({
      page,
    }) => {
      await page.goto("/terms");
      const body = page.getByTestId("legal-body");
      await expect(body.getByRole("heading", { level: 2, name: "Points" })).toBeVisible();
      await expect(page.getByTestId("legal-updated")).toHaveText("Last updated December 11, 2026.");
      const text = await page.locator("main").innerText();
      expect(text).not.toMatch(/Preview draft|counsel approve|365|#|\*\*/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });

    test("staff links still open Rules without a drawing in site navigation", async ({ page }) => {
      await stubCatalog(page, () =>
        catalogBody(catalogItems().filter((item) => item.kind === "merch")),
      );
      await page.goto("/terms");
      await page.getByTestId("legal-body").getByRole("link", { name: "Official Rules" }).click();
      await expect(page).toHaveURL(/\/rules$/);
      await expect(page.getByRole("heading", { level: 1, name: "Official Rules" })).toBeVisible();
      const body = page.getByTestId("legal-body");
      await expect(page.getByText(/No prize drawings are running now/)).toBeVisible();
      await expect(page.getByRole("link", { name: "How points work" })).toHaveAttribute(
        "href",
        "/rewards",
      );
      await expect(body.locator("strong")).toHaveText("NO PURCHASE NECESSARY TO ENTER OR WIN.");
      await expect(body.locator("li")).toHaveCount(2);
      await expect(
        page.getByTestId("site-footer").getByRole("link", { name: "Official Rules" }),
      ).toHaveCount(0);
      await expect(page.locator(".legal-x")).not.toContainText("prize drawings");
      await expect(page.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
      // Links between the pages are at least 44px tall.
      for (const link of await page.locator(".legal-x a").all()) {
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });

    test("the points guide leads to Scan, and a wrong address leads home", async ({ page }) => {
      await stubCatalog(page);
      await page.goto("/rules");
      await page.getByRole("link", { name: "How points work" }).click();
      const guide = page.getByTestId("points-guide");
      await expect(guide).toContainText("Budweiser, Bud Light and Michelob Ultra 12-packs");
      await expect(guide.getByRole("listitem")).toHaveCount(3);
      const scan = guide.getByRole("link");
      const list = guide.getByRole("list");
      await expect(list).toHaveCSS("margin-top", "8px");
      await expect(list).toHaveCSS("margin-bottom", "0px");
      await expect(guide).toContainText("pts.");
      // The words of the three steps and the rate line sit the same distance apart.
      const gaps = await guide.evaluate((el) => {
        const lines: { top: number; bottom: number }[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            const last = lines.at(-1);
            if (last && rect.top < last.bottom - 1) {
              last.top = Math.min(last.top, rect.top);
              last.bottom = Math.max(last.bottom, rect.bottom);
            } else lines.push({ top: rect.top, bottom: rect.bottom });
          }
        }
        return lines.slice(1).map((line, i) => line.top - lines[i].bottom);
      });
      // Lines inside one step wrap closer together; the gaps between steps are the largest.

      const between = [...gaps].sort((a, b) => b - a).slice(0, 3);
      expect(Math.max(...between) - Math.min(...between)).toBeLessThan(5);
      expect((await scan.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await scan.click();
      await expect(page).toHaveURL(/\/scan$/);
      await page.goto("/unknown-page");
      await page.getByRole("link", { name: "Go home" }).click();
      await expect(page).toHaveURL("/");
    });

    test("Privacy has no date line when none is known", async ({ page }) => {
      await page.goto("/privacy");
      await expect(page.getByTestId("legal-body")).toContainText("Your mobile number.");
      await expect(page.getByTestId("legal-updated")).toHaveCount(0);
    });
  });
}

test("Official Rules agrees with Rewards when an open drawing carries a demo notice", async ({
  page,
}) => {
  await stub(page);
  await stubCatalog(page, () =>
    catalogBody(catalogItems().map((item) => ({ ...item, entries_open: true }))),
  );
  await page.goto("/rewards");
  await expect(page.getByTestId("rung-raffle-canopy")).toBeVisible();
  const demo = await page.getByTestId("raffle-rules-note").isVisible();
  const rules = page.getByTestId("site-footer").getByRole("link", { name: "Official Rules" });
  await expect(rules).toHaveCount(demo ? 0 : 1);
  if (demo) await page.goto("/rules");
  else await rules.click();
  await expect(page.getByTestId("legal-body")).toBeVisible();
  await expect(page.getByText(/No prize drawings are running now/)).toHaveCount(demo ? 1 : 0);
});

test("phone-only support links to the same number in Terms and the footer", async ({ page }) => {
  await stub(page);
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    route.fulfill({
      json: {
        legal_pages: {
          ...LEGAL.legal_pages,
          terms: {
            markdown: "# Contact us\n\nCall [+1 (671) 000-0100](tel:+16710000100).",
            updated_at: null,
          },
        },
        member_support: { email: null, phone: "+1 (671) 000-0100", label: "Main line" },
      },
    }),
  );
  await page.goto("/terms");
  await expect(
    page.getByTestId("legal-body").getByRole("link", { name: "+1 (671) 000-0100" }),
  ).toHaveAttribute("href", "tel:+16710000100");
  await expect(page.getByTestId("footer-support-phone")).toHaveAttribute(
    "href",
    "tel:+16710000100",
  );
  await expect(page.getByTestId("footer-support-email")).toHaveCount(0);
});

test("the footer names the member support contact the legal pages send", async ({ page }) => {
  await stub(page);
  await page.goto("/privacy");
  await expect(page.getByTestId("legal-body")).toContainText("Your mobile number.");
  const support = page.getByTestId("footer-member-support");
  await expect(support).toHaveText("Member support: help@current-e2e.test · (671) 000-0100");
  await expect(page.getByTestId("footer-support-email")).toHaveAttribute(
    "href",
    "mailto:help@current-e2e.test",
  );
  await expect(page.getByTestId("footer-support-phone")).toHaveAttribute("href", "tel:6710000100");
});

test("says the page didn't load when the API is down, and tries again", async ({ page }) => {
  await stub(page, 503);
  await page.goto("/terms");
  await expect(page.getByTestId("legal-error")).toContainText("This page didn’t load.");
  await page.unroute("**/api/v1/public/current_legal_pages");
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(LEGAL) }),
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("legal-updated")).toHaveText("Last updated December 11, 2026.");
});
