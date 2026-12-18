import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Called by scripts/netlify-ignore.sh when the only inputs of a site that changed are the root
 * pnpm-lock.yaml and/or package.json. Answers one question: can this dependency change reach
 * what the site's production build uses?
 *
 *   node scripts/netlify-lockfile-scope.mjs <from> <to> <path>...   (the site's ignore paths)
 *   exit 0: no, the build can skip. Any other exit, or any error: build.
 *
 * A site's build uses the lockfile importers among its paths (its app and workspace packages)
 * plus the root importer ("."), whose packages the build reaches by walking up to the root
 * node_modules (tsc, for one). From each importer it starts at every dependency except the
 * TEST_ONLY tools below, then follows the resolved graph (`snapshots`) to everything they pull
 * in. The site builds if that set of packages, any of their entries, those importer entries,
 * the lockfile's settings, or anything in the root package.json besides a TEST_ONLY dependency
 * changed. Builds compile no test files (each workspace's tsconfig.build.json), and
 * scripts/check-build-test-deps.mjs proves no build loads a TEST_ONLY package.
 */

// Test, lint and audit tools no production build loads. A name ending in "*" is a prefix.
export const TEST_ONLY = [
  "vitest",
  "@vitest/*",
  "@testing-library/*",
  "jsdom",
  "@types/jsdom",
  "@playwright/test",
  "playwright",
  "playwright-core",
  "@axe-core/playwright",
  "axe-core",
  "lighthouse",
  "puppeteer-core",
  "eslint",
  "@eslint/*",
  "eslint-plugin-*",
  "typescript-eslint",
  "globals",
  "prettier",
  "acorn",
];

export function isTestOnly(name) {
  return TEST_ONLY.some((entry) =>
    entry.endsWith("*") ? name.startsWith(entry.slice(0, -1)) : name === entry,
  );
}

const SECTIONS = new Set(["importers", "packages", "snapshots"]);
const DEP_GROUPS = new Set(["dependencies", "devDependencies", "optionalDependencies"]);
const unquote = (text) => text.replace(/^'(.*)'$/, "$1");

// A flow collection ({...} or [...]) whose quotes and brackets all close, ending where it closes.
function validFlow(value) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quote === "'") {
      if (char === "'" && value[i + 1] === "'") i += 1;
      else if (char === "'") quote = null;
    } else if (quote === '"') {
      if (char === "\\") i += 1;
      else if (char === '"') quote = null;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "{" || char === "[") {
      depth += 1;
    } else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth < 0 || (depth === 0 && i !== value.length - 1)) return false;
    }
  }
  return depth === 0 && quote === null;
}

function validScalar(value) {
  if (value.startsWith("{") || value.startsWith("[")) return validFlow(value);
  if (value.startsWith("'")) return /^'(?:[^']|'')*'$/.test(value);
  if (value.startsWith('"')) return /^"(?:[^"\\]|\\.)*"$/.test(value);
  return !/^[&*!|>%@`#,\]}]/.test(value) && !/: |\s#|[{}[\]]$/.test(value);
}

/**
 * Checks one lockfile line is YAML in the shapes pnpm writes: two-space indents, an optional
 * "- " list marker, a plain or quoted key, and a scalar or flow value that closes. Every line is
 * checked before anything is set aside as test-only, so a damaged entry builds every site.
 */
function validLine(line) {
  const indent = line.length - line.trimStart().length;
  if (indent % 2 !== 0 || /[\t\r]/.test(line)) return false;
  let rest = line.slice(indent);
  if (rest.startsWith("- ")) return validScalar(rest.slice(2));
  const key = rest.match(/^(?:'(?:[^']|'')+'|[^\s'"{}[\],#&*!|>%@`:][^:]*|@[^\s:'"]+):/);
  if (!key) return false;
  rest = rest.slice(key[0].length);
  return rest === "" || (rest.startsWith(" ") && validScalar(rest.slice(1)));
}

/**
 * Reads a pnpm v9 lockfile into { header, importers, packages, snapshots }. It knows only the
 * shapes pnpm writes and throws on anything else, so an unexpected file means "build".
 */
