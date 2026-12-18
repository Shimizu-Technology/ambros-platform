import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { TEST_ONLY, isTestOnly } from "./netlify-lockfile-scope.mjs";

/**
 * Proves what scripts/netlify-lockfile-scope.mjs assumes: no site's production build loads a
 * TEST_ONLY package, so a bump of one can skip the Netlify deploy. For each app and each
 * workspace package its Netlify ignore line lists:
 *  - the build script type-checks tsconfig.build.json, never the full tsconfig.json;
 *  - that tsc program holds no *.test.ts(x) file and no file from a TEST_ONLY package (tsc
 *    --listFilesOnly, so imports, type references and auto-included @types all count);
 *  - the vite config and every module it loads by relative import, wherever it lives, import no
 *    TEST_ONLY package (a self-test proves the walk follows extensionless and index imports).
 * Needs node_modules and the packages built (pnpm build); CI runs it after the build.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPS = ["ambros", "current", "admin"];
const tsc = path.join(repoRoot, "node_modules", ".bin", "tsc");
const failures = new Set();
let checked = 0;

function ignorePaths(app) {
  const toml = fs.readFileSync(path.join(repoRoot, "apps", app, "netlify.toml"), "utf8");
  const line = toml.match(/^\s*ignore\s*=\s*"bash scripts\/netlify-ignore\.sh ([^"]+)"/m);
  if (!line) throw new Error(`apps/${app}/netlify.toml has no ignore line`);
  return line[1].split(/\s+/);
}

// The package a resolved file belongs to: the name after its last node_modules/.
function packageOf(file) {
  const match = file.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  return match?.[1] ?? null;
}

function checkProgram(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, dir, "package.json"), "utf8"));
  if (!/\btsc -p tsconfig\.build\.json\b/.test(pkg.scripts?.build ?? "")) {
    failures.add(`${dir}: build must type-check tsconfig.build.json (got "${pkg.scripts?.build}")`);
    return;
  }
  const files = execFileSync(tsc, ["-p", "tsconfig.build.json", "--listFilesOnly"], {
    cwd: path.join(repoRoot, dir),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter(Boolean);
  if (files.length === 0) failures.add(`${dir}: tsc listed no files`);
  for (const file of files) {
    const name = packageOf(file);
    if (name && isTestOnly(name)) failures.add(`${dir}: the build loads ${name} (${file})`);
    if (!name && /\.test\.tsx?$/.test(file)) {
      failures.add(`${dir}: the build type-checks a test file (${file})`);
    }
  }
  checked += 1;
}

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const PROBES = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  "/index.ts",
  "/index.tsx",
  "/index.mjs",
  "/index.js",
];

// Where a relative import lands, the way vite resolves it: exact path, then the usual extensions,
// then a directory index. Null if nothing is there.
function resolveRelative(root, from, spec) {
  const base = path.resolve(root, path.dirname(from), spec.replace(/[?#].*$/, ""));
  for (const probe of PROBES) {
    const candidate = `${base}${probe}`;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.relative(root, candidate);
    }
  }
  return null;
}

/**
 * Every module a vite config loads, followed through all its relative imports wherever they live
 * (scripts/, apps/<app>/vite/, the app's own root): each bare import must not be TEST_ONLY, and a
 * relative import that resolves to nothing fails, so the walk can't silently stop short.
 */
function checkBuildModules(root, file, report, seen = new Set()) {
  if (seen.has(file)) return 0;
  seen.add(file);
  if (!CODE.test(file)) return 0;
  let count = 1;
  const source = fs.readFileSync(path.join(root, file), "utf8");
  // TypeScript's own scanner: static imports, re-exports, import("literal") and require("literal"),
  // with comments and strings understood (so `import /* note */ "jsdom"` counts, a commented-out
  // import doesn't).
  const specs = ts.preProcessFile(source, true, true).importedFiles.map((f) => f.fileName);
  for (const spec of specs) {
    if (spec.startsWith(".")) {
      const target = resolveRelative(root, file, spec);
      if (target === null) report(`${file}: can't resolve ${spec}`);
      else count += checkBuildModules(root, target, report, seen);
      continue;
    }
    if (spec.startsWith("node:") || spec.startsWith("/")) continue;
    const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    if (isTestOnly(name)) report(`${file}: imports ${spec}, a TEST_ONLY package`);
  }
  return count;
}

// The walk must catch a test tool imported two hops away, from outside scripts/, by an
// extensionless path and a directory index, with a comment inside the import, by import() and
// require(); skip a commented-out import; and report an import that resolves to nothing.
function selfTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "build-test-deps-"));
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  try {
    put(
      "apps/x/vite.config.ts",
      'import { a } from "./vite/helper";\nimport "vite";\nexport * from "./vite/late.mjs";\n',
    );
    put(
      "apps/x/vite/helper.ts",
      'export { b } from "../lib/deep";\nimport /* note */ "jsdom";\n// import "prettier";\n',
    );
    put("apps/x/vite/late.mjs", 'await import(/* lazy */ "@vitest/spy");\nrequire("acorn");\n');
    put("apps/x/lib/deep/index.mjs", 'import { JSDOM } from "jsdom";\nimport "./missing";\n');
    const found = [];
    checkBuildModules(root, "apps/x/vite.config.ts", (message) => found.push(message));
    // Both jsdom forms (plain, and with a comment inside the import) must report.
    const want = [
      "apps/x/lib/deep/index.mjs: imports jsdom, a TEST_ONLY package",
      "apps/x/lib/deep/index.mjs: can't resolve ./missing",
      "apps/x/vite/helper.ts: imports jsdom, a TEST_ONLY package",
      "apps/x/vite/late.mjs: imports @vitest/spy, a TEST_ONLY package",
      "apps/x/vite/late.mjs: imports acorn, a TEST_ONLY package",
    ];
    if (JSON.stringify(found.sort()) !== JSON.stringify(want.sort())) {
      failures.add(`self-test: the module walk reported ${JSON.stringify(found)}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

for (const app of APPS) {
  const dirs = ignorePaths(app).filter((p) => /^(apps|packages)\/[^/]+$/.test(p));
  if (!dirs.includes(`apps/${app}`)) failures.add(`apps/${app}: missing from its ignore line`);
  for (const dir of dirs) checkProgram(dir);
  checked += checkBuildModules(repoRoot, `apps/${app}/vite.config.ts`, (m) => failures.add(m));
}
selfTest();

if (failures.size > 0) {
  console.error(`check:build-test-deps failed (${failures.size}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(
    "\nA site's build must not load a test-only tool, or a bump of that tool would skip a deploy" +
      " it needs. Move the import out of the build, or take the package off TEST_ONLY in" +
      " scripts/netlify-lockfile-scope.mjs.",
  );
  process.exit(1);
}
console.log(
  `check:build-test-deps passed (${checked} build programs and modules; none loads ${TEST_ONLY.length} test-only names).`,
);
