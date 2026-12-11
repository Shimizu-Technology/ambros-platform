import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * p3.02: no test is skipped, focused or parked without a reason on record. Scans the RSpec suite
 * (api/spec), the Playwright suites (e2e) and the unit tests (apps/*, packages/*) for skip,
 * pending, xit, fixme, todo and only/focus markers.
 *
 * Two kinds pass:
 * 1. Playwright skips whose condition can't hold in CI: the live-site runs (IS_LIVE_ENV /
 *    E2E_BASE_URL) and the opt-in WebKit project (browserName === "webkit").
 * 2. Lines listed in ALLOWED below, each with why it never skips in CI.
 * Anything else fails the hygiene job. CI also fails the API job on any pending example at run
 * time (.github/workflows/ci.yml), so a skip that slips past this text check still fails.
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
  /,\s*(skip|pending|focus):\s*(?!false\b)\S/,
  /,\s*:(skip|pending|focus)\b/,
];

const JS_PATTERNS = [
  /\b(test|it|describe)(\.describe)?\.(skip|only|fixme|todo|fails|skipIf|runIf)\s*\(/,
  /\b(xit|xtest|xdescribe|fit|fdescribe)\s*\(/,
];

/** Playwright skip conditions that are false in CI. */
const CI_SAFE_CONDITION =
  /^\s*(IS_LIVE_ENV\b|Boolean\(process\.env\.E2E_BASE_URL|browserName\s*===\s*["']webkit["'])/;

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

/** The text after `test.skip(` up to its first argument's end, across a few lines. */
function skipCondition(lines, index, column) {
  return lines
    .slice(index, index + 4)
    .join(" ")
    .slice(column);
}

export function scanFile(relPath, source, allowed = ALLOWED) {
  const isRuby = relPath.endsWith(".rb");
  const patterns = isRuby ? RSPEC_PATTERNS : JS_PATTERNS;
  const lines = source.split(/\r?\n/);
  const findings = [];
  lines.forEach((line, index) => {
    if (isRuby && /^\s*#/.test(line)) return;
    if (!isRuby && /^\s*(\/\/|\*)/.test(line)) return;
    if (!patterns.some((p) => p.test(line))) return;
    if (allowed[relPath]?.[line.trim()]) return;
    const pwSkip = line.match(/\btest\.skip\s*\(/);
    if (!isRuby && pwSkip) {
      const condition = skipCondition(lines, index, line.indexOf(pwSkip[0]) + pwSkip[0].length);
      if (CI_SAFE_CONDITION.test(condition)) return;
    }
    findings.push(`${relPath}:${index + 1}: ${line.trim()}`);
  });
  return findings;
}

function selfCheck() {
  const bad = [
    ["api/spec/a_spec.rb", '  xit "x" do'],
    ["api/spec/a_spec.rb", '  skip "later"'],
    ["api/spec/a_spec.rb", '  it "x", skip: "later" do'],
    ["api/spec/a_spec.rb", '  it "x", :focus do'],
    ["api/spec/a_spec.rb", "  pending"],
    ["e2e/a.spec.ts", 'test.skip("x", async () => {});'],
    ["e2e/a.spec.ts", 'test.describe.only("x", () => {});'],
    ["e2e/a.spec.ts", "test.fixme(true);"],
    ["e2e/a.spec.ts", "  test.skip(process.env.CI === 'true', 'no');"],
    ["apps/x/src/a.test.tsx", 'it.todo("x");'],
    ["apps/x/src/a.test.tsx", 'describe.skip("x", () => {});'],
  ];
  const good = [
    ["api/spec/a_spec.rb", "  pending = PendingUpload.first"],
    ["api/spec/a_spec.rb", '  it "x", skip: false do'],
    ["api/spec/a_spec.rb", "  puts({ pending: pending }.to_json)"],
    ["api/spec/a_spec.rb", "  # skip this for now"],
    ["e2e/a.spec.ts", '  test.skip(IS_LIVE_ENV, "Hermetic only.");'],
    ["e2e/a.spec.ts", '  test.skip(Boolean(process.env.E2E_BASE_URL?.trim()), "Stubbed.");'],
    ["e2e/a.spec.ts", '  test.skip(\n    browserName === "webkit",\n    "Tab order.",\n  );'],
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
    ...walk(path.join(ROOT, "e2e"), (n) => n.endsWith(".ts")),
    ...walk(path.join(ROOT, "apps"), (n) => /\.test\.tsx?$/.test(n)),
    ...walk(path.join(ROOT, "packages"), (n) => /\.test\.tsx?$/.test(n)),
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
