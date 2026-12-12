import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { baseProblems, selfCheck, type Gaps } from "./gaps.ts";

// CI (pull requests): known-gaps.json may only ratchet up against the PR's base commit. A PR can't
// add a gap or lower a floor in the same change that slows a page down.
// Usage: node --experimental-strip-types e2e/lighthouse/check-gaps-vs-base.ts <base ref>

const FILE = "e2e/lighthouse/known-gaps.json";
const baseRef = process.argv[2] || "origin/main";

const errors = selfCheck();
const head: Gaps = JSON.parse(fs.readFileSync(path.join(process.cwd(), FILE), "utf8")).gaps;
let base: Gaps | null = null;
try {
  base = JSON.parse(
    execFileSync("git", ["show", `${baseRef}:${FILE}`], { encoding: "utf8", stdio: "pipe" }),
  ).gaps;
} catch {
  // No copy on the base branch yet (the PR that adds the file): nothing to compare.
  console.log(`${FILE} is not on ${baseRef}; nothing to compare.`);
}
errors.push(...baseProblems(base, head));
if (errors.length) {
  console.error(`known-gaps.json vs ${baseRef}:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `known-gaps.json vs ${baseRef}: ${Object.keys(head).length} gaps, none added or lowered.`,
);
