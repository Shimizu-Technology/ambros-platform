import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import puppeteer, { type Browser } from "puppeteer-core";
import {
  FLOOR_OFFSET,
  MIN_SCORE,
  WARN_MARGIN,
  gapVerdict,
  parseSamples,
  selfCheck,
  type Gaps,
} from "./gaps.ts";
import { SYNTHETIC_DROP_SLUG, siteSettings, startMockApi, type MockApi } from "./mock-api.ts";

// p3.02 Lighthouse gate: both public apps, preview builds, hermetic (synthetic API and media on
// 127.0.0.1), mobile and desktop. Every category must score at least 95, except the mobile
// performance runs listed in known-gaps.json, which only ratchet up (rules in gaps.ts).
//
// Every run is sampled SAMPLES times and the median sample (by performance) decides, pass or
// fail alike, so one lucky or unlucky sample can't decide a gate. Each sample keeps its own
// report (*-sampleN); the median sample's is also copied to the run's plain report name. Scores are Lighthouse's rounded
// 0-100 numbers, as its report shows them (94.5 counts as 95).
//
// Current's home and promo page also run with a Drop photo, on mobile only, after the gate has its
// verdict. Those runs are report-only: no score of theirs fails the job (see reportDropPhotos).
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
// sets the samples per run (a positive odd number, default 5); LH_OUT sets the results folder (default lighthouse-results/).

const ROOT = process.cwd();
const MOCK_PORT = Number(process.env.LH_MOCK_PORT || 6402);
const PORTS = {
  ambros: Number(process.env.LH_AMBROS_PORT || 6410),
  current: Number(process.env.LH_CURRENT_PORT || 6411),
};
const SAMPLES = parseSamples(process.env.LH_SAMPLES);
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"] as const;
const OUT_DIR = path.resolve(ROOT, process.env.LH_OUT || "lighthouse-results");
// The app's "signed in on this device" flag; the session itself is the API's httpOnly cookie.
const MEMBER_KEY = "cg_rewards_member_v1";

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
  /** The running promotion has its photo: report-only, never gated. */
  dropPhoto?: boolean;
}

const selected = (t: Target) =>
  (!process.env.LH_ONLY || t.app === process.env.LH_ONLY) &&
  (!process.env.LH_ROUTE || t.route === process.env.LH_ROUTE);

const TARGETS: Target[] = [
  ...[
    "/",
    "/brands",
    "/brands/synthetic-beer-1",
    "/about",
    "/careers",
    "/events/synthetic-community-cleanup",
  ].map((route) => ({
    app: "ambros" as const,
    route,
    state: "cold" as const,
  })),
  ...["/", "/rewards", `/promos/${SYNTHETIC_DROP_SLUG}`].flatMap((route) =>
    (["cold", "member"] as const).map((state) => ({ app: "current" as const, route, state })),
  ),
].filter(selected);

const DROP_PHOTO_SAMPLES = 3;
const DROP_PHOTO_TARGETS = TARGETS.filter((t) => t.app === "current" && t.route !== "/rewards").map(
  (t) => ({ ...t, dropPhoto: true }),
);

if (TARGETS.length === 0) {
  throw new Error(
    `LH_ONLY=${process.env.LH_ONLY ?? ""} LH_ROUTE=${process.env.LH_ROUTE ?? ""} select no Lighthouse run.`,
  );
}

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
  /** Each sample's performance score; the median sample is the one reported. */
  samples?: number[];
  /** Report file name (without extension) of this sample. */
  report: string;
}

async function audit(
  browser: Browser,
  target: Target,
  formFactor: FormFactor,
  mockHits: string[],
  sample: number,
) {
  const page = await browser.newPage();
  // Records every layout shift with the elements that moved, so a sample with a large CLS says
  // which element jumped (Lighthouse's own report often names only #app).
  await page.evaluateOnNewDocument(recordLayoutShifts);
  if (target.state === "member") {
    await page.evaluateOnNewDocument((key) => window.localStorage.setItem(key, "1"), MEMBER_KEY);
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
      // The full-page screenshot resizes the viewport to the page height after load; nothing
      // here needs it, and a sample sometimes recorded that resize as a whole-page shift.
      disableFullPageScreenshot: true,
    },
    formFactor === "desktop" ? desktopConfig : undefined,
    page,
  );
  const shifts = (await page
    .evaluate(() => (window as unknown as { __lhShifts?: unknown[] }).__lhShifts ?? [])
    .catch(() => [])) as unknown[];
  const photoDrawn = await page
    .evaluate(() =>
      [...document.images].some((i) => i.currentSrc.includes("/drop-photo/") && i.naturalWidth > 0),
    )
    .catch(() => false);
  await page.close();
  if (!runner) throw new Error(`no Lighthouse result for ${url}`);
  if (target.state === "member" && !mockHits.includes("/api/v1/rewards/me")) {
    throw new Error(`${url} (member) never restored the signed-in session`);
  }
  if (photoDrawn !== Boolean(target.dropPhoto)) {
    throw new Error(
      `${url} (${target.state}) ${photoDrawn ? "showed a Drop photo in a gated run" : "never showed the Drop photo"}`,
    );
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
  // Every sample keeps its own report; main() copies the median sample's to the plain name.
  const name = `${reportName(target, formFactor)}-sample${sample + 1}`;
  const [html, json] = runner.report as string[];
  fs.writeFileSync(path.join(OUT_DIR, `${name}.html`), html!);
  fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), json!);
  const cls = lhr.audits["cumulative-layout-shift"]?.numericValue ?? 0;
  if (cls > 0.1) {
    fs.writeFileSync(path.join(OUT_DIR, `${name}-shifts.json`), JSON.stringify(shifts, null, 1));
    console.log(`  ${name}: CLS ${cls.toFixed(3)}, shift sources in ${name}-shifts.json`);
  }
  const benchmarkIndex = Math.round(lhr.environment.benchmarkIndex);
  return { ...target, formFactor, scores, failing, benchmarkIndex, report: name } satisfies Result;
}