export function parseLockfile(text) {
  const lines = text.split("\n");
  if (!/^lockfileVersion: '9\.\d+'$/.test(lines[0] ?? "")) {
    throw new Error(`not a pnpm v9 lockfile (first line: ${JSON.stringify(lines[0])})`);
  }
  const header = [];
  const importers = new Map();
  const packages = new Map();
  const snapshots = new Map();
  let section = null;
  let entry = null; // { body, deps, group, other }: other holds importer lines that aren't deps
  let dep = null; // current importer dependency name

  for (const [index, line] of lines.entries()) {
    const where = `line ${index + 1}`;
    if (line.trim() === "") continue;
    if (!validLine(line))
      throw new Error(`${where}: not a lockfile line: ${line.trim().slice(0, 60)}`);
    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      const key = line.match(/^([A-Za-z]\w*):/)?.[1];
      if (!key) throw new Error(`${where}: unexpected top-level line`);
      section = SECTIONS.has(key) ? key : null;
      if (!section) header.push(line);
      if (section && line !== `${key}:`) throw new Error(`${where}: inline ${key}`);
      entry = null;
      continue;
    }
    if (!section) {
      header.push(line);
      continue;
    }
    if (indent === 2) {
      const match = line.match(/^ {2}('[^']+'|[^\s':][^:]*):( \{\})?$/);
      if (!match) throw new Error(`${where}: unexpected ${section} key`);
      entry = { body: [line], deps: new Map(), group: null, other: [] };
      const map = { importers, packages, snapshots }[section];
      const key = unquote(match[1]);
      if (map.has(key)) throw new Error(`${where}: ${key} listed twice`);
      map.set(key, entry);
      dep = null;
      continue;
    }
    if (!entry) throw new Error(`${where}: indented line outside an entry`);
    entry.body.push(line);
    if (indent === 4) {
      const group = line.match(/^ {4}(\w+):$/)?.[1];
      entry.group = group && DEP_GROUPS.has(group) ? group : null;
      if (!entry.group) entry.other.push(line);
      continue;
    }
    if (!entry.group) {
      entry.other.push(line);
      continue;
    }
    if (section === "importers") {
      if (indent === 6) {
        const name = line.match(/^ {6}('[^']+'|[^\s':]+):$/)?.[1];
        if (!name) throw new Error(`${where}: unexpected importer dependency`);
        dep = unquote(name);
        entry.deps.set(dep, { group: entry.group, specifier: null, version: null });
      } else if (indent === 8 && dep) {
        const field = line.match(/^ {8}(specifier|version): (.+)$/);
        if (!field) throw new Error(`${where}: unexpected importer dependency field`);
        entry.deps.get(dep)[field[1]] = field[2];
      } else {
        throw new Error(`${where}: unexpected importer line`);
      }
    } else if (section === "snapshots") {
      const match = indent === 6 && line.match(/^ {6}('[^']+'|[^\s':]+): (.+)$/);
      if (!match) throw new Error(`${where}: unexpected snapshot dependency`);
      entry.deps.set(unquote(match[1]), match[2]);
    }
  }
  for (const [key, importer] of importers) {
    for (const [name, value] of importer.deps) {
      if (!value.specifier || !value.version)
        throw new Error(`importer ${key}: ${name} is partial`);
    }
  }
  if (!importers.has(".")) throw new Error("no root importer");
  return { header: header.join("\n"), importers, packages, snapshots };
}

// The snapshot a dependency points to: "name@version", or the version itself for an alias
// ("string-width-cjs: string-width@4.2.3"). Workspace links aren't packages.
function snapshotKey(lock, name, version) {
  if (version.startsWith("link:")) return null;
  for (const key of [`${name}@${version}`, version]) if (lock.snapshots.has(key)) return key;
  throw new Error(`${name}@${version} has no snapshot`);
}

// The parts of one lockfile a site's build depends on, as comparable text.
function buildView(lock, importerKeys) {
  const view = new Map([["header", lock.header]]);
  const queue = [];
  for (const key of importerKeys) {
    const importer = lock.importers.get(key);
    const kept = [...(importer?.deps ?? new Map())].filter(([name]) => !isTestOnly(name));
    view.set(`importer ${key}`, importer ? JSON.stringify([kept, importer.other]) : "(missing)");
    for (const [name, { version }] of kept) queue.push(snapshotKey(lock, name, version));
  }
  const seen = new Set();
  while (queue.length > 0) {
    const key = queue.pop();
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    const snapshot = lock.snapshots.get(key);
    const base = key.replace(/\(.*$/, "");
    const meta = lock.packages.get(base);
    if (!meta) throw new Error(`${base} has no packages entry`);
    view.set(`package ${key}`, `${meta.body.join("\n")}\n${snapshot.body.join("\n")}`);
    for (const [name, version] of snapshot.deps) queue.push(snapshotKey(lock, name, version));
  }
  return view;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  }
  return value;
}

// The root package.json without its TEST_ONLY dependencies.
function manifestView(text) {
  const manifest = JSON.parse(text);
  if (!manifest || typeof manifest !== "object") throw new Error("package.json is not an object");
  for (const group of DEP_GROUPS) {
    if (!manifest[group]) continue;
    manifest[group] = Object.fromEntries(
      Object.entries(manifest[group]).filter(([name]) => !isTestOnly(name)),
    );
  }
  return JSON.stringify(canonical(manifest));
}

/**
 * from/to: { lock, manifest } texts of pnpm-lock.yaml and package.json at each commit.
 * Returns { build: boolean, reason }. Throws when it can't tell (the caller then builds).
 */
export function decide(from, to, paths) {
  if (manifestView(from.manifest) !== manifestView(to.manifest)) {
    return { build: true, reason: "root package.json changed beyond test-only tools" };
  }
  const before = parseLockfile(from.lock);
  const after = parseLockfile(to.lock);
  const importerKeys = [
    ".",
    ...paths.filter((p) => p !== "." && (before.importers.has(p) || after.importers.has(p))),
  ];
  if (!importerKeys.some((key) => key.startsWith("apps/"))) {
    throw new Error(`no app importer among: ${paths.join(" ")}`);
  }
  const a = buildView(before, importerKeys);
  const b = buildView(after, importerKeys);
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
  if (changed.length > 0) {
    const shown = changed.slice(0, 8).join(", ");
    return { build: true, reason: `the build's dependencies changed: ${shown}` };
  }
  return {
    build: false,
    reason: `no change reaches ${importerKeys.join(", ")} (test-only tools aside)`,
  };
}

function main([fromRef, toRef, ...paths]) {
  if (!fromRef || !toRef || paths.length === 0) throw new Error("usage: <from> <to> <path>...");
  const show = (ref, file) =>
    execFileSync("git", ["show", `${ref}:${file}`], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  const at = (ref) => ({ lock: show(ref, "pnpm-lock.yaml"), manifest: show(ref, "package.json") });
  return decide(at(fromRef), at(toRef), paths);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const { build, reason } = main(process.argv.slice(2));
    console.log(`netlify-lockfile-scope: ${build ? "build" : "skip"} (${reason})`);
    process.exit(build ? 1 : 0);
  } catch (error) {
    console.log(`netlify-lockfile-scope: build (can't tell: ${error.message})`);
    process.exit(1);
  }
}
