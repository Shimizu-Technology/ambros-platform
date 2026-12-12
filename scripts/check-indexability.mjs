import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyRobotsMeta,
  assertIndexabilityGuard,
  renderHeadersFile,
  renderRobotsTxt,
} from "./vite-indexability-plugin.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const APPS = [
  {
    name: "apps/ambros",
    forceNoIndex: false,
    productionOnly: true,
    // The X-Robots-Tag comes only from the build's dist/_headers, so production can drop it.
    tomlRobotsHeader: false,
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
    if (app.tomlRobotsHeader === false) {
      check(
        !/^\s*X-Robots-Tag\s*=/im.test(netlifyToml),
        `${app.name}: netlify.toml must not hard-code X-Robots-Tag (it would block production; dist/_headers carries it)`,
      );
    } else {
      check(
        netlifyToml.includes('X-Robots-Tag = "noindex, nofollow, noarchive"'),
        `${app.name}: netlify.toml missing X-Robots-Tag header`,
      );
    }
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
      productionOnly: app.productionOnly,
      env: { SITE_INDEXABLE: "true", PLATFORM_MODE: "production", SITE_URL: app.previewHost },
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

// 5. apps/ambros: the switch stays off unless the whole production configuration is set.
const AMBROS_PRODUCTION_ENV = {
  SITE_INDEXABLE: "true",
  PLATFORM_MODE: "production",
  SITE_URL: "https://ambrosguam.com",
};
check(
  assertIndexabilityGuard({
    appName: "apps/ambros",
    productionOnly: true,
    env: AMBROS_PRODUCTION_ENV,
  }).isIndexable === true,
  "apps/ambros: guard should allow indexing with the full production configuration",
);
for (const [label, env] of [
  ["PLATFORM_MODE=preview", { ...AMBROS_PRODUCTION_ENV, PLATFORM_MODE: "preview" }],
  ["no SITE_URL", { SITE_INDEXABLE: "true", PLATFORM_MODE: "production" }],
  [
    "a preview deploy URL",
    { ...AMBROS_PRODUCTION_ENV, URL: "https://ambros.shimizu-technology.com" },
  ],
]) {
  let threw = false;
  try {
    assertIndexabilityGuard({ appName: "apps/ambros", productionOnly: true, env });
  } catch {
    threw = true;
  }
  check(threw, `apps/ambros: guard MUST fail when SITE_INDEXABLE=true with ${label}`);
}
check(
  assertIndexabilityGuard({
    appName: "apps/ambros",
    productionOnly: true,
    env: { ...AMBROS_PRODUCTION_ENV, SITE_INDEXABLE: "false" },
  }).isIndexable === false,
  "apps/ambros: SITE_INDEXABLE=false must stay off even with a production configuration",
);

// 6. Both shapes of the three signals (meta robots, X-Robots-Tag, robots.txt).
const SITEMAP_URL = "https://ambrosguam.com/sitemap.xml";
const sampleHtml = '<head><meta name="robots" content="noindex,nofollow" /></head>';
check(
  !/<meta\s+name=["']robots["']/i.test(applyRobotsMeta(sampleHtml, true)),
  "indexable shape: robots meta must be removed",
);
check(
  /content="noindex,nofollow"/.test(applyRobotsMeta("<head></head>", false)),
  "noindex shape: robots meta must be added when missing",
);
check(
  !renderHeadersFile({ isIndexable: true }).includes("X-Robots-Tag"),
  "indexable shape: _headers must not carry X-Robots-Tag",
);
check(
  renderHeadersFile({ isIndexable: false }).includes("X-Robots-Tag: noindex, nofollow, noarchive"),
  "noindex shape: _headers must carry X-Robots-Tag",
);
const indexableRobots = renderRobotsTxt({ isIndexable: true, sitemapUrl: SITEMAP_URL });
check(
  indexableRobots.includes("Allow: /") &&
    !indexableRobots.includes("Disallow") &&
    indexableRobots.includes(`Sitemap: ${SITEMAP_URL}`),
  "indexable shape: robots.txt must Allow and list the sitemap",
);
const noIndexRobots = renderRobotsTxt({ isIndexable: false, sitemapUrl: SITEMAP_URL });
check(
  noIndexRobots.includes("Disallow: /") && !noIndexRobots.includes("Sitemap:"),
  "noindex shape: robots.txt must Disallow everything and list no sitemap",
);

// 7. apps/ambros preview build: sitemap, route shells (each noindex, with its own canonical) and
// the 404 shell without one.
const ambrosDist = path.join(repoRoot, "apps/ambros/dist");
const sitemapPath = path.join(ambrosDist, "sitemap.xml");
check(fs.existsSync(sitemapPath), "apps/ambros: missing dist/sitemap.xml");
if (fs.existsSync(sitemapPath)) {
  const sitemap = fs.readFileSync(sitemapPath, "utf8");
  check(
    sitemap.includes("<urlset") && /<loc>https:\/\/[^<]+\/about<\/loc>/.test(sitemap),
    "apps/ambros: dist/sitemap.xml must list the fixed routes as absolute URLs",
  );
  check(
    !sitemap.includes("/brands/tobacco"),
    "apps/ambros: dist/sitemap.xml must leave out the tobacco division",
  );
}
for (const shell of ["about", "careers", "contact", "brand", "hub"]) {
  const shellPath = path.join(ambrosDist, "shells", `${shell}.html`);
  check(fs.existsSync(shellPath), `apps/ambros: missing dist/shells/${shell}.html`);
  if (!fs.existsSync(shellPath)) continue;
  const html = fs.readFileSync(shellPath, "utf8");
  check(
    /<meta\s+name=["']robots["']\s+content=["']noindex,nofollow["']/i.test(html),
    `apps/ambros: dist/shells/${shell}.html missing the noindex robots meta`,
  );
  const isDynamic = shell === "brand" || shell === "hub";
  check(
    isDynamic
      ? !/rel="canonical"/.test(html)
      : new RegExp(`<link rel="canonical" href="https://[^"]+/${shell}"`).test(html),
    `apps/ambros: dist/shells/${shell}.html canonical link is wrong`,
  );
}
const appShellPath = path.join(ambrosDist, "app-shell.html");
if (fs.existsSync(appShellPath)) {
  check(
    !/rel="canonical"/.test(fs.readFileSync(appShellPath, "utf8")),
    "apps/ambros: dist/app-shell.html (the 404 shell) must not carry a canonical link",
  );
}

if (failures.length > 0) {
  console.error("Indexability check failed:");
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  "Indexability check passed for all 3 apps (preview noindex, fail-closed guard, both switch shapes and the Ambros sitemap verified).",
);