const reportName = (target: Target, formFactor: FormFactor) =>
  `${target.app}${target.route.replace(/\//g, "_") || "_"}-${target.state}-${formFactor}${target.dropPhoto ? "-drop-photo" : ""}`;

/** Runs in the page before any app code (see audit). */
function recordLayoutShifts() {
  type Source = { node?: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly };
  const store: unknown[] = [];
  (window as unknown as { __lhShifts: unknown[] }).__lhShifts = store;
  const describe = (node?: Node | null) => {
    if (!(node instanceof Element)) return node ? node.nodeName : null;
    const cls =
      typeof node.className === "string" ? node.className.trim().split(/\s+/).slice(0, 3) : [];
    return `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${cls.map((c) => `.${c}`).join("")}`;
  };
  const rect = (r: DOMRectReadOnly) => [r.x, r.y, r.width, r.height].map(Math.round);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as unknown as {
      value: number;
      startTime: number;
      hadRecentInput: boolean;
      sources: Source[];
    }[]) {
      store.push({
        t: Math.round(entry.startTime),
        value: +entry.value.toFixed(4),
        input: entry.hadRecentInput,
        viewport: [window.innerWidth, window.innerHeight],
        scrollY: Math.round(window.scrollY),
        pageHeight: document.documentElement.scrollHeight,
        sources: entry.sources.map((s) => ({
          node: describe(s.node),
          from: rect(s.previousRect),
          to: rect(s.currentRect),
        })),
      });
    }
  }).observe({ type: "layout-shift", buffered: true });
  // Scroll moves that happen without a user, with where they came from.
  const scrollTo = window.scrollTo.bind(window);
  window.scrollTo = ((...args: unknown[]) => {
    store.push({
      t: Math.round(performance.now()),
      scrollTo: JSON.stringify(args),
      from: Math.round(window.scrollY),
      stack: (new Error().stack ?? "").split("\n").slice(2, 5).join(" | "),
    });
    return (scrollTo as (...a: unknown[]) => void)(...args);
  }) as typeof window.scrollTo;
  window.addEventListener(
    "scroll",
    () => store.push({ t: Math.round(performance.now()), scrolled: Math.round(window.scrollY) }),
    { passive: true },
  );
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

/**
 * A throwaway key and certificate for https://127.0.0.1 (the synthetic API), made with openssl,
 * and the SPKI hash Chromium is told to trust. Lives in the results folder, never in the repo.
 */
function makeLocalCert() {
  const dir = path.join(OUT_DIR, "tls");
  fs.mkdirSync(dir, { recursive: true });
  const keyFile = path.join(dir, "key.pem");
  const certFile = path.join(dir, "cert.pem");
  const made = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-keyout",
      keyFile,
      "-out",
      certFile,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  if (made.status !== 0) throw new Error("openssl could not make the local certificate");
  const cert = fs.readFileSync(certFile, "utf8");
  const spkiDer = new crypto.X509Certificate(cert).publicKey.export({
    type: "spki",
    format: "der",
  });
  const spki = crypto.createHash("sha256").update(spkiDer).digest("base64");
  return { key: fs.readFileSync(keyFile, "utf8"), cert, spki };
}

/**
 * A fresh Chromium for each sample, so cache, emulation and input state never carry from one
 * audit to the next. About 1 sample in 20 still lays out at the headless window's height and
 * resizes to the emulated screen mid-load, which Chrome scores as a whole-page layout shift
 * (CLS about 1.0; found in the trace, not reproducible in a real page load). SAMPLES and the
 * median sample absorb it: a run needs 3 such samples out of 5 to change its verdict.
 */
