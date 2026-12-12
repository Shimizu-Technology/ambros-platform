import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Tests the Netlify `ignore` line in each app's netlify.toml (scripts/netlify-ignore.sh). Every
 * production deploy costs credits, so a site must skip merges that don't touch it, and build
 * whenever its inputs change or the answer is uncertain. Three parts:
 *  1. Coverage: each line names exactly the app's inputs, worked out from the repo (the app
 *     directory, its workspace packages and theirs, the scripts/ files its vite.config.ts loads,
 *     and the root build config), so a new workspace dependency or vite plugin can't be missed.
 *  2. Synthetic: in a scratch repo, a commit touching one path at a time must build or skip as
 *     expected, and every fallback (empty, equal or unknown refs) must build.
 *  3. History: real commits from main, diffed against their first parent the way Netlify sets
 *     CACHED_COMMIT_REF and COMMIT_REF. Needs full history (CI checks out with fetch-depth 0).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const APPS = ["ambros", "current", "admin"];
// Root inputs every app build reads; the ignore script itself is listed so a change to it rebuilds.
const ROOT_INPUTS = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "scripts/netlify-ignore.sh",
];

const failures = [];
let passed = 0;
function expect(label, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(detail ? `${label}: ${detail}` : label);
}

function readIgnoreCommand(app) {
  const toml = fs.readFileSync(path.join(repoRoot, "apps", app, "netlify.toml"), "utf8");
  const build = toml.split(/^\[/m).find((section) => section.startsWith("build]"));
  const match = build?.match(/^\s*ignore\s*=\s*"([^"]+)"\s*$/m);
  if (!match) throw new Error(`apps/${app}/netlify.toml has no [build] ignore line`);
  const words = match[1].split(/\s+/);
  if (words[0] !== "bash" || words[1] !== "scripts/netlify-ignore.sh") {
    throw new Error(`apps/${app}/netlify.toml ignore must run "bash scripts/netlify-ignore.sh"`);
  }
  return { command: match[1], paths: words.slice(2) };
}

// ---- 1. Coverage --------------------------------------------------------------------------

function workspacePackages() {
  const byName = new Map();
  for (const dir of fs.readdirSync(path.join(repoRoot, "packages"))) {
    const file = path.join(repoRoot, "packages", dir, "package.json");
    if (fs.existsSync(file)) {
      byName.set(JSON.parse(fs.readFileSync(file, "utf8")).name, `packages/${dir}`);
    }
  }
  return byName;
}

function workspaceDeps(dir, packages, seen = new Set()) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, dir, "package.json"), "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  for (const [name, version] of Object.entries(deps)) {
    if (!String(version).startsWith("workspace:")) continue;
    const target = packages.get(name);
    if (!target) throw new Error(`${dir} depends on unknown workspace package ${name}`);
    if (seen.has(target)) continue;
    seen.add(target);
    workspaceDeps(target, packages, seen);
  }
  return seen;
}

// Repo inputs a module loads by relative import: scripts/ files (followed through scripts/
// itself) and the workspace package directories they reach into.
function scriptImports(file, seen = new Set()) {
  const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
  for (const [, spec] of source.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)) {
    const target = path.relative(repoRoot, path.resolve(repoRoot, path.dirname(file), spec));
    const pkg = target.match(/^packages\/[^/]+/);
    if (pkg) seen.add(pkg[0]);
    if (!target.startsWith("scripts/") || seen.has(target)) continue;
    seen.add(target);
    scriptImports(target, seen);
  }
  return seen;
}

function sourceFiles(dir) {
  return fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory())
      return ["node_modules", "dist"].includes(entry.name) ? [] : sourceFiles(rel);
    return /\.(m?js|tsx?)$/.test(entry.name) ? [rel] : [];
  });
}

function expectedInputs(app, packages) {
  const appDir = `apps/${app}`;
  const inputs = new Set([appDir, ...ROOT_INPUTS, ...workspaceDeps(appDir, packages)]);
  const reached = [...scriptImports(`${appDir}/vite.config.ts`)];
  for (const dir of [...inputs].filter((input) => input.startsWith("packages/"))) {
    for (const file of sourceFiles(dir)) reached.push(...scriptImports(file));
  }
  for (const input of reached) {
    if (input.startsWith("packages/") && !inputs.has(input)) {
      inputs.add(input);
      workspaceDeps(input, packages).forEach((dep) => inputs.add(dep));
    } else {
      inputs.add(input);
    }
  }
  const tsconfig = fs.readFileSync(path.join(repoRoot, appDir, "tsconfig.json"), "utf8");
  if (!tsconfig.includes('"extends": "../../tsconfig.base.json"')) {
    throw new Error(
      `${appDir}/tsconfig.json no longer extends tsconfig.base.json; update this check`,
    );
  }
  return inputs;
}

