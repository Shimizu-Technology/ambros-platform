// Renders the sharing card and icons in apps/ambros/public/ from the crest vectors in
// src/components/BrandMarks.tsx and the self-hosted fonts. Original vector artwork only: no
// photos, no product or alcohol imagery (the card unfurls outside any age context).
//
//   node scripts/render-ambros-brand-images.mjs   (then commit the PNG and ICO files)
//
// Needs Playwright's Chromium (pnpm exec playwright install chromium) and ImageMagick for the ICO.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/ambros");
const PUBLIC = path.join(APP, "public");
const font = (pkg, file) =>
  `data:font/woff2;base64,${fs.readFileSync(path.join(APP, "node_modules", pkg, "files", file)).toString("base64")}`;

const PAPER = "#F4EFE6";
const INK = "#1C1916";
const CRIMSON = "#E22526";
const BLACK = "#121212";

const SHIELD = `
  <path d="M44 3C57.5 10.5 72 22.5 76.5 40C72 57.5 57.5 69.5 44 77C30.5 69.5 16 57.5 11.5 40C16 22.5 30.5 10.5 44 3Z" fill="${BLACK}" stroke="${BLACK}" stroke-width="2.5"/>
  <path d="M44 5.5C56.4 12.6 69.8 23.8 74 40C69.8 56.2 56.4 67.4 44 74.5V5.5Z" fill="${CRIMSON}"/>
  <path d="M44 9C54.6 15.2 66.2 25.1 70 40C66.2 54.9 54.6 64.8 44 71C33.4 64.8 21.8 54.9 18 40C21.8 25.1 33.4 15.2 44 9Z" stroke="#FFFFFF" stroke-width="1.8"/>
  <rect x="4" y="30" width="80" height="20" rx="1.5" fill="#FFFFFF" stroke="${BLACK}" stroke-width="2"/>`;

const CREST_NAME = `
  <text x="44" y="44.2" text-anchor="middle" fill="${BLACK}" font-family="Oswald" font-weight="700" font-size="13.5" letter-spacing="1.4">AMBROS</text>`;

const CREST_TEXT = `
  <text x="44" y="44.2" text-anchor="middle" fill="${BLACK}" font-family="Oswald" font-weight="700" font-size="13.5" letter-spacing="1.4">AMBROS</text>
  <text x="44" y="62.5" text-anchor="middle" fill="#FFFFFF" font-family="Oswald" font-weight="600" font-size="8.5" letter-spacing="1.2">EST. 1949</text>`;

const crest = (withText, size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 80" width="${size}" height="${(size * 80) / 88}" fill="none">${SHIELD}${withText === "name" ? CREST_NAME : withText ? CREST_TEXT : ""}</svg>`;

const page = (width, height, background, body) => `<!doctype html><html><head><style>
  @font-face { font-family: Oswald; font-weight: 600; src: url(${font("@fontsource/oswald", "oswald-latin-600-normal.woff2")}); }
  @font-face { font-family: Oswald; font-weight: 700; src: url(${font("@fontsource/oswald", "oswald-latin-700-normal.woff2")}); }
  @font-face { font-family: Fraunces; font-weight: 100 900; src: url(${font("@fontsource-variable/fraunces", "fraunces-latin-wght-normal.woff2")}); }
  html, body { margin: 0; width: ${width}px; height: ${height}px; background: ${background}; }
  body { display: flex; align-items: center; justify-content: center; }
</style></head><body>${body}</body></html>`;

const OG_CARD = page(
  1200,
  630,
  PAPER,
  `<div style="display:flex;align-items:center;gap:64px;">
    ${crest(true, 340)}
    <div style="display:flex;flex-direction:column;gap:18px;color:${INK};">
      <div style="font-family:Oswald;font-weight:600;font-size:26px;letter-spacing:5px;color:#B71D20;">A GUAM FAMILY BUSINESS · FOUNDED 1949</div>
      <div style="font-family:Fraunces;font-weight:600;font-size:96px;line-height:1;">Ambros Inc.</div>
      <div style="height:3px;width:120px;background:#A9875A;"></div>
      <div style="font-family:Oswald;font-weight:600;font-size:28px;letter-spacing:2px;color:#4A433C;">GUAM · SAIPAN · PALAU · AMERICAN SAMOA</div>
    </div>
  </div>`,
);

const OUTPUTS = [
  { file: "og-card.png", width: 1200, height: 630, html: OG_CARD },
  {
    file: "icon-512.png",
    width: 512,
    height: 512,
    html: page(512, 512, PAPER, crest(true, 440)),
  },
  // iOS paints a transparent icon black, so the touch icon sits on paper. The name fills the band
  // (an empty band reads as a blank sign); "EST. 1949" is too small to read at this size.
  {
    file: "apple-touch-icon.png",
    width: 180,
    height: 180,
    html: page(180, 180, PAPER, crest("name", 164)),
  },
  {
    file: "favicon-32.png",
    width: 32,
    height: 32,
    html: page(32, 32, "transparent", crest(false, 32)),
    temp: true,
  },
  {
    file: "favicon-16.png",
    width: 16,
    height: 16,
    html: page(16, 16, "transparent", crest(false, 16)),
    temp: true,
  },
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ambros-brand-images-"));
const browser = await chromium.launch();
try {
  for (const output of OUTPUTS) {
    const tab = await browser.newPage({ viewport: { width: output.width, height: output.height } });
    await tab.setContent(output.html);
    await tab.evaluate("document.fonts.ready");
    const target = path.join(output.temp ? tmp : PUBLIC, output.file);
    await tab.screenshot({ path: target, omitBackground: true });
    await tab.close();
  }
} finally {
  await browser.close();
}
// Quantize the larger PNGs so they stay inside the public-repo size limits (check:hygiene).
for (const file of ["og-card.png", "icon-512.png"]) {
  const target = path.join(PUBLIC, file);
  execFileSync("magick", [target, "-strip", "-colors", "96", `PNG8:${target}`]);
}
execFileSync("magick", [
  path.join(tmp, "favicon-16.png"),
  path.join(tmp, "favicon-32.png"),
  path.join(PUBLIC, "favicon.ico"),
]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log("Wrote og-card.png, icon-512.png, apple-touch-icon.png and favicon.ico.");
