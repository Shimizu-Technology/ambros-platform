import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertIndexabilityGuard } from "./vite-indexability-plugin.mjs";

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
    // The Scan tab's in-app QR camera (after a tap); every other app blocks the camera.
    camera: "camera=(self)",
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
  const camera = app.camera ?? "camera=()";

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
      headers.includes(`Permissions-Policy: ${camera}\n`),
      `${app.name}: dist/_headers missing Permissions-Policy: ${camera}`,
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
      netlifyToml.includes(`Permissions-Policy = "${camera}"`),
      `${app.name}: netlify.toml missing Permissions-Policy: ${camera}`,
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

// 5. apps/ambros guard: the switch stays off unless the whole production configuration is set.
const AMBROS_PRODUCTION_ENV = {
  SITE_INDEXABLE: "true",
  PLATFORM_MODE: "production",
  SITE_URL: "https://ambrosguam.com",
};
const ambrosGuard = (env) =>
  assertIndexabilityGuard({ appName: "apps/ambros", productionOnly: true, env });
const ambrosGuardThrows = (env) => {
  try {
    ambrosGuard(env);
    return false;
  } catch {
    return true;
  }
};

check(
  ambrosGuard(AMBROS_PRODUCTION_ENV).isIndexable === true &&
    ambrosGuard({ ...AMBROS_PRODUCTION_ENV, CONTEXT: "production" }).isIndexable === true,
  "apps/ambros: guard should allow indexing with the full production configuration",
);
for (const [label, env] of [
  ["PLATFORM_MODE=preview", { ...AMBROS_PRODUCTION_ENV, PLATFORM_MODE: "preview" }],
  ["no SITE_URL", { SITE_INDEXABLE: "true", PLATFORM_MODE: "production" }],
  [
    "a preview deploy URL",
    { ...AMBROS_PRODUCTION_ENV, URL: "https://ambros.shimizu-technology.com" },
  ],
  ["a SITE_URL path", { ...AMBROS_PRODUCTION_ENV, SITE_URL: "https://ambrosguam.com/en" }],
  ["a SITE_URL trailing slash", { ...AMBROS_PRODUCTION_ENV, SITE_URL: "https://ambrosguam.com/" }],
  ["an http SITE_URL", { ...AMBROS_PRODUCTION_ENV, SITE_URL: "http://ambrosguam.com" }],
  ["a netlify.app SITE_URL", { ...AMBROS_PRODUCTION_ENV, SITE_URL: "https://ambros.netlify.app" }],
  ["a look-alike host", { ...AMBROS_PRODUCTION_ENV, SITE_URL: "https://ambrosguam.com.evil.test" }],
]) {
  check(
    ambrosGuardThrows(env),
    `apps/ambros: guard MUST fail when SITE_INDEXABLE=true with ${label}`,
  );
}
check(
  ambrosGuardThrows({ SITE_INDEXABLE: "false", SITE_URL: "https://ambrosguam.com/en" }),
  "apps/ambros: a malformed SITE_URL MUST fail even while indexing is off",
);
for (const context of ["deploy-preview", "branch-deploy", "dev"]) {
  const result = ambrosGuard({
    ...AMBROS_PRODUCTION_ENV,
    CONTEXT: context,
    DEPLOY_PRIME_URL: `https://${context}--ambros-prod.netlify.app`,
  });
  check(
    result.isIndexable === false && result.siteUrl === "https://ambrosguam.com",
    `apps/ambros: Netlify CONTEXT=${context} MUST build noindex, even on the production site`,
  );
}
check(
  ambrosGuard({ ...AMBROS_PRODUCTION_ENV, SITE_INDEXABLE: "false" }).isIndexable === false,
  "apps/ambros: SITE_INDEXABLE=false must stay off even with a production configuration",
);

// 6. apps/ambros real builds of each shape, asserted on the output: the robots meta in every
// page, X-Robots-Tag in _headers, robots.txt, the canonical, sitemap, og:image and JSON-LD hosts.
const HERMETIC_ENV = {
  VITE_API_BASE_URL: "https://api.ambros-check.invalid",
  // A production build needs the private upload bucket's origin for its CSP (apps/ambros/csp.ts).
  AMBROS_UPLOAD_ORIGIN: "https://uploads.ambros-check.invalid",
  AMBROS_SITEMAP_SKIP_API: "1",
};
const BUILD_ENV_KEYS_TO_CLEAR = [
  "SITE_INDEXABLE",
  "SITE_URL",
  "PLATFORM_MODE",
  "VITE_PLATFORM_MODE",
  "CONTEXT",
  "URL",
  "DEPLOY_PRIME_URL",
  "DEPLOY_URL",
  "VITE_SITE_URL",
  "AMBROS_PRERENDER_SITE_SETTINGS_FILE",
];
const buildsDir = fs.mkdtempSync(path.join(os.tmpdir(), "ambros-indexability-"));

