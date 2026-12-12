import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { startMockApi } from "./mock-api.ts";

// p3.02: real Chrome page loads (Playwright, no Lighthouse or puppeteer) of Current's Drop and
// promo pages (and Rewards for a returning member), cold and signed in, at phone and desktop
// sizes. Fails when any load's layout shifts add up to more than 0.1 (Google's "good" CLS line).
//
// Why it exists: about 1 Lighthouse sample in 20 records a whole-page shift (CLS about 1.0) on
// these routes, with every shift flagged as following input at 83 ms, input that only the
// automation sends. 90 real loads never shifted more than 0.049. The Lighthouse gate takes the
// median of 5 samples so that artifact can't decide it; this check makes sure a real shift can't
// hide behind that median. Shifts are summed whether or not Chrome flags them as after-input,
// and no touch emulation is used, so nothing a visitor would see is filtered out.
//
// Runs after `pnpm test:lighthouse`, reusing its builds (pointed at the synthetic API) and its
// throwaway certificate. Usage: node --experimental-strip-types e2e/lighthouse/real-chrome-cls.ts [loads]

/** Loads per case: a positive whole number (0, -1 or "abc" would check nothing and pass). */
function parseLoads(value: string | undefined): number {
  if (value === undefined) return 10;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`loads must be a positive whole number (got "${value}")`);
  }
  return n;
}
const LOADS = parseLoads(process.argv[2]);
const LIMIT = 0.1;
const MOCK_PORT = Number(process.env.LH_MOCK_PORT || 6402);
const PORT = Number(process.env.LH_CURRENT_PORT || 6411);
// The app's "signed in on this device" flag; the session itself is the API's httpOnly cookie.
const MEMBER_KEY = "cg_rewards_member_v1";
// Same resolution as run.ts, so an absolute or relative LH_OUT finds the same certificate.
const dir = path.join(
  path.resolve(process.cwd(), process.env.LH_OUT || "lighthouse-results"),
  "tls",
);
const tls = {
  key: fs.readFileSync(path.join(dir, "key.pem"), "utf8"),
  cert: fs.readFileSync(path.join(dir, "cert.pem"), "utf8"),
};

const PHONE = { width: 412, height: 823 };
const DESKTOP = { width: 1350, height: 940 };
/**
 * `slowPromotions` holds the promotions feed back 400 ms, so the Drop paints its hero
 * placeholder first and then swaps in the hero: the path of the whole-page shift fixed in p3.02.
 * The builds have no demo content (VITE_DEMO_CONTENT unset, like the preview site), so the hero is
 * the mock API's running promotion. `emptyPromotions` answers the slow feed with no promotions,
 * so the placeholder swaps to the "Next drop soon" empty state instead.
 */
type Case = {
  name: string;
  route: string;
  member: boolean;
  viewport: { width: number; height: number };
  slowPromotions?: boolean;
  emptyPromotions?: boolean;
};
const CASES: Case[] = [
  { name: "Drop, member, phone", route: "/", member: true, viewport: PHONE },
  // A returning member's Rewards header holds the points row while the session comes back, so the
  // visitor pitch never paints and swaps out (PR #119).
  { name: "Rewards, member, phone", route: "/rewards", member: true, viewport: PHONE },
  {
    name: "Drop, slow promotions feed, phone",
    route: "/",
    member: false,
    viewport: PHONE,
    slowPromotions: true,
  },
  {
    name: "Drop, slow promotions feed, desktop",
    route: "/",
    member: true,
    viewport: DESKTOP,
    slowPromotions: true,
  },
  {
    name: "Drop, slow and empty promotions feed, phone",
    route: "/",
    member: false,
    viewport: PHONE,
    slowPromotions: true,
    emptyPromotions: true,
  },
  { name: "Drop, member, desktop", route: "/", member: true, viewport: DESKTOP },
  { name: "Drop, cold, phone", route: "/", member: false, viewport: PHONE },
  {
    name: "promo, member, phone",
    route: "/promos/synthetic-promo-1",
    member: true,
    viewport: PHONE,
  },
  {
    name: "promo, cold, desktop",
    route: "/promos/synthetic-promo-1",
    member: false,
    viewport: DESKTOP,
  },
];

