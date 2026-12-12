import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * p3.02: no test is skipped, focused or parked without a reason on record. Scans the RSpec suite
 * (api/spec), the Playwright suites (e2e) and the unit tests (apps/*, packages/*) for skip,
 * pending, xit, fixme, todo and only/focus markers.
 *
 * Two kinds pass:
 * 1. `test.skip(<condition>, reason)` in Playwright whose whole condition is one that can't hold
 *    in CI: the live-site runs (IS_LIVE_ENV / E2E_BASE_URL) or the opt-in WebKit project.
 * 2. Lines listed in ALLOWED below, each with why it never skips in CI.
 * Anything else fails the hygiene job. This is the early, readable signal; CI also fails at run
 * time on any pending RSpec example and any skipped or todo Vitest or Playwright test
 * (scripts/fail-on-skipped-tests.mjs), so a form this text check misses still fails.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** file (repo-relative) → exact trimmed line → why it is allowed. */
export const ALLOWED = {
  "api/spec/services/consent_wording_spec.rb": {
    'skip "apps/current isn\'t in this checkout" unless File.exist?(app_copy)':
      "Only skips in an API-only checkout; CI checks out the whole repo, so it always runs there.",
  },
};

const RSPEC_PATTERNS = [
  /^\s*(xit|xspecify|xexample|xdescribe|xcontext|xfeature|xscenario)\b/,
  /^\s*(fit|fspecify|fexample|fdescribe|fcontext)\b/,
  // A bare `skip`/`pending` statement (not `pending = ...` or `pending:` in a hash literal).
  /^\s*(skip|pending)(\s*$|\s*\(|\s+["'A-Za-z])(?!\s*=)/,
  // An expression form: `find_by(...) || skip("...")`, `x or pending "..."`, `cond && skip`.
  /(\|\||&&|\bor\b|\band\b|[{;])\s*(skip|pending)\b(?!\s*[=:])/,
  /,\s*(skip|pending|focus):\s*(?!false\b)\S/,
  /,\s*:(skip|pending|focus)\b/,
];

const JS_PATTERNS = [
  // Any modifier anywhere in a test/it/describe/suite chain: it.skip.each, it.concurrent.skip,
  // test.describe.parallel.only, describe.only.each, it.skipIf(...), test.fail(...).
  /\b(test|it|describe|suite)(\.\w+)*\.(skip|only|fixme|todo|fail|fails|skipIf|runIf)\b/,
  /\b(xit|xtest|xdescribe|fit|fdescribe)\s*\(/,
  // Skips from inside a test: Vitest's ctx.skip(), Playwright's testInfo.skip() / test.info().skip().
  /\b\w+(\(\))?\.(skip|fixme)\s*\(/,
];

/** Whole Playwright skip conditions (whitespace ignored) that are false in CI. */
const CI_SAFE_CONDITIONS = new Set([
  "IS_LIVE_ENV",
  "Boolean(process.env.E2E_BASE_URL?.trim())",
  'browserName==="webkit"',
]);

function walk(dir, keep) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, keep));
    else if (keep(entry.name)) out.push(full);
  }
  return out;
}

/** The first argument after `test.skip(` (across a few lines), or null when there is none. */
function skipCondition(lines, index, column) {
  const text = lines
    .slice(index, index + 4)
    .join(" ")
    .slice(column);
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return text.slice(0, i).trim() || null;
      depth -= 1;
    } else if (ch === "," && depth === 0) return text.slice(0, i).trim();
  }
  return null;
}

/**
 * Blanks out each `test.skip(<approved condition>` in `code`, so only that call is exempt and
 * anything else on the line (say a `test.only` after it) is still checked.
 */
function withoutApprovedSkips(code, lines, index, offset) {
  const re = /(?<![.\w])test\.skip\s*\(/g;
  let out = code;
  let match;
  while ((match = re.exec(code)) !== null) {
    const condition = skipCondition(lines, index, offset + match.index + match[0].length);
    if (condition && CI_SAFE_CONDITIONS.has(condition.replace(/\s+/g, ""))) {
      out =
        out.slice(0, match.index) +
        " ".repeat(match[0].length) +
        out.slice(match.index + match[0].length);
    }
  }
  return out;
}

export function scanFile(relPath, source, allowed = ALLOWED) {
  const isRuby = relPath.endsWith(".rb");
  const patterns = isRuby ? RSPEC_PATTERNS : JS_PATTERNS;
  const lines = source.split(/\r?\n/);
  const findings = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isRuby && /^\s*#/.test(line)) continue;
    if (!isRuby && /^\s*(\/\/|\*)/.test(line)) continue;
    if (allowed[relPath]?.[line.trim()]) continue;
    let code = isRuby ? line : line.replace(/\/\*.*?\*\//g, "");
    if (!isRuby) {
      code = withoutApprovedSkips(code, lines, index, 0);
      // A chain split over lines (`it` then `.only(...)` on the next) is checked as one line.
      for (let next = index + 1; next < lines.length && /^\s*\./.test(lines[next]); next += 1) {
        code += lines[next].trim().replace(/\/\*.*?\*\//g, "");
      }
    }
    if (patterns.some((p) => p.test(code)))
      findings.push(`${relPath}:${index + 1}: ${line.trim()}`);
  }
  return findings;
}

function selfCheck() {
  const bad = [
    ["api/spec/a_spec.rb", '  xit "x" do'],
    ["api/spec/a_spec.rb", '  skip "later"'],
    ["api/spec/a_spec.rb", '  it "x", skip: "later" do'],
    ["api/spec/a_spec.rb", '  it "x", :focus do'],
    ["api/spec/a_spec.rb", "  pending"],
    ["api/spec/a_spec.rb", '  let(:hq) { Branch.find_by(slug: "x") || skip("needs seeds") }'],
    ["api/spec/a_spec.rb", '  hq = Branch.first or skip "needs seeds"'],
    ["api/spec/a_spec.rb", '  before { skip "later" }'],
    ["e2e/a.spec.ts", 'test.skip("x", async () => {});'],
    ["e2e/a.spec.ts", 'test.describe.only("x", () => {});'],
    ["e2e/a.spec.ts", "test.fixme(true);"],
    ["e2e/a.spec.ts", "  test.skip(process.env.CI === 'true', 'no');"],
    ["apps/x/src/a.test.tsx", 'it.todo("x");'],
    ["apps/x/src/a.test.tsx", 'describe.skip("x", () => {});'],
    ["apps/x/src/a.test.tsx", 'it.skip.each([1])("x %i", () => {});'],
    ["apps/x/src/a.test.tsx", 'it.concurrent.skip("x", async () => {});'],
    ["apps/x/src/a.test.tsx", 'it("x", (ctx) => { ctx.skip(); });'],
    ["apps/x/src/a.test.tsx", "  context.skip()"],
    ["apps/x/src/a.test.tsx", 'describe.only.each([1])("x", () => {});'],
    ["apps/x/src/a.test.tsx", 'it.skipIf(process.env.CI)("x", () => {});'],
    ["apps/x/src/a.spec.tsx", 'it.only("x", () => {});'],
    ["e2e/a.spec.ts", "  testInfo.skip(true);"],
    ["e2e/a.spec.ts", "  test.info().skip();"],
    ["e2e/a.spec.ts", "  testInfo.fixme();"],
    ["e2e/a.spec.ts", 'test.describe.parallel.skip("x", () => {});'],
    ["e2e/a.spec.ts", 'test.describe.parallel.only("x", () => {});'],
    ["e2e/a.spec.ts", 'test.fail("x", async () => {});'],
    ["e2e/a.spec.ts", '  test.skip(IS_LIVE_ENV || true, "x");'],
    ["e2e/a.spec.ts", '  test.skip(!IS_LIVE_ENV, "x");'],
    ["e2e/a.spec.ts", "  test.skip();"],
    ["e2e/a.spec.ts", '  test.skip(browserName === "chromium", "x");'],
    ["e2e/a.spec.ts", '  x(); /* note */ test.skip("x", async () => {});'],
    ["e2e/a.spec.ts", 'test.skip.each([1, 2])("x %i", async () => {});'],
    ["e2e/a.spec.ts", '  test.skip(browserName === "webkit" || browserName === "chromium", "x");'],
    ["e2e/a.spec.ts", '  test.skip(IS_LIVE_ENV && browserName === "webkit", "x");'],
    ["e2e/a.spec.mjs", 'test.only("x", async () => {});'],
    ["packages/x/scripts/a.test.mjs", 'it.skip("x", () => {});'],
    ["apps/x/src/a.test.tsx", 'it\n  .only("x", () => {});'],
    ["e2e/a.spec.ts", 'test.describe\n  .skip("x", () => {});'],
    ["e2e/a.spec.ts", '  test.skip(IS_LIVE_ENV, "Hermetic."); test.only("x", async () => {});'],
    ["e2e/a.spec.ts", '  test.skip(IS_LIVE_ENV, "Hermetic."); test.skip("x", async () => {});'],
  ];
  const good = [
    ["api/spec/a_spec.rb", "  pending = PendingUpload.first"],
    ["api/spec/a_spec.rb", '  it "x", skip: false do'],
    ["api/spec/a_spec.rb", "  puts({ pending: pending }.to_json)"],
    ["api/spec/a_spec.rb", '  let(:hq) { Branch.find_by(slug: "x") || raise("needs seeds") }'],
    ["api/spec/a_spec.rb", "  expect(rows.select { |r| r.pending? }).to be_empty"],
    ["api/spec/a_spec.rb", "  pending_count = jobs.count { |j| j.pending }"],
    ["api/spec/a_spec.rb", "  # skip this for now"],
    ["e2e/a.spec.ts", '  test.skip(IS_LIVE_ENV, "Hermetic only.");'],
    ["e2e/a.spec.ts", '  test.skip(Boolean(process.env.E2E_BASE_URL?.trim()), "Stubbed.");'],
    ["e2e/a.spec.ts", '  test.skip(\n    browserName === "webkit",\n    "Tab order.",\n  );'],
    ["e2e/a.spec.ts", "  /* test.skip(true) was here */ await page.goto(url);"],
    ["apps/x/src/a.test.tsx", '  it("skips the gate and shows the page", () => {});'],
    ["apps/x/src/a.test.tsx", '  expect(() => assert.fail("x")).toThrow();'],
    ["apps/x/src/a.test.tsx", "  const rows = list.filter((r) => r.skipped);"],
    ["apps/x/src/a.test.tsx", '  await page.keyboard.press("Tab");'],
    ["apps/x/src/a.test.tsx", '  it.each([1, 2])("x %i", (n) => expect(n).toBeTruthy());'],
    [
      "apps/x/src/a.test.tsx",
      "  const rows = list\n    .filter((r) => r.ok)\n    .map((r) => r.id);",
    ],
    ["e2e/a.spec.ts", '  await page\n    .getByRole("button")\n    .click();'],
  ];
  const errors = [];
  for (const [file, src] of bad) {
    if (scanFile(file, src, {}).length === 0) errors.push(`self-check: missed ${file}: ${src}`);
  }
  for (const [file, src] of good) {
    const found = scanFile(file, src, {});
    if (found.length) errors.push(`self-check: flagged ${found.join(", ")}`);
  }
  return errors;
}

function main() {
  const errors = selfCheck();
  const files = [
    ...walk(path.join(ROOT, "api/spec"), (n) => n.endsWith(".rb")),
    ...walk(path.join(ROOT, "e2e"), (n) => /\.[cm]?[jt]sx?$/.test(n)),
    // Vitest's default include: *.test.* and *.spec.*.
    ...walk(path.join(ROOT, "apps"), (n) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(n)),
    ...walk(path.join(ROOT, "packages"), (n) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(n)),
  ];
  const seen = new Set();
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    const source = fs.readFileSync(file, "utf8");
    errors.push(...scanFile(rel, source));
    for (const line of source.split(/\r?\n/)) {
      if (ALLOWED[rel]?.[line.trim()]) seen.add(`${rel}\n${line.trim()}`);
    }
  }
  // An allowlist entry whose line is gone is stale: drop it, so it can't excuse a new skip later.
  for (const [rel, lines] of Object.entries(ALLOWED)) {
    for (const line of Object.keys(lines)) {
      if (!seen.has(`${rel}\n${line}`)) errors.push(`stale ALLOWED entry: ${rel}: ${line}`);
    }
  }
  if (errors.length) {
    console.error(
      `Skipped, focused or parked tests need a fix or a reason in scripts/check-test-skips.mjs:\n- ${errors.join("\n- ")}`,
    );
    process.exit(1);
  }
  console.log(`check-test-skips: ${files.length} test files, no unjustified skips.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
