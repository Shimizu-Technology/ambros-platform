import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * p3.02 runtime backstop for scripts/check-test-skips.mjs: reads a saved Vitest or Playwright
 * run log and fails when the run reports any skipped or todo test, whatever form skipped it.
 * In CI nothing may skip: the live-site and WebKit-only Playwright skips are off there.
 * Usage: node scripts/fail-on-skipped-tests.mjs <log file>...
 */

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

/** The skipped/todo summary lines in a run log (Vitest "Tests ... | 2 skipped", Playwright "2 skipped"). */
export function skippedLines(log) {
  return log
    .replace(ANSI, "")
    .split(/\r?\n/)
    .filter(
      (line) =>
        /^\s*(?:\S+ test:\s+)?(Tests|Test Files)\s.*\b\d+ (skipped|todo)\b/.test(line) ||
        /^\s*\d+ (skipped|did not run)\s*$/.test(line),
    )
    .map((line) => line.trim());
}

function selfCheck() {
  const cases = [
    ["      Tests  328 passed (328)", 0],
    ["apps/admin test:       Tests  849 passed (849)", 0],
    ["      Tests  327 passed | 1 skipped (328)", 1],
    ["apps/current test:       Tests  2 todo | 10 passed (12)", 1],
    [" Test Files  1 skipped | 18 passed (19)", 1],
    ["  279 passed (6.2m)", 0],
    ["  3 skipped", 1],
    ["  ✓  12 [chromium] › e2e/a.spec.ts:3:1 › skips nothing here (300ms)", 0],
    ["\u001b[2m      Tests \u001b[22m 4 passed\u001b[39m | \u001b[33m1 skipped\u001b[39m", 1],
  ];
  return cases
    .filter(([line, count]) => skippedLines(line).length !== count)
    .map(([line]) => `self-check: wrong verdict for ${JSON.stringify(line)}`);
}

function main(files) {
  const errors = selfCheck();
  if (!files.length) errors.push("usage: fail-on-skipped-tests.mjs <log file>...");
  for (const file of files) {
    for (const line of skippedLines(fs.readFileSync(file, "utf8"))) {
      errors.push(`${path.basename(file)}: ${line}`);
    }
  }
  if (errors.length) {
    console.error(
      `Tests were skipped (fix them, or justify them in scripts/check-test-skips.mjs and keep them off in CI):\n- ${errors.join("\n- ")}`,
    );
    process.exit(1);
  }
  console.log(`fail-on-skipped-tests: ${files.join(", ")}: nothing skipped.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
