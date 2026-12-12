import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(__dirname, "..");

function parseRootArg(argv) {
  const idx = argv.indexOf("--root");
  if (idx === -1) return defaultRoot;
  const target = argv[idx + 1];
  if (!target) {
    console.error("::error::Missing directory argument after --root.");
    process.exit(1);
  }
  return path.resolve(process.cwd(), target);
}

const repoRoot = parseRootArg(process.argv.slice(2));

const FORBIDDEN_FILE_PATTERNS = [
  /(^|\/)\.env(\..+)?$/i,
  /(^|\/)master\.key$/i,
  /\.pem$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /(^|\/)config\/credentials\/.*\.key$/i,
];

const ALLOWED_ENV_FILES = new Set([".env.example"]);

const FORBIDDEN_MEDIA_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".gif",
  ".heic",
  ".mp4",
  ".mov",
  ".pdf",
  ".docx",
  ".doc",
]);

const MAX_ICON_BYTES = 25 * 1024;
const TINY_ICON_BASENAME_PATTERN = /^(favicon|icon|apple-touch-icon).*\.(png|ico)$/i;
const MAX_NEUTRAL_OG_CARD_BYTES = 50 * 1024;
// Narrow allowlist for neutral, typographic Open Graph card PNGs (zero alcohol/tobacco/client
// photography). p1.17 removed the Ambros 21+ card along with the age gate; p2.01 adds Current
// Guam's default "21+ · Enjoy responsibly" card (teal, Oswald type only). A9 adds the Ambros
// card: the original crest vector and type on paper (scripts/render-ambros-brand-images.mjs).
const ALLOWED_NEUTRAL_OG_PNG_PATHS = new Set([
  "apps/current/public/og-default.png",
  "apps/ambros/public/og-card.png",
]);

const RESERVED_DEMO_PHONE_REGEX = /555[-.\s]?01\d\d/;
const PRIVATE_EMAIL_REGEX =
  /[a-zA-Z0-9._%+-]+@(gmail\.com|googlemail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com|me\.com|live\.com|proton\.me|protonmail\.com)\b/i;

const PRIVATE_EMAIL_ALLOWLIST_PATHS = new Set([
  "api/spec/services/platform_mode_spec.rb",
  "scripts/check-public-hygiene.mjs",
]);

function getTrackedAndUnignoredFiles(rootDir) {
  const output = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: rootDir,
    encoding: "utf8",
  });
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

const denylistRaw = process.env.PUBLIC_HYGIENE_DENYLIST;
const denylistRequired = process.env.PUBLIC_HYGIENE_DENYLIST_CHECK === "true";

let denylistPatterns = [];
if (denylistRaw && denylistRaw.trim().length > 0) {
  denylistPatterns = denylistRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.toLowerCase());
} else if (denylistRequired) {
  console.error(
    "::error::PUBLIC_HYGIENE_DENYLIST secret is required for maintainer hygiene checks but is empty or unset.",
  );
  process.exit(1);
}

const failures = [];
const files = getTrackedAndUnignoredFiles(repoRoot);

for (const relPath of files) {
  const fullPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    continue;
  }

  const baseName = path.basename(relPath);
  const ext = path.extname(relPath).toLowerCase();

  // 1. Forbid secret/env/key files
  if (!ALLOWED_ENV_FILES.has(baseName)) {
    for (const pattern of FORBIDDEN_FILE_PATTERNS) {
      if (pattern.test(relPath)) {
        failures.push(`Forbidden secret/env file present: ${relPath}`);
      }
    }
  }

  // 2. Forbid committed image/media/document binary assets in apps/ and api/
  if (
    (relPath.startsWith("apps/") || relPath.startsWith("api/")) &&
    FORBIDDEN_MEDIA_EXTENSIONS.has(ext)
  ) {
    const size = fs.statSync(fullPath).size;
    const isTinyAppIcon = TINY_ICON_BASENAME_PATTERN.test(baseName) && size <= MAX_ICON_BYTES;
    const isAllowedNeutralOgCard =
      ALLOWED_NEUTRAL_OG_PNG_PATHS.has(relPath) && size <= MAX_NEUTRAL_OG_CARD_BYTES;
    if (!isTinyAppIcon && !isAllowedNeutralOgCard) {
      failures.push(`Forbidden committed media/binary asset in public repo: ${relPath}`);
    }
  }

  // 3. Single-pass text content checks (skip binary media and lockfiles for structural checks)
  if (FORBIDDEN_MEDIA_EXTENSIONS.has(ext)) {
    continue;
  }

  const content = fs.readFileSync(fullPath, "utf8");
  const isLockfile = relPath === "pnpm-lock.yaml" || relPath === "api/Gemfile.lock";

  if (!isLockfile) {
    if (RESERVED_DEMO_PHONE_REGEX.test(content)) {
      failures.push(`Hardcoded reserved demo phone pattern (555-01xx) found in: ${relPath}`);
    }

    if (!PRIVATE_EMAIL_ALLOWLIST_PATHS.has(relPath) && PRIVATE_EMAIL_REGEX.test(content)) {
      failures.push(`Private/consumer email domain found in: ${relPath}`);
    }
  }

  // 4. Maintainer-only denylist scan (loaded from CI secret; NEVER echoed to logs)
  if (denylistPatterns.length > 0) {
    const contentLower = content.toLowerCase();
    for (const pattern of denylistPatterns) {
      if (contentLower.includes(pattern)) {
        failures.push(`Matched protected maintainer denylist pattern in: ${relPath}`);
        break;
      }
    }
  }
}

if (failures.length > 0) {
  console.error("Public repository hygiene check failed:");
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(`Public hygiene check passed (${files.length} files scanned).`);