function launchBrowser(spki: string) {
  return puppeteer.launch({
    executablePath: chromium.executablePath(),
    // Lighthouse sets the screen itself; no puppeteer default viewport on top.
    defaultViewport: null,
    // Trust this run's certificate for the synthetic API only (pinned by its key), not every
    // certificate. Chromium honours the list because puppeteer gives it its own profile.
    args: ["--no-sandbox", `--ignore-certificate-errors-spki-list=${spki}`],
  });
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Samples one run and returns its median sample. */
async function measure(
  target: Target,
  formFactor: FormFactor,
  samples: number,
  mock: MockApi,
  spki: string,
): Promise<Result> {
  const runs: Result[] = [];
  for (let i = 0; i < samples; i += 1) {
    const browser = await launchBrowser(spki);
    try {
      runs.push(await audit(browser, target, formFactor, mock.hits, i));
    } finally {
      await browser.close();
    }
  }
  // The median sample by performance decides pass and fail, and its scores, failing
  // audits and report are what the summary shows (copied to the plain report name).
  const picked = [...runs].sort((a, b) => a.scores.performance - b.scores.performance)[
    Math.floor(runs.length / 2)
  ]!;
  const result: Result = { ...picked, samples: runs.map((r) => r.scores.performance) };
  for (const ext of ["html", "json"]) {
    fs.copyFileSync(
      path.join(OUT_DIR, `${picked.report}.${ext}`),
      path.join(OUT_DIR, `${reportName(target, formFactor)}.${ext}`),
    );
  }
  const s = result.scores;
  console.log(
    `${result.app.padEnd(7)} ${target.route.padEnd(40)} ${target.state.padEnd(6)} ${formFactor.padEnd(7)} perf ${s.performance} (${result.samples!.join("/")}) a11y ${s.accessibility} bp ${s["best-practices"]} seo ${s.seo}${target.dropPhoto ? "  with a Drop photo, not gated" : ""}`,
  );
  return result;
}

/**
 * The scores while a Drop has a photo: Current's home and promo page on mobile. Report-only,
 * so nothing here changes the job's result; a run that breaks or never shows the photo is an error
 * annotation and says so in the table.
 */
async function reportDropPhotos(mock: MockApi, spki: string) {
  if (!DROP_PHOTO_TARGETS.length) return;
  console.log("\nWith a Drop photo, not gated:");
  mock.dropPhoto = true;
  const rows: string[] = [];
  for (const target of DROP_PHOTO_TARGETS) {
    const start = `| \`${target.route}\` | ${target.state} |`;
    try {
      const r = await measure(target, "mobile", DROP_PHOTO_SAMPLES, mock, spki);
      rows.push(`${start} ${r.scores.performance} | ${r.samples!.join(", ")} |`);
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).split("\n")[0];
      console.log(`::error title=Drop photo run broke (not gated)::${message}`);
      rows.push(`${start} **NOT MEASURED** | ${message} |`);
    }
  }
  const table = [
    "## With a Drop photo, not gated",
    "",
    `Mobile performance, median of ${DROP_PHOTO_SAMPLES} samples. The target is ${MIN_SCORE}, but these scores never fail the job.`,
    "",
    "| Route | Visitor | Perf (median) | Samples |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
  console.log(`\n${table}`);
  fs.appendFileSync(path.join(OUT_DIR, "summary.md"), `\n${table}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${table}`);
  }
}

async function main() {
  const selfErrors = selfCheck();
  if (selfErrors.length) throw new Error(selfErrors.join("\n"));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tls = makeLocalCert();
  const mock = await startMockApi(MOCK_PORT, tls);
  const apps = [...new Set(TARGETS.map((t) => t.app))];
  try {
    if (!process.env.LH_SKIP_BUILD) for (const app of apps) build(app, mock.origin);
    for (const app of apps) await preview(app);
    const results: Result[] = [];
    for (const target of TARGETS) {
      for (const formFactor of ["mobile", "desktop"] as const) {
        results.push(await measure(target, formFactor, SAMPLES, mock, tls.spki));
      }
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
    const note = `\nMedian of ${SAMPLES} samples per run. Machine benchmark index (median): ${bench}. Mobile runs use Lighthouse's default 4x CPU slowdown. Gap floors sit ${FLOOR_OFFSET} under the lowest of 3 CI medians; a run under its floor fails, one more than ${WARN_MARGIN} over it (or at ${MIN_SCORE}) warns.\n`;
    fs.writeFileSync(path.join(OUT_DIR, "summary.md"), `${table}\n${note}`);
    fs.writeFileSync(path.join(OUT_DIR, "summary.json"), JSON.stringify(results, null, 2));
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Lighthouse\n\n${table}\n${note}`);
    }

    const fullRun = !process.env.LH_ONLY && !process.env.LH_ROUTE;
    const verdict = gapVerdict(
      KNOWN_GAPS,
      results.map((r) => ({ key: runKey(r), performance: r.scores.performance })),
      fullRun,
    );
    // Improvements never fail the job: a GitHub annotation and a summary line say what to update.
    for (const warning of verdict.warnings) {
      console.log(`::warning title=Lighthouse known gap::${warning}`);
    }
    if (verdict.warnings.length && process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `\n**Known gaps to tighten:**\n${verdict.warnings.map((w) => `- ${w}`).join("\n")}\n`,
      );
    }
    // Under-floor gaps are reported below with the run's failing audits.
    const problems: string[] = verdict.failures.filter((f) => !/ under its floor of /.test(f));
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
    await reportDropPhotos(mock, tls.spki);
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
