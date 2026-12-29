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
 *  3. Lockfile scope: the repo's real pnpm-lock.yaml and package.json, changed the way a
 *     dependency bump changes them. A test-tool bump must skip every site, a bump of something a
 *     build uses must build exactly the sites that use it, and anything unreadable must build.
 *  4. History: real commits from main, diffed against their first parent the way Netlify sets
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
  "scripts/netlify-lockfile-scope.mjs",
];

const failures = [];
let passed = 0;
function expect(label, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(detail ? `${label}: ${detail}` : label);
}

function readIgnoreCommand(file) {
  const toml = fs.readFileSync(path.join(repoRoot, file), "utf8");
  const build = toml.split(/^\[/m).find((section) => section.startsWith("build]"));
  const match = build?.match(/^\s*ignore\s*=\s*"([^"]+)"\s*$/m);
  if (!match) throw new Error(`${file} has no [build] ignore line`);
  const words = match[1].split(/\s+/);
  if (words[0] !== "bash" || words[1] !== "scripts/netlify-ignore.sh") {
    throw new Error(`${file} ignore must run "bash scripts/netlify-ignore.sh"`);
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
  if (app === "current") {
    inputs.add("api/config/current_packs.json");
    inputs.add("api/config/legacy_reward_patterns.json");
  }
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
const lines = Object.fromEntries(
  APPS.map((app) => [app, readIgnoreCommand(`apps/${app}/netlify.toml`)]),
);
for (const app of APPS) {
  const template = `deploy/production/${app}/netlify.toml`;
  const production = readIgnoreCommand(template);
  expect(
    `${template}: expected app inputs plus the template itself`,
    production.command === `${lines[app].command} ${template}`,
    production.command,
  );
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
  const reason = `${result.stdout}${result.stderr}`.trim().split("\n").at(-1);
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
  "scripts/check-netlify-ignore.mjs",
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
  for (const script of ["scripts/netlify-ignore.sh", "scripts/netlify-lockfile-scope.mjs"]) {
    fs.copyFileSync(path.join(repoRoot, script), path.join(scratch, script));
  }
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

// ---- 3. Lockfile scope ---------------------------------------------------------------------

// Changes `name@from` to `name@to` everywhere pnpm writes it: the packages and snapshots keys,
// peer suffixes like "(react@19.3.1)", snapshot dependency lines, and importer versions.
function bump(lock, name, from, to) {
  const n = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const v = from.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const out = lock
    .replace(new RegExp(`(^|[\\s'(])${n}@${v}(?=[:'()]|$)`, "gm"), `$1${name}@${to}`)
    .replace(new RegExp(`^( {6}'?${n}'?: )${v}(?=$|\\()`, "gm"), `$1${to}`)
    .replace(
      new RegExp(`^( {6}'?${n}'?:\\n {8}specifier: [^\\n]*\\n {8}version: )${v}(?=$|\\()`, "gm"),
      `$1${to}`,
    );
  if (out === lock) throw new Error(`bump ${name}@${from}: nothing to change in the lockfile`);
  return out;
}
const bumpAll = (lock, bumps) => bumps.reduce((text, args) => bump(text, ...args), lock);
const setDevDependency = (manifest, name, range) => {
  const json = JSON.parse(manifest);
  json.devDependencies[name] = range;
  return `${JSON.stringify(json, null, 2)}\n`;
};

const realLock = fs.readFileSync(path.join(repoRoot, "pnpm-lock.yaml"), "utf8");
const realManifest = fs.readFileSync(path.join(repoRoot, "package.json"), "utf8");
const versionOf = (name) => {
  const match = realLock.match(
    new RegExp(`^ {2}'?${name.replace(/[/.]/g, "\\$&")}@([^(':]+)`, "m"),
  );
  if (!match) throw new Error(`${name} is not in pnpm-lock.yaml; update the lockfile cases`);
  return match[1];
};
const next = (version) => version.replace(/(\d+)$/, (patch) => String(Number(patch) + 1));
const bumpOf = (name) => [name, versionOf(name), next(versionOf(name))];
const vitestFamily = [
  ...new Set([...realLock.matchAll(/^ {2}'?(vitest|@vitest\/[\w-]+)@/gm)].map((m) => m[1])),
];

// A vitest release (already bumped) that also pulls in a new transitive tool, as tinypool did.
function withNewVitestDependency(lock) {
  const vitest = new RegExp(
    `^( {2}vitest@${next(versionOf("vitest"))}[^\\n]*:\\n {4}dependencies:\\n)`,
    "m",
  );
  if (!vitest.test(lock)) throw new Error("vitest has no snapshot dependencies to extend");
  return lock
    .replace(vitest, "$1      tinypool-probe: 9.9.9\n")
    .replace(
      /^packages:\n\n/m,
      "packages:\n\n  tinypool-probe@9.9.9:\n    resolution: {integrity: sha512-probe}\n\n",
    )
    .replace(/^snapshots:\n\n/m, "snapshots:\n\n  tinypool-probe@9.9.9: {}\n\n");
}

const ALL = { ambros: "build", current: "build", admin: "build" };
const vitestBump = withNewVitestDependency(bumpAll(realLock, vitestFamily.map(bumpOf)));
const vitestManifest = setDevDependency(realManifest, "vitest", `^${next(versionOf("vitest"))}`);
// Damage one metadata line of an excluded package's packages entry; the result must build.
function breakResolution(lock, name) {
  const at = new RegExp(
    `(\\n {2}'?${name.replace(/[/.]/g, "\\$&")}@[^\\n(]*:\\n {4}resolution: \\{[^}\\n]+)\\}`,
  );
  const out = lock.replace(at, "$1");
  if (out === lock) throw new Error(`no resolution line to break for ${name}`);
  return out;
}
function breakQuote(lock, name) {
  const at = new RegExp(`(\\n {2})'(${name.replace(/[/.]/g, "\\$&")}@[^'\\n]*)':`);
  const out = lock.replace(at, "$1'$2:");
  if (out === lock) throw new Error(`no quoted key to break for ${name}`);
  return out;
}
const NONE = { ambros: "skip", current: "skip", admin: "skip" };
const LOCKFILE_CASES = [
  {
    label: "vitest, @vitest/* and a new transitive tool, plus the root devDependency",
    lock: vitestBump,
    manifest: vitestManifest,
    want: NONE,
  },
  {
    label: "playwright (the e2e runner and its browsers)",
    lock: bumpAll(realLock, ["@playwright/test", "playwright", "playwright-core"].map(bumpOf)),
    want: NONE,
  },
  {
    label: "jsdom (an app devDependency used only by tests)",
    lock: bumpAll(realLock, [bumpOf("jsdom")]),
    want: NONE,
  },
  { label: "lighthouse", lock: bumpAll(realLock, [bumpOf("lighthouse")]), want: NONE },
  { label: "react", lock: bumpAll(realLock, [bumpOf("react")]), want: ALL },
  { label: "vite", lock: bumpAll(realLock, [bumpOf("vite")]), want: ALL },
  {
    label: "typescript (root; every build runs tsc)",
    lock: bumpAll(realLock, [bumpOf("typescript")]),
    want: ALL,
  },
  {
    label: "@sentry/browser (packages/error-tracking)",
    lock: bumpAll(realLock, [bumpOf("@sentry/browser")]),
    want: ALL,
  },
  {
    label: "jsqr (apps/current only)",
    lock: bumpAll(realLock, [bumpOf("jsqr")]),
    want: { ...NONE, current: "build" },
  },
  {
    label: "@clerk/react (apps/admin only)",
    lock: bumpAll(realLock, [bumpOf("@clerk/react")]),
    want: { ...NONE, admin: "build" },
  },
  {
    label: "@fontsource/oswald (apps/ambros only)",
    lock: bumpAll(realLock, [bumpOf("@fontsource/oswald")]),
    want: { ...NONE, ambros: "build" },
  },
  {
    label: "@fontsource-variable/oswald (packages/current-cards: current and admin)",
    lock: bumpAll(realLock, [bumpOf("@fontsource-variable/oswald")]),
    want: { ...NONE, current: "build", admin: "build" },
  },
  {
    label: "a lockfile setting",
    lock: realLock.replace("autoInstallPeers: true", "autoInstallPeers: false"),
    want: ALL,
  },
  {
    label: "root package.json script only (install hooks run on Netlify)",
    manifest: realManifest.replace('"scripts": {', '"scripts": {\n    "postinstall": "true",'),
    want: ALL,
  },
  {
    label: "root package.json typescript range",
    manifest: setDevDependency(realManifest, "typescript", "^5.9.4"),
    want: ALL,
  },
  {
    label: "vitest-only bump with vitest's resolution line missing its closing brace",
    lock: breakResolution(vitestBump, "vitest"),
    manifest: vitestManifest,
    want: ALL,
  },
  {
    label: "vitest-only bump with an unclosed quote in @vitest/spy's entry",
    lock: breakQuote(vitestBump, "@vitest/spy"),
    manifest: vitestManifest,
    want: ALL,
  },
  {
    label: "malformed lockfile (cut mid-entry)",
    lock: realLock.slice(0, realLock.length / 2) + "\n  oops: [\n",
    want: ALL,
  },
  {
    label: "lockfile from another pnpm major",
    lock: realLock.replace("lockfileVersion: '9.0'", "lockfileVersion: '10.0'"),
    want: ALL,
  },
  { label: "lockfile deleted", lock: null, want: ALL },
  { label: "malformed root package.json", manifest: realManifest.slice(0, 40), want: ALL },
];

const lockScratch = fs.mkdtempSync(path.join(os.tmpdir(), "netlify-lockfile-"));
const lgit = (...args) => execFileSync("git", args, { cwd: lockScratch, encoding: "utf8" }).trim();
try {
  lgit("init", "-q", "-b", "main");
  lgit("config", "user.email", "check@example.invalid");
  lgit("config", "user.name", "check-netlify-ignore");
  lgit("config", "commit.gpgsign", "false");
  const put = (file, text) => {
    const target = path.join(lockScratch, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (text === null) fs.rmSync(target, { force: true });
    else fs.writeFileSync(target, text);
  };
  for (const script of ["scripts/netlify-ignore.sh", "scripts/netlify-lockfile-scope.mjs"]) {
    put(script, fs.readFileSync(path.join(repoRoot, script), "utf8"));
  }
  put("pnpm-lock.yaml", realLock);
  put("package.json", realManifest);
  for (const app of APPS) put(`apps/${app}/probe.txt`, "v0\n");
  lgit("add", "-A");
  lgit("commit", "-q", "-m", "base");
  const lockBase = lgit("rev-parse", "HEAD");

  const commitWith = (label, files) => {
    lgit("checkout", "-q", "--detach", lockBase);
    for (const [file, text] of Object.entries(files)) put(file, text);
    lgit("add", "-A");
    lgit("commit", "-q", "--allow-empty", "-m", label);
    return lgit("rev-parse", "HEAD");
  };

  const caseCommits = new Map();
  for (const { label, lock, manifest, want } of LOCKFILE_CASES) {
    const files = {};
    if (lock !== undefined) files["pnpm-lock.yaml"] = lock;
    if (manifest !== undefined) files["package.json"] = manifest;
    const commit = commitWith(label, files);
    caseCommits.set(label, commit);
    for (const app of APPS) {
      const got = runIgnore(lockScratch, lines[app].command, lockBase, commit);
      expect(
        `lockfile ${app}: ${label}`,
        got.decision === want[app],
        `want ${want[app]}, got ${got.decision} (${got.reason})`,
      );
    }
  }

  // A test-tool bump in the same commit as one app's file: that app builds, the others skip.
  const vitestOnly = LOCKFILE_CASES[0];
  const mixed = commitWith("vitest bump + apps/current", {
    "pnpm-lock.yaml": vitestOnly.lock,
    "package.json": vitestOnly.manifest,
    "apps/current/probe.txt": "changed\n",
  });
  for (const app of APPS) {
    const want = app === "current" ? "build" : "skip";
    const got = runIgnore(lockScratch, lines[app].command, lockBase, mixed);
    expect(`lockfile ${app}: vitest bump + apps/current`, got.decision === want, got.reason);
  }

  // No node on the PATH: the lockfile can't be read, so every site builds. The PATH is a bin
  // directory holding only the tools the script needs, so this runs on every runner (even one with
  // /usr/bin/node), on the vitest-only commit that skips every site when node is there. The
  // control run, with node added to the same directory, proves nothing else is missing from it.
  const tools = fs.mkdtempSync(path.join(os.tmpdir(), "netlify-ignore-bin-"));
  try {
    for (const tool of ["bash", "git", "sed", "grep"]) {
      const real = execFileSync("bash", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();
      fs.symlinkSync(real, path.join(tools, tool));
    }
    const vitestCommit = caseCommits.get(LOCKFILE_CASES[0].label);
    const runWithTools = (app) =>
      spawnSync(path.join(tools, "bash"), ["-c", lines[app].command], {
        cwd: lockScratch,
        env: { ...process.env, PATH: tools, CACHED_COMMIT_REF: lockBase, COMMIT_REF: vitestCommit },
        encoding: "utf8",
      });
    for (const app of APPS) {
      const result = runWithTools(app);
      expect(
        `lockfile ${app}: no node`,
        result.status !== 0 && result.stdout.includes("node is not available"),
        `${result.status} ${result.stdout}${result.stderr}`.trim().split("\n").at(-1),
      );
    }
    fs.symlinkSync(process.execPath, path.join(tools, "node"));
    for (const app of APPS) {
      const result = runWithTools(app);
      expect(
        `lockfile ${app}: same PATH plus node (control)`,
        result.status === 0,
        `${result.status} ${result.stdout}${result.stderr}`.trim().split("\n").at(-1),
      );
    }
  } finally {
    fs.rmSync(tools, { recursive: true, force: true });
  }
} finally {
  fs.rmSync(lockScratch, { recursive: true, force: true });
}

// ---- 4. History ---------------------------------------------------------------------------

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
  // An admin-only dependency (Clerk): the lockfile no longer rebuilds the other two.
  ["380f29f", "pnpm-lock.yaml + apps/admin (#60)", { ambros: "S", current: "S", admin: "B" }],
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