const packages = workspacePackages();
const lines = Object.fromEntries(APPS.map((app) => [app, readIgnoreCommand(app)]));
for (const app of APPS) {
  const expected = expectedInputs(app, packages);
  const listed = new Set(lines[app].paths);
  const missing = [...expected].filter((input) => !listed.has(input));
  const extra = [...listed].filter((input) => !expected.has(input));
  expect(`coverage ${app}: missing inputs`, missing.length === 0, missing.join(", "));
  expect(`coverage ${app}: unexpected inputs`, extra.length === 0, extra.join(", "));
  for (const input of listed) {
    expect(`coverage ${app}: ${input} exists`, fs.existsSync(path.join(repoRoot, input)));
  }
}

// ---- Runner -------------------------------------------------------------------------------

function runIgnore(cwd, command, cached, commit) {
  const env = { ...process.env };
  delete env.CACHED_COMMIT_REF;
  delete env.COMMIT_REF;
  if (cached !== undefined) env.CACHED_COMMIT_REF = cached;
  if (commit !== undefined) env.COMMIT_REF = commit;
  const result = spawnSync("bash", ["-c", command], { cwd, env, encoding: "utf8" });
  const decision = result.status === 0 ? "skip" : "build";
  const reason = `${result.stdout}${result.stderr}`.trim().split("\n")[0];
  return { decision, reason };
}

// ---- 2. Synthetic -------------------------------------------------------------------------

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "netlify-ignore-"));
const git = (...args) => execFileSync("git", args, { cwd: scratch, encoding: "utf8" }).trim();

