import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import puppeteer, { type Browser } from "puppeteer-core";
import { MIN_SCORE, NOISE, REMOVE_AT, gapProblems, selfCheck, type Gaps } from "./gaps.ts";
import { SYNTHETIC_DROP_SLUG, siteSettings, startMockApi } from "./mock-api.ts";

// p3.02 Lighthouse gate: both public apps, preview builds, hermetic (synthetic API and media on
// 127.0.0.1), mobile and desktop. Every category must score at least 95, except the mobile
// performance runs listed in known-gaps.json, which only ratchet up (rules in gaps.ts).
//
// Every run is sampled SAMPLES times and the median of each category decides, pass or fail
// alike, so one lucky or unlucky sample can't decide a gate. Scores are Lighthouse's rounded
// 0-100 numbers, as its report shows them (94.5 counts as 95).
//
// Neither app has an age gate any more (Ambros spec v8 §4.0, Current Guam spec v9 §4.0b), so there
// is no gate to show cold. Current Guam's 21+ check lives at Rewards Join, so each Current route
// runs twice: as a cold visitor, and as a signed-in, age-verified member (the app's session
// storage pre-seeded, as the e2e suite does). Ambros has no member state, so its routes run once.
//
// SEO: preview builds carry `noindex,nofollow` on purpose (scripts/check-indexability.mjs
// enforces it), so the `is-crawlable` audit is skipped; every other SEO audit counts.
//
// Env: LH_SKIP_BUILD=1 reuses existing dist/ folders; LH_ONLY=current|ambros runs one app and
// LH_ROUTE=/brands one route (a filtered run doesn't flag unmeasured gap entries); LH_SAMPLES
// sets the samples per run (default 3); LH_OUT sets the results folder (default lighthouse-results/).

const ROOT = process.cwd();
const MOCK_PORT = Number(process.env.LH_MOCK_PORT || 6402);
const PORTS = {
  ambros: Number(process.env.LH_AMBROS_PORT || 6410),
  current: Number(process.env.LH_CURRENT_PORT || 6411),
};
const SAMPLES = Number(process.env.LH_SAMPLES || 3);
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"] as const;
const OUT_DIR = path.resolve(ROOT, process.env.LH_OUT || "lighthouse-results");
const REFRESH_KEY = "cg_rewards_refresh_v1";

const KNOWN_GAPS: Gaps = JSON.parse(
  fs.readFileSync(path.join(ROOT, "e2e/lighthouse/known-gaps.json"), "utf8"),
).gaps;

type App = keyof typeof PORTS;
type State = "cold" | "member";
type FormFactor = "mobile" | "desktop";

interface Target {
  app: App;
  route: string;
  state: State;
}

const TARGETS: Target[] = [
  ...["/", "/brands", "/about", "/careers", "/events/synthetic-community-cleanup"].map((route) => ({
    app: "ambros" as const,
    route,
    state: "cold" as const,
  })),
  ...["/", "/rewards", `/promos/${SYNTHETIC_DROP_SLUG}`].flatMap((route) =>
    (["cold", "member"] as const).map((state) => ({ app: "current" as const, route, state })),
  ),
].filter(
  (t) =>
    (!process.env.LH_ONLY || t.app === process.env.LH_ONLY) &&
    (!process.env.LH_ROUTE || t.route === process.env.LH_ROUTE),
);

const children: ChildProcess[] = [];

