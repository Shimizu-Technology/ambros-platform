// Check literal reads without loading any .env files or printing values.
// Keep the special cases for indirect reads in sync with the helpers below.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFileSync(cwd + file, "utf8");
const checklist = "docs/runbooks/production-launch.md";
const documented = new Set(
  [...read(checklist).matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm)].map((m) => m[1]),
);
const reads = new Map();
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
  cwd,
  encoding: "utf8",
}).split("\0");

for (const file of files) {
  const api =
    /^api\/(?:(?:app|config|lib|db)\/.*\.(?:rb|rake|ya?ml|erb)|bin\/[^/]+|config\.ru|Gemfile|Rakefile)$/.test(
      file,
    );
  const frontend = /^(?:apps\/|packages\/|scripts\/vite-).*\.[cm]?[jt]sx?$/.test(file);
  if (!api && !frontend) continue;
  if (
    /\.(?:test|spec|d)\.|\/__tests__\/|^api\/config\/environments\/(?:test|development)\.rb$/.test(
      file,
    )
  )
    continue;
  const source = read(file).replace(/^\s*(?:#(?!\s*<%)|\/\/).*$/gm, "");
  const collect = (pattern) => {
    for (const [, key] of source.matchAll(pattern)) reads.set(key, file);
  };
  if (api) {
    collect(
      /\b(?:ENV|env)\s*(?:\[|\.(?:fetch|dig|key\?)(?:\s*\(|\s+))\s*["']([A-Z][A-Z0-9_]*)["']/g,
    );
    collect(/\bpositive_int_env\(\s*["']([A-Z][A-Z0-9_]*)["']/g);
    collect(/\b[A-Z_]+_ENV\s*=\s*["']([A-Z][A-Z0-9_]*)["']/g);
    // One-time notification migration expands a variable for each team.
    if (source.includes('env["INQUIRY_ALERT_EMAIL_#{team.upcase}"]')) {
      const teams = source.match(/TEAMS = %w\[([^\]]+)\]/)[1].split(/\s+/);
      for (const team of teams) reads.set("INQUIRY_ALERT_EMAIL_" + team.toUpperCase(), file);
    }
  } else {
    collect(/\benv(?:\??\.|\[\s*["'])([A-Z][A-Z0-9_]*)\b/g);
    collect(/\b(?:Netlify|Deno)\.env\.get\(\s*["']([A-Z][A-Z0-9_]*)["']/g);
  }
}

// Include framework settings supplied by the templates (e.g. SECRET_KEY_BASE).
for (const file of files.filter((f) =>
  /^deploy\/production\/(?:render\.yaml|\w+\/netlify\.toml)$/.test(f),
)) {
  for (const [, key] of read(file).matchAll(
    /^\s*(?:- key: )?([A-Z][A-Z0-9_]+)(?:\s*=|\s*(?:#|$))/gm,
  ))
    reads.set(key, file);
}

const missing = [...reads].filter(([key]) => !documented.has(key));
for (const [key, file] of missing) console.error(`${file}: add a row for ${key} to ${checklist}`);
if (missing.length) process.exit(1);
console.log(`Production checklist covers ${reads.size} environment variables.`);