async function main() {
  const mock = await startMockApi(MOCK_PORT, tls);
  const child = spawn(
    "pnpm",
    [
      "--filter",
      "@ambros/current",
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--strictPort",
    ],
    { stdio: "ignore", detached: true },
  );
  let failed = false;
  try {
    for (let i = 0; i < 100; i += 1) {
      try {
        if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break;
      } catch {
        // starting
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    const browser = await chromium.launch({ args: ["--ignore-certificate-errors"] });
    for (const c of CASES) {
      const totals: number[] = [];
      for (let i = 0; i < LOADS; i += 1) {
        const context = await browser.newContext({ viewport: c.viewport });
        const page = await context.newPage();
        if (c.slowPromotions) {
          await page.route("**/api/v1/public/promotions", async (route) => {
            await new Promise((r) => setTimeout(r, 400));
            if (c.emptyPromotions) {
              await route.fulfill({
                json: { promotions: [] },
                headers: { "Access-Control-Allow-Origin": "*" },
              });
            } else await route.continue();
          });
        }
        await page.addInitScript(
          ({ member, key }) => {
            if (member) window.localStorage.setItem(key, "1");
            // Did the Drop ever show its hero placeholder? (The slow-feed cases must.)
            const seen = window as unknown as { __sawPlaceholder: boolean };
            seen.__sawPlaceholder = false;
            new MutationObserver(() => {
              if (document.querySelector('[data-testid="drop-hero-loading"]')) {
                seen.__sawPlaceholder = true;
              }
            }).observe(document, { childList: true, subtree: true });
            const w = window as unknown as { __cls: number; __shifts: unknown[] };
            w.__cls = 0;
            w.__shifts = [];
            const describe = (n?: Node | null) =>
              n instanceof Element
                ? `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ""}${typeof n.className === "string" && n.className ? `.${n.className.trim().split(/\s+/).slice(0, 3).join(".")}` : ""}`
                : (n?.nodeName ?? null);
            const box = (r: DOMRectReadOnly) => [r.x, r.y, r.width, r.height].map(Math.round);
            new PerformanceObserver((list) => {
              for (const e of list.getEntries() as unknown as {
                value: number;
                startTime: number;
                sources: {
                  node?: Node | null;
                  previousRect: DOMRectReadOnly;
                  currentRect: DOMRectReadOnly;
                }[];
              }[]) {
                w.__cls += e.value;
                w.__shifts.push({
                  t: Math.round(e.startTime),
                  value: +e.value.toFixed(4),
                  scrollY: Math.round(window.scrollY),
                  height: document.documentElement.scrollHeight,
                  sources: e.sources.map((s) => ({
                    node: describe(s.node),
                    from: box(s.previousRect),
                    to: box(s.currentRect),
                  })),
                });
              }
            }).observe({ type: "layout-shift", buffered: true });
          },
          { member: c.member, key: MEMBER_KEY },
        );
        await page.goto(`http://127.0.0.1:${PORT}${c.route}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(1500);
        const { cls, shifts } = await page.evaluate(() => {
          const w = window as unknown as { __cls: number; __shifts: unknown[] };
          return { cls: w.__cls, shifts: w.__shifts };
        });
        totals.push(cls);
        if (c.slowPromotions) {
          const placeholder = await page.evaluate(
            () => (window as unknown as { __sawPlaceholder: boolean }).__sawPlaceholder,
          );
          const hero = await page.getByTestId("drop-hero").count();
          if (!placeholder || !hero) {
            console.log(
              `  ${c.name}, load ${i + 1}: placeholder seen ${placeholder}, hero shown ${hero > 0}: the case didn't exercise the placeholder-to-hero swap`,
            );
            failed = true;
          }
        }
        // A failing load prints which elements moved, so the fix starts from evidence.
        if (cls > LIMIT) console.log(`  ${c.name}, load ${i + 1}: ${JSON.stringify(shifts)}`);
        await context.close();
      }
      const over = totals.filter((t) => t > LIMIT).length;
      console.log(
        `${c.name}: ${LOADS} loads, worst CLS ${Math.max(...totals).toFixed(3)}, over ${LIMIT}: ${over}`,
      );
      if (over) failed = true;
    }
    await browser.close();
  } finally {
    if (child.pid) process.kill(-child.pid, "SIGTERM");
    await mock.close();
  }
  if (failed) {
    console.error(`A real page load shifted more than CLS ${LIMIT}: find the element and fix it.`);
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
