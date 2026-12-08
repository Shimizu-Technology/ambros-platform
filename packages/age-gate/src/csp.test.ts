import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCspHeaderValue,
  computeHtmlScriptHashes,
  computeScriptSha256,
  extractInlineScripts,
  upsertHeadersCsp,
  verifyBuildAgeGate,
} from "./csp.js";
import {
  CURRENT_AGE_GATE_CONFIG,
  getBodyInlineScript,
  getHeadInlineScript,
  renderAgeGateMarkup,
  renderPreviewResetLink,
} from "./index.js";

describe("Build-time CSP script hashes & production strip guards (Tests #13 & #14)", () => {
  it("computes exact sha256 hashes for executable inline scripts and ignores external/JSON-LD scripts", () => {
    const html = `<!doctype html>
<html>
  <head>
    <script>console.log("head");</script>
    <script type="application/ld+json">{"@type":"Organization"}</script>
  </head>
  <body>
    <script type="module" src="/assets/index.js"></script>
    <script>console.log("body");</script>
  </body>
</html>`;

    const scripts = extractInlineScripts(html);
    expect(scripts).toEqual(['console.log("head");', 'console.log("body");']);

    const hashes = computeHtmlScriptHashes(html);
    expect(hashes).toContain(computeScriptSha256('console.log("head");'));
    expect(hashes).toContain(computeScriptSha256('console.log("body");'));
    expect(hashes).toHaveLength(2);
  });

  it("Test #14: passes when dist/_headers matches all inline scripts and FAILS when any hash is tampered/missing", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-csp-unit-"));
    try {
      const headScript = getHeadInlineScript({
        cookieName: CURRENT_AGE_GATE_CONFIG.cookieName,
        copyVersion: CURRENT_AGE_GATE_CONFIG.copyVersion,
      });
      const bodyScript = getBodyInlineScript({ ...CURRENT_AGE_GATE_CONFIG, isPreview: false });
      const html = `<!doctype html>
<html>
  <head><script>${headScript}</script></head>
  <body>
    ${renderAgeGateMarkup(CURRENT_AGE_GATE_CONFIG)}
    <div id="app" inert><h1>Current GUAM</h1></div>
    <script>${bodyScript}</script>
  </body>
</html>`;

      const hashes = computeHtmlScriptHashes(html);
      const csp = buildCspHeaderValue(hashes);
      const headers = upsertHeadersCsp("/*\n  X-Content-Type-Options: nosniff\n", csp);

      fs.writeFileSync(path.join(tmpDir, "index.html"), html, "utf8");
      fs.writeFileSync(path.join(tmpDir, "_headers"), headers, "utf8");

      const passing = verifyBuildAgeGate({
        distDir: tmpDir,
        appName: "test-app",
        isProduction: true,
        requireGatedHtml: true,
      });
      expect(passing.ok).toBe(true);
      expect(passing.inlineScriptsChecked).toBe(2);

      // Tamper: remove one hash from _headers
      const tamperedHeaders = headers.replace(hashes[0]!, "");
      fs.writeFileSync(path.join(tmpDir, "_headers"), tamperedHeaders, "utf8");

      const failing = verifyBuildAgeGate({
        distDir: tmpDir,
        appName: "test-app",
        isProduction: true,
        requireGatedHtml: true,
      });
      expect(failing.ok).toBe(false);
      expect(failing.missingHashes).toContain(hashes[0]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("B1/S1: fails verification if body inline bootstrap <script> lands in <head> or before #age-gate/#app", () => {
    const headScript = getHeadInlineScript({
      cookieName: CURRENT_AGE_GATE_CONFIG.cookieName,
      copyVersion: CURRENT_AGE_GATE_CONFIG.copyVersion,
    });
    const bodyScript = getBodyInlineScript({ ...CURRENT_AGE_GATE_CONFIG, isPreview: false });
    const gateMarkup = renderAgeGateMarkup(CURRENT_AGE_GATE_CONFIG);

    const cases = [
      {
        name: "bootstrap in <head>",
        html: `<!doctype html><html><head><script>${headScript}</script><script>${bodyScript}</script></head><body>${gateMarkup}<div id="app" inert><h1>Current GUAM</h1></div></body></html>`,
      },
      {
        name: "bootstrap before #age-gate",
        html: `<!doctype html><html><head><script>${headScript}</script></head><body><script>${bodyScript}</script>${gateMarkup}<div id="app" inert><h1>Current GUAM</h1></div></body></html>`,
      },
      {
        name: "bootstrap before #app",
        html: `<!doctype html><html><head><script>${headScript}</script></head><body>${gateMarkup}<script>${bodyScript}</script><div id="app" inert><h1>Current GUAM</h1></div></body></html>`,
      },
    ];

    for (const testCase of cases) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-placement-"));
      try {
        const hashes = computeHtmlScriptHashes(testCase.html);
        const csp = buildCspHeaderValue(hashes);
        const headers = upsertHeadersCsp("/*\n  X-Content-Type-Options: nosniff\n", csp);
        fs.writeFileSync(path.join(tmpDir, "index.html"), testCase.html, "utf8");
        fs.writeFileSync(path.join(tmpDir, "_headers"), headers, "utf8");

        const result = verifyBuildAgeGate({
          distDir: tmpDir,
          appName: testCase.name,
          isProduction: true,
          requireGatedHtml: true,
        });
        expect(result.ok).toBe(false);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });

  it("Test #13: emits Reset age gate ONLY in preview mode and fails production check if leaked", () => {
    expect(renderPreviewResetLink(false)).toBe("");
    expect(renderPreviewResetLink(true)).toContain("Reset age gate");

    const prodBody = getBodyInlineScript({ ...CURRENT_AGE_GATE_CONFIG, isPreview: false });
    expect(prodBody).not.toContain("data-ag-reset");
    expect(prodBody).not.toContain("Reset age gate");

    const previewBody = getBodyInlineScript({ ...CURRENT_AGE_GATE_CONFIG, isPreview: true });
    expect(previewBody).toContain("data-ag-reset");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-prod-unit-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "index.html"), "<html><body><h1>App</h1></body></html>");
      fs.writeFileSync(
        path.join(tmpDir, "_headers"),
        "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'\n",
      );
      fs.writeFileSync(path.join(tmpDir, "app.js"), 'const label = "Reset age gate";');

      const result = verifyBuildAgeGate({
        distDir: tmpDir,
        appName: "prod-leak",
        isProduction: true,
        requireGatedHtml: false,
      });
      expect(result.ok).toBe(false);
      expect(result.errors.some((e) => e.includes("Reset age gate"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
