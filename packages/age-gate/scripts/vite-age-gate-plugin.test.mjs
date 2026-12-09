// Unit tests for scripts/vite-age-gate-plugin.mjs on synthetic HTML. No app uses the plugin since
// p2.01 (spec v9 §4.0b), but the package stays in the repo for a possible supplier-page gate, so
// its injection order, #app[inert] and CSP hashing stay covered.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CURRENT_AGE_GATE_CONFIG } from "../dist/index.js";
import { createAgeGatePlugin } from "../../../scripts/vite-age-gate-plugin.mjs";

const BASE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>Synthetic</title>
  </head>
  <body>
    <div id="app"><main><h1>Synthetic</h1></main></div>
    <script type="module" src="/assets/index.js"></script>
  </body>
</html>`;

const sha = (body) =>
  `'sha256-${crypto.createHash("sha256").update(body, "utf8").digest("base64")}'`;
const inlineScripts = (html) =>
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter(Boolean);

const tmpDirs = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function plugin(options = {}) {
  return createAgeGatePlugin({
    config: CURRENT_AGE_GATE_CONFIG,
    env: { PLATFORM_MODE: "preview" },
    ...options,
  });
}

describe("createAgeGatePlugin transformIndexHtml", () => {
  it("puts the head script in <head>, the gate first in <body> and the body script last", () => {
    const html = plugin().transformIndexHtml(BASE_HTML);
    const headEnd = html.indexOf("</head>");
    const bodyStart = html.indexOf("<body>");
    const gate = html.indexOf('id="age-gate"');
    const app = html.indexOf('<div id="app"');
    const scripts = [...html.matchAll(/<script>/g)].map((m) => m.index);

    expect(html).toContain("<style data-age-gate>");
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toBeLessThan(headEnd);
    expect(gate).toBeGreaterThan(bodyStart);
    expect(gate).toBeLessThan(app);
    expect(scripts[1]).toBeGreaterThan(app);
    expect(scripts[1]).toBeLessThan(html.indexOf("</body>"));
  });

  it("marks #app inert exactly once", () => {
    const once = plugin().transformIndexHtml(BASE_HTML);
    expect(once).toMatch(/<div id="app" inert/);
    const twice = plugin().transformIndexHtml(
      once.replace(/<style data-age-gate>[\s\S]*?<\/style>/, ""),
    );
    expect(twice.match(/<div id="app"[^>]*\binert\b/g)).toHaveLength(1);
  });

  it("injects only the head script when gateIndexHtml is false", () => {
    const html = plugin({ gateIndexHtml: false }).transformIndexHtml(BASE_HTML);
    expect(html).not.toContain('id="age-gate"');
    expect(html).not.toMatch(/<div id="app"[^>]*inert/);
    expect(inlineScripts(html)).toHaveLength(1);
  });
});

describe("createAgeGatePlugin closeBundle", () => {
  function build(options = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-plugin-"));
    tmpDirs.push(root);
    const dist = path.join(root, "dist");
    fs.mkdirSync(dist);
    const p = plugin(options);
    fs.writeFileSync(path.join(dist, "index.html"), p.transformIndexHtml(BASE_HTML));
    fs.writeFileSync(path.join(dist, "_headers"), "/*\n  X-Content-Type-Options: nosniff\n");
    p.configResolved({ root, build: { outDir: "dist" } });
    p.closeBundle();
    return dist;
  }

  it("writes a CSP whose script-src hashes every inline script and allows no inline keyword", () => {
    const dist = build();
    const headers = fs.readFileSync(path.join(dist, "_headers"), "utf8");
    const scriptSrc = headers.match(/script-src ([^;]+)/)[1].split(/\s+/);
    const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
    for (const body of inlineScripts(html)) expect(scriptSrc).toContain(sha(body));
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(headers).toContain("X-Content-Type-Options: nosniff");
  });

  it("prerenders gated route shells and hashes their scripts too", () => {
    const dist = build({
      gatedRoutes: [{ path: "/brands/beer", title: "Beer", heading: "Beer", body: "Synthetic" }],
    });
    const shell = fs.readFileSync(path.join(dist, "brands/beer/index.html"), "utf8");
    expect(shell).toMatch(/<div id="app" inert/);
    expect(shell).toContain("<title>Beer</title>");
    const headers = fs.readFileSync(path.join(dist, "_headers"), "utf8");
    for (const body of inlineScripts(shell)) expect(headers).toContain(sha(body));
  });
});
