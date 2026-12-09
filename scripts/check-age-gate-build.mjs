import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyBuildAgeGate } from "../packages/age-gate/dist/csp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const ageGateRequire = createRequire(path.join(repoRoot, "packages/age-gate/package.json"));
const { JSDOM } = ageGateRequire("jsdom");

const isProduction =
  String(process.env.PLATFORM_MODE || process.env.VITE_PLATFORM_MODE || "")
    .trim()
    .toLowerCase() === "production";

// Current Guam only. The Ambros site has no age gate since spec v8 §4.0 (p1.17); its CSP
// and no-gate build checks live in scripts/check-ambros-csp.mjs (`pnpm check:ambros-csp`).
const TARGETS = [
  {
    appName: "apps/current",
    distDir: path.join(repoRoot, "apps/current/dist"),
    requireGatedHtml: true,
  },
];

const failures = [];
const summary = [];

for (const target of TARGETS) {
  const result = verifyBuildAgeGate({
    distDir: target.distDir,
    appName: target.appName,
    isProduction,
    requireGatedHtml: target.requireGatedHtml,
  });

  if (!result.ok) {
    failures.push(...result.errors);
  } else {
    summary.push(
      `${target.appName} (${result.htmlFilesScanned} HTML, ${result.inlineScriptsChecked} hashed inline scripts)`,
    );
  }
}

// Self-check Test #14: tampering/removing a hash from _headers MUST fail verification
const currentDist = path.join(repoRoot, "apps/current/dist");
if (fs.existsSync(currentDist)) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-csp-check-"));
  try {
    fs.cpSync(currentDist, tmpDir, { recursive: true });
    const tmpHeaders = path.join(tmpDir, "_headers");
    const content = fs.readFileSync(tmpHeaders, "utf8");
    const tampered = content.replace(/'sha256-[^']+'/, "");
    fs.writeFileSync(tmpHeaders, tampered, "utf8");

    const tamperResult = verifyBuildAgeGate({
      distDir: tmpDir,
      appName: "self-check:tampered-csp",
      isProduction: false,
      requireGatedHtml: true,
    });
    if (tamperResult.ok || tamperResult.missingHashes.length === 0) {
      failures.push("Self-check failed: removing a CSP hash did not fail verification.");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Self-check Test #13: production bundle containing "Reset age gate" MUST fail verification
const prodTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-prod-strip-"));
try {
  fs.writeFileSync(path.join(prodTmpDir, "index.html"), "<html><body><h1>Test</h1></body></html>");
  fs.writeFileSync(
    path.join(prodTmpDir, "_headers"),
    "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'\n",
  );
  fs.writeFileSync(path.join(prodTmpDir, "bundle.js"), 'console.log("Reset age gate");');

  const prodResult = verifyBuildAgeGate({
    distDir: prodTmpDir,
    appName: "self-check:prod-strip",
    isProduction: true,
    requireGatedHtml: false,
  });
  if (prodResult.ok) {
    failures.push('Self-check failed: production bundle with "Reset age gate" did not fail.');
  }
} finally {
  fs.rmSync(prodTmpDir, { recursive: true, force: true });
}

// Built-HTML jsdom smoke test (B1/S1): load actual Vite-built apps/current/dist/index.html
// with ZERO React bundle loaded and prove pre-hydration inline submit works end-to-end.
const currentBuiltHtmlPath = path.join(currentDist, "index.html");
if (fs.existsSync(currentBuiltHtmlPath)) {
  const builtHtml = fs.readFileSync(currentBuiltHtmlPath, "utf8");
  const dom = new JSDOM(builtHtml, {
    url: "https://current.shimizu-technology.com/",
    runScripts: "dangerously",
    beforeParse(win) {
      win.matchMedia = (query) => ({
        matches: query.includes("reduce"),
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {
          return false;
        },
      });
    },
  });

  const { document, window } = dom.window;
  const gate = document.getElementById("age-gate");
  const app = document.getElementById("app");
  const form = document.getElementById("ag-form");
  const month = document.getElementById("ag-month");
  const day = document.getElementById("ag-day");
  const year = document.getElementById("ag-year");

  if (!gate || gate.dataset.agAttached !== "true") {
    failures.push(
      "Built-HTML smoke test failed: #age-gate did not attach pre-hydration in apps/current/dist/index.html.",
    );
  } else if (!app || !app.hasAttribute("inert")) {
    failures.push(
      "Built-HTML smoke test failed: #app is not initially inert in apps/current/dist/index.html.",
    );
  } else if (document.activeElement?.id !== "ag-month") {
    failures.push(
      `Built-HTML smoke test failed: expected cold-load focus on #ag-month, got ${document.activeElement?.id ?? "none"}.`,
    );
  } else if (!form || !month || !day || !year) {
    failures.push("Built-HTML smoke test failed: missing #ag-form or DOB inputs.");
  } else {
    month.value = "01";
    day.value = "15";
    year.value = "1980";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));

    if (!document.cookie.includes("cg_age=v1.ok")) {
      failures.push(
        "Built-HTML smoke test failed: cg_age=v1.ok cookie was not set on valid submit.",
      );
    }
    if (document.documentElement.dataset.age !== "ok") {
      failures.push(
        'Built-HTML smoke test failed: html[data-age="ok"] was not set on valid submit.',
      );
    }
    if (app.hasAttribute("inert")) {
      failures.push("Built-HTML smoke test failed: #app still has inert after valid submit.");
    }
  }

  dom.window.close();
}

// Self-check B1/S1: moving body inline bootstrap script into <head> MUST fail verification
if (fs.existsSync(currentBuiltHtmlPath)) {
  const b1TmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-b1-check-"));
  try {
    fs.cpSync(currentDist, b1TmpDir, { recursive: true });
    const tmpHtmlPath = path.join(b1TmpDir, "index.html");
    const original = fs.readFileSync(tmpHtmlPath, "utf8");
    const bodyScriptMatch = original.match(/<script>[^<]*agAttached[\s\S]*?<\/script>/i);
    if (!bodyScriptMatch) {
      failures.push(
        "Self-check B1 failed: could not locate body bootstrap <script> in built HTML.",
      );
    } else {
      const broken = original
        .replace(bodyScriptMatch[0], "")
        .replace(/<\/head>/i, `${bodyScriptMatch[0]}\n</head>`);
      fs.writeFileSync(tmpHtmlPath, broken, "utf8");

      const b1Result = verifyBuildAgeGate({
        distDir: b1TmpDir,
        appName: "self-check:body-script-in-head",
        isProduction: false,
        requireGatedHtml: true,
      });
      if (b1Result.ok) {
        failures.push(
          "Self-check B1 failed: placing body bootstrap <script> in <head> did not fail verification.",
        );
      }
    }
  } finally {
    fs.rmSync(b1TmpDir, { recursive: true, force: true });
  }
}

if (failures.length > 0) {
  console.error("Age-gate build & CSP verification failed:");
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  `Age-gate build & CSP verification passed [${isProduction ? "production" : "preview"}]: ${summary.join(", ")}.`,
);