// The scratch repo mirrors the real layout: each path is a file, or a directory with one file.
function probeFile(input) {
  const real = path.join(repoRoot, input);
  return fs.existsSync(real) && fs.statSync(real).isFile() ? input : `${input}/probe.txt`;
}
function write(input, text) {
  const file = path.join(scratch, probeFile(input));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const OUTSIDE_EVERY_APP = [
  "api/app/models/probe.rb",
  "e2e/probe.spec.ts",
  "README.md",
  "AGENTS.md",
  "docs/probe.md",
  ".github/workflows/ci.yml",
  "render.yaml",
  "playwright.config.ts",
  "eslint.config.mjs",
  "packages/age-gate",
  "scripts/check-ambros-csp.mjs",
  "scripts/check-current-production.mjs",
  "scripts/vite-age-gate-plugin.mjs",
];
const allPaths = new Set([
  ...OUTSIDE_EVERY_APP,
  ...APPS.flatMap((app) => [`apps/${app}`, `apps/${app}/netlify.toml`, ...lines[app].paths]),
]);

try {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "check@example.invalid");
  git("config", "user.name", "check-netlify-ignore");
  git("config", "commit.gpgsign", "false");
  for (const input of allPaths) write(input, "v0\n");
  fs.copyFileSync(
    path.join(repoRoot, "scripts/netlify-ignore.sh"),
    path.join(scratch, "scripts/netlify-ignore.sh"),
  );
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");

  const commitTouching = (input) => {
    git("checkout", "-q", "--detach", base);
    write(input, `changed ${input}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", `touch ${input}`);
    return git("rev-parse", "HEAD");
  };
  const touched = new Map([...allPaths].map((input) => [input, commitTouching(input)]));
  git("checkout", "-q", "--detach", base);

  for (const app of APPS) {
    const own = new Set([...lines[app].paths, `apps/${app}/netlify.toml`]);
    for (const [input, commit] of touched) {
      const want = own.has(input) ? "build" : "skip";
      const got = runIgnore(scratch, lines[app].command, base, commit);
      expect(
        `synthetic ${app}: ${input}`,
        got.decision === want,
        `want ${want}, got ${got.decision} (${got.reason})`,
      );
    }
    // A range of several commits (an api/ change, docs and the other apps) still skips.
    git("checkout", "-q", "--detach", base);
    for (const input of [
      ...OUTSIDE_EVERY_APP,
      ...APPS.filter((other) => other !== app).map((other) => `apps/${other}`),
    ]) {
      write(input, `range ${input}\n`);
      git("add", "-A");
      git("commit", "-q", "-m", `range ${input}`);
    }
    const rangeEnd = git("rev-parse", "HEAD");
    const range = runIgnore(scratch, lines[app].command, base, rangeEnd);
    expect(
      `synthetic ${app}: multi-commit range outside the app`,
      range.decision === "skip",
      range.reason,
    );

    const fallbacks = [
      ["CACHED_COMMIT_REF unset", undefined, base],
      ["CACHED_COMMIT_REF empty", "", base],
      ["COMMIT_REF empty", base, ""],
      ["CACHED_COMMIT_REF equals COMMIT_REF", base, base],
      ["CACHED_COMMIT_REF not in clone", "0123456789abcdef0123456789abcdef01234567", base],
      ["COMMIT_REF not in clone", base, "0123456789abcdef0123456789abcdef01234567"],
      ["CACHED_COMMIT_REF not a commit", "not-a-ref", base],
    ];
    for (const [label, cached, commit] of fallbacks) {
      const got = runIgnore(scratch, lines[app].command, cached, commit);
      expect(
        `fallback ${app}: ${label}`,
        got.decision === "build",
        `got ${got.decision} (${got.reason})`,
      );
    }
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ---- 3. History ---------------------------------------------------------------------------

// Real main commits [sha, what it touched, expected per app]. B = build, S = skip.
const HISTORY = [
  ["e44b7d3", "api/ only (#121)", { ambros: "S", current: "S", admin: "S" }],
  ["45ef811", "e2e/ only (#109)", { ambros: "S", current: "S", admin: "S" }],
  ["a69dc1d", ".github/ only (#107)", { ambros: "S", current: "S", admin: "S" }],
  ["96cbcb7", "apps/admin only (#62)", { ambros: "S", current: "S", admin: "B" }],
  ["0743cd5", "apps/ambros only (#89)", { ambros: "B", current: "S", admin: "S" }],
  ["b4d840e", "apps/current + e2e (#113)", { ambros: "S", current: "B", admin: "S" }],
  ["137eac9", "apps/ambros + apps/current (#120)", { ambros: "B", current: "B", admin: "S" }],
  [
    "8d78bd3",
    "packages/rich-text + apps/admin + api (#70)",
    { ambros: "B", current: "B", admin: "B" },
  ],
  ["550811c", "packages/current-cards + apps/admin", { ambros: "S", current: "B", admin: "B" }],
  ["380f29f", "pnpm-lock.yaml + apps/admin (#60)", { ambros: "B", current: "B", admin: "B" }],
  ["cae7f4f", "apps/admin/netlify.toml + apps/admin", { ambros: "S", current: "S", admin: "B" }],
];
const WORDS = { B: "build", S: "skip" };

const resolveSha = (ref) =>
  spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
    cwd: repoRoot,
    encoding: "utf8",
  }).stdout.trim();

const historyRows = [];
for (const [sha, touched, want] of HISTORY) {
  const commit = resolveSha(sha);
  const parent = commit && resolveSha(`${commit}^1`);
  if (!commit || !parent) {
    failures.push(
      `history ${sha}: not in this clone (the check needs full history: fetch-depth 0)`,
    );
    continue;
  }
  const row = [sha, touched];
  for (const app of APPS) {
    const got = runIgnore(repoRoot, lines[app].command, parent, commit);
    const ok = got.decision === WORDS[want[app]];
    expect(
      `history ${sha} ${app}`,
      ok,
      `want ${WORDS[want[app]]}, got ${got.decision} (${got.reason})`,
    );
    row.push(`${got.decision}${ok ? "" : " (WRONG)"}`);
  }
  historyRows.push(row);
}
const head = resolveSha("HEAD");
for (const app of APPS) {
  const got = runIgnore(repoRoot, lines[app].command, "", head);
  expect(`history ${app}: empty CACHED_COMMIT_REF`, got.decision === "build", got.reason);
}

console.log("History (CACHED_COMMIT_REF = first parent, COMMIT_REF = commit):");
console.log(`| commit | touched | ${APPS.join(" | ")} |`);
console.log(`| --- | --- | ${APPS.map(() => "---").join(" | ")} |`);
for (const row of historyRows) console.log(`| ${row.join(" | ")} |`);

if (failures.length > 0) {
  console.error(`\ncheck:netlify-ignore failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`\ncheck:netlify-ignore passed (${passed} assertions across ${APPS.join(", ")}).`);
