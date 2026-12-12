import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";

/**
 * Shared by scripts/check-current-production.mjs and scripts/check-current-preview.mjs: the
 * strings that prove demo content or preview-only UI made it into a Current Guam build, and a
 * helper that builds apps/current into a folder with a given environment.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, "..");

/**
 * Demo controls (`__DEMO_CONTENT__`): the drop-state strip, the Member view switch, the ?as= and
 * ?drop= links, the fixture scan client, the simulated scan shutter and its "scan again" link,
 * the footer's demo-data note, and the demo raffle and booking notes. Off in the preview and
 * production builds.
 */
export const DEMO_CONTROL_MARKERS = [
  "demo-member-switch",
  "Member view",
  "demo-drop-state",
  "Demo: drop state",
  "scan-shutter",
  "Demo: tap to simulate a scan",
  "Demo: scan the same code again",
  'get("as")',
  "fixture-scan-client",
  "demo-data-label",
  "Demo booking: no text or email is sent",
  "Demo — Official Rules",
  " (demo date)",
  "Draw dates are demo dates",
];

/**
 * Copy that only exists for fixtures: the fixture drop (and its item sheet line), past drops,
 * events, catalog, and the invented pickup windows (real ones come from the API).
 */
export const FIXTURE_MARKERS = [
  "Red camo, double canopy",
  "1 – 3 PM",
  "The Fōkai",
  "Red camo beach gear, made for Guam",
  "Gone in 2 days",
  "Promo team night",
  "Oak & Smoke at Beans & Barrels",
  "Super Bowl LXI Flyaway",
  "Budweiser 10′ × 10′ Canopy",
];

/** The sandbox OTP banner: `vite dev` only (VITE_SHOW_SANDBOX_OTP), in no build, preview included. */
export const SANDBOX_MARKERS = ["sandbox-otp-banner", "Preview: no text is sent", "Fill it in"];

/**
 * User-visible strings that say "demo" or "sample" and are allowed anyway, with why. Leon's rule:
 * no on-page demo or sample labels; content is real or a tagged record from the API.
 */
export const DEMO_WORD_ALLOWED = [
  // lib/rewardsApi.ts: the preview API's sandbox refusing a phone number (preview infrastructure;
  // a production API never sends sandbox_number_not_allowed).
  "This preview only accepts the reserved demo numbers.",
  // The Sentry SDK's own debug log (bundled only with VITE_SENTRY_DSN, #128), never rendered.
  "Discarding event because it's not included in the random sample",
];

const DEMO_WORD = /(?<![-\w])(demo|sample)(?![-\w])/i;

/** Props whose string value is rendered: text, or read out by a screen reader. */
const RENDERED_PROPS = new Set(["children", "aria-label", "title", "placeholder", "alt"]);
/** Wrappers a rendered string can sit in on its way to a prop: `children: c ? "A" : "B"`, `[...]`. */
const PASS_THROUGH = new Set(["ConditionalExpression", "LogicalExpression", "ArrayExpression"]);

const propName = (key) => (key.type === "Identifier" ? key.name : String(key.value));

/** True when the string at the end of `path` (its ancestors, nearest last) is rendered. */
function isRendered(path, node) {
  let child = node;
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const parent = path[i];
    if (parent.type === "TemplateLiteral") return true;
    if (parent.type === "Property") {
      return parent.value === child && RENDERED_PROPS.has(propName(parent.key));
    }
    // A comparison operand, a switch case or a conditional's test is a discriminator.
    if (parent.type === "ConditionalExpression" && parent.test === child) return false;
    if (!PASS_THROUGH.has(parent.type)) return false;
    child = parent;
  }
  return false;
}

/**
 * Every string a script can show, with whether it sits in a rendered position: string literals
 * and template-literal text, found by parsing with acorn (a regex over the source would let a
 * quote inside a regex literal such as /"/g hide the strings after it). Throws when the script
 * doesn't parse, so the check fails closed.
 */
export function stringsInScript(code) {
  const found = [];
  const path = [];
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "Literal" && typeof node.value === "string") {
      found.push({ value: node.value, rendered: isRendered(path, node) });
    } else if (node.type === "TemplateElement") {
      found.push({ value: node.value.cooked ?? node.value.raw, rendered: true });
    }
    path.push(node);
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === "object") visit(child);
    }
    path.pop();
  };
  visit(parse(code, { ecmaVersion: "latest", sourceType: "module" }));
  return found;
}

