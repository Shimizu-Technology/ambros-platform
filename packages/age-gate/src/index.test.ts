import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AGE_GATE_MIN_AGE, AGE_GATE_STYLES, DEFAULT_AGE_GATE_CONFIG } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function normalizeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,])\s*/g, "$1")
    .replace(/:\s+/g, ":")
    .replace(/;}/g, "}")
    .trim();
}

describe("@ambros/age-gate", () => {
  it("exports the 21+ minimum age contract skeleton", () => {
    expect(AGE_GATE_MIN_AGE).toBe(21);
    expect(DEFAULT_AGE_GATE_CONFIG.minAge).toBe(21);
  });

  it("derives AGE_GATE_STYLES directly from src/styles.css with zero drift", () => {
    const cssPath = path.join(__dirname, "styles.css");
    const rawCss = fs.readFileSync(cssPath, "utf8");
    expect(AGE_GATE_STYLES).toBe(normalizeCss(rawCss));
    expect(AGE_GATE_STYLES).toContain("font-size:16px");
    expect(AGE_GATE_STYLES).toContain('html[data-age="ok"] #age-gate{display:none !important}');
  });
});
