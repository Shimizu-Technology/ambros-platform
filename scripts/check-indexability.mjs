import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertIndexabilityGuard } from "./vite-indexability-plugin.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const APPS = [
  {
    name: "apps/ambros",
    forceNoIndex: false,
    previewHost: "https://ambros.shimizu-technology.com",
  },
  {
    name: "apps/current",
    forceNoIndex: false,
    previewHost: "https://current.shimizu-technology.com",
  },
  {
    name: "apps/admin",
    forceNoIndex: true,
    previewHost: "https://admin-ambros.shimizu-technology.com",
  },
];

const failures = [];

function check(condition, message) {
  if (!condition) {
    failures.push(message);
  }
}

for (const app of APPS) {
  const appDir = path.join(repoRoot, app.name);
  const distDir = path.join(appDir, "dist");

  // 0. The admin Playwright harness (apps/admin/e2e-harness.html, a synthetic in-memory API) is
  // dev-server only and must never ship in a build.
  if (app.name === "apps/admin") {
    check(
      !fs.existsSync(path.join(distDir, "e2e-harness.html")),
      `${app.name}: dist/e2e-harness.html must not be built (dev-server test harness only)`,
    );
  }

  // 1. Verify preview build artifacts enforce four-layer noindex protection
  const indexHtmlPath = path.join(distDir, "index.html");
  check(
    fs.existsSync(indexHtmlPath),
    `${app.name}: missing dist/index.html (run pnpm build first)`,
  );
  if (fs.existsSync(indexHtmlPath)) {
    const html = fs.readFileSync(indexHtmlPath, "utf8");
    check(
      /<meta\s+name=["']robots["']\s+content=["']noindex,nofollow["']/i.test(html),
      `${app.name}: dist/index.html missing <meta name="robots" content="noindex,nofollow">`,
    );
  }

  const robotsPath = path.join(distDir, "robots.txt");
  check(fs.existsSync(robotsPath), `${app.name}: missing dist/robots.txt`);
  if (fs.existsSync(robotsPath)) {
    const robots = fs.readFileSync(robotsPath, "utf8");
    check(
      robots.includes("User-agent: *") && robots.includes("Disallow: /"),
      `${app.name}: dist/robots.txt must disallow all crawlers on preview builds`,
    );
  }

  const headersPath = path.join(distDir, "_headers");
  check(fs.existsSync(headersPath), `${app.name}: missing dist/_headers`);
  if (fs.existsSync(headersPath)) {
    const headers = fs.readFileSync(headersPath, "utf8");
    check(
      headers.includes("X-Robots-Tag: noindex, nofollow, noarchive"),
      `${app.name}: dist/_headers missing X-Robots-Tag: noindex, nofollow, noarchive`,
    );
    check(
      headers.includes("Permissions-Policy: camera=()"),
      `${app.name}: dist/_headers missing Permissions-Policy: camera=()`,
    );
  }

  const netlifyTomlPath = path.join(appDir, "netlify.toml");
  check(fs.existsSync(netlifyTomlPath), `${app.name}: missing netlify.toml`);
  if (fs.existsSync(netlifyTomlPath)) {
    const netlifyToml = fs.readFileSync(netlifyTomlPath, "utf8");
    check(
      netlifyToml.includes('SITE_INDEXABLE = "false"'),
      `${app.name}: netlify.toml must set SITE_INDEXABLE = "false"`,
    );
    check(
      netlifyToml.includes('X-Robots-Tag = "noindex, nofollow, noarchive"'),
      `${app.name}: netlify.toml missing X-Robots-Tag header`,
    );
    check(
      netlifyToml.includes('Permissions-Policy = "camera=()"'),
      `${app.name}: netlify.toml missing Permissions-Policy: camera=()`,
    );
  }

  // 2. Verify build-time guard FAILS if SITE_INDEXABLE=true targets a shimizu-technology.com host
  let threwOnPreview = false;
  try {
    assertIndexabilityGuard({
      appName: app.name,
      forceNoIndex: app.forceNoIndex,
      env: { SITE_INDEXABLE: "true", SITE_URL: app.previewHost },
    });
  } catch {
    threwOnPreview = true;
  }
  check(
    threwOnPreview,
    `${app.name}: guard MUST fail when SITE_INDEXABLE=true targets ${app.previewHost}`,
  );
}

// 3. Verify apps/admin refuses SITE_INDEXABLE=true even on a non-preview domain
let adminThrew = false;
try {
  assertIndexabilityGuard({
    appName: "apps/admin",
    forceNoIndex: true,
    env: { SITE_INDEXABLE: "true", SITE_URL: "https://admin.ambrosguam.com" },
  });
} catch {
  adminThrew = true;
}
check(adminThrew, "apps/admin: guard MUST fail when SITE_INDEXABLE=true on any host");

// 4. Verify public apps allow SITE_INDEXABLE=true on a production domain
const prodResult = assertIndexabilityGuard({
  appName: "apps/ambros",
  forceNoIndex: false,
  env: { SITE_INDEXABLE: "true", SITE_URL: "https://ambrosguam.com" },
});
check(
  prodResult.isIndexable === true,
  "apps/ambros: guard should allow SITE_INDEXABLE=true on https://ambrosguam.com",
);

if (failures.length > 0) {
  console.error("Indexability check failed:");
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  "Indexability check passed for all 3 apps (preview noindex + fail-closed guard verified).",
);
