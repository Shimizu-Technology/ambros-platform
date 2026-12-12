import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { baseProblems, invalidGaps, selfCheck, type Gaps } from "./gaps.ts";

// CI (pull requests): known-gaps.json may only ratchet up against the PR's base commit. A PR can't
// add a gap or lower a floor in the same change that slows a page down.
// Usage: node --experimental-strip-types e2e/lighthouse/check-gaps-vs-base.ts <base ref>
//
// Fails closed: a base ref that doesn't resolve, a base copy that can't be read, JSON that
// doesn't parse, or an entry without a 0-100 floor and a why (base or head) is an error, never
// "no file". Only a file that is truly absent at a valid base
// commit (the PR that adds it) is skipped.

const FILE = "e2e/lighthouse/known-gaps.json";
const baseRef = process.argv[2] || "origin/main";

const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: "pipe" });

/** Parses a gaps file and checks every entry's shape; any problem throws. */
function parseGaps(text: string, where: string): Gaps {
  const gaps = (JSON.parse(text) as { gaps?: unknown }).gaps;
  const errors = invalidGaps(gaps, where);
  if (errors.length) throw new Error(errors.join("\n- "));
  return gaps as Gaps;
}

function readBase(): Gaps | null {
  let commit: string;
  try {
    commit = git(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]).trim();
  } catch {
    throw new Error(`base ref ${baseRef} does not resolve to a commit (was it fetched?)`);
  }
  // `ls-tree` lists the path only when it exists in that commit: empty output is "absent".
  if (!git(["ls-tree", "--name-only", commit, "--", FILE]).trim()) return null;
  return parseGaps(git(["show", `${commit}:${FILE}`]), `${FILE} at ${baseRef}`);
}

const errors = selfCheck();
try {
  const head = parseGaps(fs.readFileSync(path.join(process.cwd(), FILE), "utf8"), FILE);
  const base = readBase();
  if (!base) console.log(`${FILE} is not in ${baseRef}; nothing to compare.`);
  errors.push(...baseProblems(base, head));
  if (!errors.length) {
    console.log(
      `known-gaps.json vs ${baseRef}: ${Object.keys(head).length} gaps, none added or lowered.`,
    );
  }
} catch (error) {
  errors.push(error instanceof Error ? error.message : String(error));
}
if (errors.length) {
  console.error(`known-gaps.json vs ${baseRef}:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