/**
 * The strings in `code` that say "demo" or "sample", minus the allowed ones: as a word in prose
 * (with a space, so `kind:"demo"` doesn't count; a hyphenated class name such as "demo-note pad"
 * doesn't either), or as a rendered label that starts with it ("Demo", "Sample:" as a JSX child,
 * aria-label, title, placeholder, alt or template text). Discriminators such as kind:"demo",
 * x==="demo" or case "demo" aren't rendered positions.
 */
export function demoWordStrings(code) {
  return stringsInScript(code)
    .filter(
      ({ value, rendered }) =>
        DEMO_WORD.test(value) &&
        (/\s/.test(value) || (rendered && /^\s*(demo|sample)\b/i.test(value))) &&
        !DEMO_WORD_ALLOWED.some((a) => value.includes(a)),
    )
    .map(({ value }) => value);
}

/** `demoWordStrings` over every script of a build. */
export function demoWordCopy(dir) {
  const hits = [];
  for (const file of filesIn(dir, /\.m?js$/)) {
    try {
      hits.push(...demoWordStrings(fs.readFileSync(file, "utf8")));
    } catch (error) {
      hits.push(`(${path.basename(file)} didn't parse: ${error.message})`);
    }
  }
  return [...new Set(hits)].map((s) => (s.length > 120 ? `${s.slice(0, 120)}…` : s));
}

/**
 * The scanner's own cases, run by both checks before they trust it: a quote inside a regex
 * literal must not hide a later string, and plain or allowed copy must not count.
 */
export function demoWordSelfTest() {
  const cases = [
    ['const re=/"/g;const label="Demo offer";', ["Demo offer"]],
    ['const re=/"/g;const label="Offer";', []],
    ['const t=`Winners are drawn ${d}${c?" (demo date)":""}.`;', [" (demo date)"]],
    ['const s={kind:"demo",className:"demo-note pad"};', []],
    ['const e="This preview only accepts the reserved demo numbers. Use one.";', []],
    // Single-word rendered labels count; the same word as a discriminator doesn't.
    ['jsx("span",{children:"Demo"});', ["Demo"]],
    ['jsx("b",{children:"Sample"});', ["Sample"]],
    ['jsxs("p",{children:["Demo",x]});', ["Demo"]],
    ['jsx("p",{children:c?"Sample":"Offer"});', ["Sample"]],
    ['jsx("i",{"aria-label":"Demo"});', ["Demo"]],
    ["const t=`Demo`;", ["Demo"]],
    ['const s={kind:"demo",type:"sample",source:"demo",mode:"demo"};', []],
    ['if(x==="demo"||y!=="sample"){}', []],
    ['switch(x){case "demo":break}', []],
    ['const v=x==="demo"?"a":"b";', []],
    ['jsx("span",{children:"Offer"});', []],
  ];
  const failures = [];
  for (const [code, expected] of cases) {
    const got = demoWordStrings(code);
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      failures.push(`scanner self-test: ${code} gave ${JSON.stringify(got)}`);
    }
  }
  return failures;
}

function filesIn(dir, pattern) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (pattern.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  return files;
}

export function bundleText(dir, pattern = /\.(m?js|html)$/) {
  return filesIn(dir, pattern)
    .map((f) => fs.readFileSync(f, "utf8"))
    .join("\n");
}

/** Builds apps/current into `outDir`. Throws when the build fails; `quiet` hides its stderr. */
export function buildCurrent(outDir, env, { quiet = false } = {}) {
  execFileSync(
    "pnpm",
    ["--filter", "@ambros/current", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
    {
      cwd: repoRoot,
      stdio: quiet ? "ignore" : ["ignore", "ignore", "inherit"],
      env: { ...process.env, VITE_PLATFORM_MODE: "", VITE_DEMO_CONTENT: "", ...env },
    },
  );
}

/** True when the build succeeds (for the fail-closed cases). */
export function builds(outDir, env) {
  try {
    buildCurrent(outDir, env, { quiet: true });
    return true;
  } catch {
    return false;
  }
}

/** The markers from `markers` found in (or, with `present`, missing from) `text`. */
export function markersIn(text, markers, { present = true } = {}) {
  return markers.filter((m) => text.includes(m) === present);
}