function buildAmbros(name, env) {
  const outDir = path.join(buildsDir, name);
  const baseEnv = { ...process.env };
  for (const key of BUILD_ENV_KEYS_TO_CLEAR) delete baseEnv[key];
  const result = spawnSync(
    "pnpm",
    ["--filter", "@ambros/web", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
    { cwd: repoRoot, env: { ...baseEnv, ...HERMETIC_ENV, ...env }, encoding: "utf8" },
  );
  return { ok: result.status === 0, outDir, output: `${result.stdout}${result.stderr}` };
}

function headerBlocks(headers) {
  const blocks = new Map();
  for (const chunk of headers.split(/\n\s*\n/)) {
    const [pathLine, ...rest] = chunk.split("\n");
    if (pathLine?.trim()) blocks.set(pathLine.trim(), rest.join("\n"));
  }
  return blocks;
}

function assertAmbrosShape(label, outDir, { indexable, origin }) {
  const read = (file) => fs.readFileSync(path.join(outDir, file), "utf8");
  const htmlFiles = [
    "index.html",
    "app-shell.html",
    ...fs.readdirSync(path.join(outDir, "shells")).map((f) => `shells/${f}`),
  ];
  for (const file of htmlFiles) {
    const html = read(file);
    const hasNoindexMeta = /<meta\s+name="robots"\s+content="noindex,nofollow"/.test(html);
    const alwaysNoindex = file === "shells/tobacco.html";
    check(
      hasNoindexMeta === (!indexable || alwaysNoindex),
      `${label}: ${file} robots meta should be ${!indexable || alwaysNoindex ? "noindex" : "absent"}`,
    );
    check(
      html.includes(`<meta property="og:image" content="${origin}/og-card.png" />`),
      `${label}: ${file} og:image should be ${origin}/og-card.png`,
    );
    check(
      html.includes(`"url": "${origin}/"`),
      `${label}: ${file} JSON-LD url should be ${origin}/`,
    );
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1] ?? null;
    const expectedCanonical =
      file === "index.html"
        ? `${origin}/`
        : /^shells\/(about|brands|oceania|careers|community|events|contact|privacy|terms)\.html$/.test(
              file,
            )
          ? `${origin}/${file.slice(7, -5)}`
          : null;
    check(
      canonical === expectedCanonical,
      `${label}: ${file} canonical should be ${expectedCanonical ?? "absent"}, got ${canonical}`,
    );
  }

  const blocks = headerBlocks(read("_headers"));
  check(
    /X-Robots-Tag: noindex/.test(blocks.get("/*") ?? "") === !indexable,
    `${label}: _headers /* X-Robots-Tag should be ${indexable ? "absent" : "present"}`,
  );
  for (const noindexPath of ["/brands/tobacco", "/shells/*", "/app-shell.html"]) {
    check(
      /X-Robots-Tag: noindex/.test(blocks.get(noindexPath) ?? ""),
      `${label}: _headers must always noindex ${noindexPath}`,
    );
  }
  check(
    /Content-Security-Policy:/.test(blocks.get("/*") ?? ""),
    `${label}: _headers /* lost its CSP line`,
  );

  const robots = read("robots.txt");
  check(
    indexable
      ? robots === `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`
      : robots === "User-agent: *\nDisallow: /\n",
    `${label}: robots.txt has the wrong shape:\n${robots}`,
  );

  const locs = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check(locs.length > 10, `${label}: sitemap.xml lists too few URLs (${locs.length})`);
  check(
    locs.every((loc) => loc.startsWith(`${origin}/`)),
    `${label}: every sitemap URL should be on ${origin}`,
  );
  check(
    !locs.some((loc) => loc.includes("tobacco")),
    `${label}: sitemap.xml must leave out tobacco`,
  );
}

const ambrosBuilds = [
  {
    label: "apps/ambros preview build",
    env: {
      SITE_INDEXABLE: "false",
      PLATFORM_MODE: "preview",
      SITE_URL: "https://ambros.shimizu-technology.com",
      VITE_MEDIA_BASE_URL: "https://media.ambros-check.invalid",
    },
    shape: { indexable: false, origin: "https://ambros.shimizu-technology.com" },
  },
  {
    label: "apps/ambros production build",
    env: {
      ...AMBROS_PRODUCTION_ENV,
      CONTEXT: "production",
      VITE_MEDIA_BASE_URL: "https://media.ambros-check.invalid",
    },
    shape: { indexable: true, origin: "https://ambrosguam.com" },
  },
  {
    label: "apps/ambros deploy preview of the production site",
    env: {
      ...AMBROS_PRODUCTION_ENV,
      CONTEXT: "deploy-preview",
      DEPLOY_PRIME_URL: "https://deploy-preview-1--ambros-prod.netlify.app",
      VITE_MEDIA_BASE_URL: "https://media.ambros-check.invalid",
    },
    shape: { indexable: false, origin: "https://ambrosguam.com" },
  },
];
for (const [index, build] of ambrosBuilds.entries()) {
  const result = buildAmbros(`shape-${index}`, build.env);
  check(result.ok, `${build.label} failed:\n${result.output.slice(-1500)}`);
  if (result.ok) assertAmbrosShape(build.label, result.outDir, build.shape);
}
for (const [label, siteUrl] of [
  ["a SITE_URL with a path", "https://ambrosguam.com/en"],
  ["a netlify.app SITE_URL", "https://ambros-prod.netlify.app"],
]) {
  const result = buildAmbros("must-fail", {
    ...AMBROS_PRODUCTION_ENV,
    SITE_URL: siteUrl,
    VITE_MEDIA_BASE_URL: "https://media.ambros-check.invalid",
  });
  check(
    !result.ok && result.output.includes("[indexability-guard]"),
    `apps/ambros: an indexable build with ${label} MUST fail loudly`,
  );
}
fs.rmSync(buildsDir, { recursive: true, force: true });

if (failures.length > 0) {
  console.error("Indexability check failed:");
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  "Indexability check passed for all 3 apps (preview noindex and fail-closed guard; Ambros preview, production and deploy-preview builds verified).",
);
