import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_ONLY, isTestOnly } from "./netlify-lockfile-scope.mjs";

/**
 * Proves what scripts/netlify-lockfile-scope.mjs assumes: no site's production build loads a
 * TEST_ONLY package, so a bump of one can skip the Netlify deploy. For each app and each
 * workspace package its Netlify ignore line lists:
 *  - the build script type-checks tsconfig.build.json, never the full tsconfig.json;
 *  - that tsc program holds no *.test.ts(x) file and no file from a TEST_ONLY package (tsc
 *    --listFilesOnly, so imports, type references and auto-included @types all count);
 *  - the vite config and the scripts/ files it loads import no TEST_ONLY package.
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

// Bare imports of a module and of the scripts/ files it loads by relative path.
function checkBuildModules(file, seen = new Set()) {
  if (seen.has(file)) return;
  seen.add(file);
  const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
  for (const [, spec] of source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
    if (spec.startsWith(".")) {
      const target = path.relative(repoRoot, path.resolve(repoRoot, path.dirname(file), spec));
      if (target.startsWith("scripts/") && fs.existsSync(path.join(repoRoot, target))) {
        checkBuildModules(target, seen);
      }
      continue;
    }
    const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    if (isTestOnly(name)) failures.add(`${file}: imports ${spec}, a TEST_ONLY package`);
  }
  checked += 1;
}

for (const app of APPS) {
  const dirs = ignorePaths(app).filter((p) => /^(apps|packages)\/[^/]+$/.test(p));
  if (!dirs.includes(`apps/${app}`)) failures.add(`apps/${app}: missing from its ignore line`);
  for (const dir of dirs) checkProgram(dir);
  checkBuildModules(`apps/${app}/vite.config.ts`);
}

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
