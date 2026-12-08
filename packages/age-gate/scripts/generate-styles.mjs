import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const cssPath = path.join(pkgRoot, "src/styles.css");
const outPath = path.join(pkgRoot, "src/styles.generated.ts");

export function minifyAgeGateCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,])\s*/g, "$1")
    .replace(/:\s+/g, ":")
    .replace(/;}/g, "}")
    .trim();
}

const rawCss = fs.readFileSync(cssPath, "utf8");
const minified = minifyAgeGateCss(rawCss);
const nextContent = [
  "// AUTO-GENERATED from src/styles.css by scripts/generate-styles.mjs — do not edit directly.",
  `export const AGE_GATE_STYLES = ${JSON.stringify(minified)};`,
  "",
].join("\n");

const prevContent = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
if (prevContent !== nextContent) {
  fs.writeFileSync(outPath, nextContent, "utf8");
}