function build(app: App, mockOrigin: string) {
  const env = {
    ...process.env,
    SITE_INDEXABLE: "false",
    PLATFORM_MODE: "preview",
    VITE_API_BASE_URL: mockOrigin,
    VITE_MEDIA_BASE_URL: `${mockOrigin}/media`,
  };
  if (app === "ambros") {
    const settingsFile = path.join(OUT_DIR, "prerender-site-settings.json");
    fs.writeFileSync(settingsFile, JSON.stringify({ site_settings: siteSettings(mockOrigin) }));
    Object.assign(env, { AMBROS_PRERENDER_SITE_SETTINGS_FILE: settingsFile });
  } else {
    Object.assign(env, { VITE_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" });
  }
  const pkg = app === "ambros" ? "@ambros/web..." : "@ambros/current...";
  const result = spawnSync("pnpm", ["--filter", pkg, "build"], { env, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`build of ${app} failed`);
}

async function preview(app: App) {
  const pkg = app === "ambros" ? "@ambros/web" : "@ambros/current";
  const port = PORTS[app];
  const child = spawn(
    "pnpm",
    ["--filter", pkg, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { stdio: ["ignore", "ignore", "inherit"], detached: true },
  );
  children.push(child);
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${app} preview did not start on ${url}`);
}

function stopChildren() {
  for (const child of children) {
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}

type Scores = Record<(typeof CATEGORIES)[number], number>;

interface Result extends Target {
  formFactor: FormFactor;
  scores: Scores;
  failing: string[];
  /** Lighthouse's CPU speed score for this machine; simulated phone timings scale with it. */
  benchmarkIndex: number;
  /** Each sample's performance score (the median of these is `scores.performance`). */
  samples?: number[];
}

async function audit(browser: Browser, target: Target, formFactor: FormFactor, mockHits: string[]) {
  const page = await browser.newPage();
  if (target.state === "member") {
    await page.evaluateOnNewDocument(
      (key) => window.sessionStorage.setItem(key, "cgr_synthetic"),
      REFRESH_KEY,
    );
  }
  const url = `http://127.0.0.1:${PORTS[target.app]}${target.route}`;
  mockHits.length = 0;
  const runner = await lighthouse(
    url,
    {
      output: ["html", "json"],
      logLevel: "error",
      onlyCategories: [...CATEGORIES],
      skipAudits: ["is-crawlable"],
    },
    formFactor === "desktop" ? desktopConfig : undefined,
    page,
  );
  await page.close();
  if (!runner) throw new Error(`no Lighthouse result for ${url}`);
  if (target.state === "member" && !mockHits.includes("/api/v1/rewards/me")) {
    throw new Error(`${url} (member) never restored the signed-in session`);
  }
  const { lhr } = runner;
  // A page that throws is a broken fixture or a broken page, never a score to report.
  const thrown =
    (
      lhr.audits["errors-in-console"]?.details as
        { items?: { source?: string; description?: string }[] } | undefined
    )?.items?.filter((i) => i.source === "exception") ?? [];
  if (thrown.length) {
    throw new Error(
      `${url} (${target.state}) threw: ${thrown.map((i) => i.description?.split("\n")[0]).join("; ")}`,
    );
  }
  const scores = Object.fromEntries(
    CATEGORIES.map((c) => [c, Math.round((lhr.categories[c]?.score ?? 0) * 100)]),
  ) as Scores;
  // The audits that cost points, so a failing run says what to fix.
  const failing = Object.values(lhr.audits)
    .filter(
      (a) =>
        a.score !== null &&
        a.score < 0.9 &&
        a.scoreDisplayMode !== "informative" &&
        a.scoreDisplayMode !== "notApplicable" &&
        a.scoreDisplayMode !== "manual",
    )
    .map((a) => `${a.id}${a.displayValue ? ` (${a.displayValue})` : ""}`);
  const name = `${target.app}${target.route.replace(/\//g, "_") || "_"}-${target.state}-${formFactor}`;
  const [html, json] = runner.report as string[];
  fs.writeFileSync(path.join(OUT_DIR, `${name}.html`), html!);
  fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), json!);
  const benchmarkIndex = Math.round(lhr.environment.benchmarkIndex);
  return { ...target, formFactor, scores, failing, benchmarkIndex } satisfies Result;
}

const runKey = (r: Target & { formFactor: FormFactor }) =>
  `${r.app} ${r.route} ${r.state} ${r.formFactor}`;

/** The lowest score each category may have on this run. */
function required(r: Target & { formFactor: FormFactor }): Scores {
  const gap = KNOWN_GAPS[runKey(r)];
  return {
    performance: gap ? gap.performance : MIN_SCORE,
    accessibility: MIN_SCORE,
    "best-practices": MIN_SCORE,
    seo: MIN_SCORE,
  };
}

const misses = (r: Result) => CATEGORIES.filter((c) => r.scores[c] < required(r)[c]);

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function main() {
  const selfErrors = selfCheck();
  if (selfErrors.length) throw new Error(selfErrors.join("\n"));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const mock = await startMockApi(MOCK_PORT);
  const apps = [...new Set(TARGETS.map((t) => t.app))];
  try {
    if (!process.env.LH_SKIP_BUILD) for (const app of apps) build(app, mock.origin);
    for (const app of apps) await preview(app);
    const browser = await puppeteer.launch({
      executablePath: chromium.executablePath(),
      args: ["--no-sandbox"],
    });
    const results: Result[] = [];
    try {
      for (const target of TARGETS) {
        for (const formFactor of ["mobile", "desktop"] as const) {
          const runs: Result[] = [];
          for (let i = 0; i < SAMPLES; i += 1) {
            runs.push(await audit(browser, target, formFactor, mock.hits));
          }
          const scores = Object.fromEntries(
            CATEGORIES.map((c) => [c, median(runs.map((r) => r.scores[c]))]),
          ) as Scores;
          const result: Result = {
            ...runs[0]!,
            scores,
            samples: runs.map((r) => r.scores.performance),
          };
          results.push(result);
          const s = result.scores;
          console.log(
            `${result.app.padEnd(7)} ${target.route.padEnd(40)} ${target.state.padEnd(6)} ${formFactor.padEnd(7)} perf ${s.performance} (${result.samples!.join("/")}) a11y ${s.accessibility} bp ${s["best-practices"]} seo ${s.seo}`,
          );
        }
      }
    } finally {
      await browser.close();
    }

    const rows = results.map(
      (r) =>
        `| ${r.app} | \`${r.route}\` | ${r.state} | ${r.formFactor} | ${CATEGORIES.map((c) => (c === "performance" && KNOWN_GAPS[runKey(r)] ? `${r.scores[c]} (floor ${KNOWN_GAPS[runKey(r)]!.performance})` : r.scores[c])).join(" | ")} |`,
    );
    const table = [
      "| App | Route | Visitor | Device | Perf | A11y | Best practices | SEO |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ...rows,
    ].join("\n");
    const bench = median(results.map((r) => r.benchmarkIndex));
    const note = `\nMedian of ${SAMPLES} samples per run. Machine benchmark index (median): ${bench}. Mobile runs use Lighthouse's default 4x CPU slowdown. Gap floors sit within ${NOISE} of the median; an entry goes at ${REMOVE_AT}.\n`;
    fs.writeFileSync(path.join(OUT_DIR, "summary.md"), `${table}\n${note}`);
    fs.writeFileSync(path.join(OUT_DIR, "summary.json"), JSON.stringify(results, null, 2));
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Lighthouse\n\n${table}\n${note}`);
    }

    const problems: string[] = [];
    const fullRun = !process.env.LH_ONLY && !process.env.LH_ROUTE;
    problems.push(
      ...gapProblems(
        KNOWN_GAPS,
        results.map((r) => ({ key: runKey(r), performance: r.scores.performance })),
        fullRun,
      ),
    );
    if (mock.unknown.length) {
      problems.push(
        `The synthetic API had no answer for (add them to e2e/lighthouse/mock-api.ts):\n  ${[...new Set(mock.unknown)].join("\n  ")}`,
      );
    }
    for (const r of results.filter((r) => misses(r).length)) {
      problems.push(
        `${runKey(r)}: ${JSON.stringify(r.scores)} (needs ${JSON.stringify(required(r))})\n  ${r.failing.join("\n  ")}`,
      );
    }
    if (problems.length) {
      console.error(`\nLighthouse gate failed:\n- ${problems.join("\n- ")}`);
      process.exitCode = 1;
    }
  } finally {
    stopChildren();
    await mock.close();
  }
}

process.on("SIGINT", () => {
  stopChildren();
  process.exit(130);
});

main().catch((error: unknown) => {
  console.error(error);
  stopChildren();
  process.exit(1);
});
