import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
// The admin's own key decoder (Node strips its types), so the check and the build can't drift.
import { clerkFrontendApiOrigin } from "../apps/admin/csp.ts";
import { parseCsp } from "./check-current-csp.mjs";
import {
  collectHtmlFiles,
  collectInlineScriptHashes,
  sentryIngestOrigin,
  verifySentryConnectSrc,
} from "./vite-csp-plugin.mjs";

/**
 * apps/admin CSP gate (D-28). The staff console approves, sends and adjusts points, so it must not
 * be framed, and a script injected into it must have nowhere to load from or send to. dist/_headers
 * must carry X-Frame-Options: DENY and a CSP where:
 *  - frame-ancestors 'none', object-src 'none', base-uri 'self', form-action 'self';
 *  - script-src is 'self', the exact inline-script hashes, Clerk (Frontend API and Clerk Protect) and
 *    Turnstile only;
 *  - connect-src is 'self', the API, Clerk, the upload bucket, Turnstile and (with a DSN) Sentry only;
 *  - img-src is 'self', data:, blob:, img.clerk.com and the media origins only;
 *  - no directive allows `*`, `https:` or `http:`.
 *
 * It checks the admin build already in apps/admin/dist against the env it was built with, then
 * builds twice more in temp folders: a production build with a Clerk key, a Sentry DSN and an
 * upload origin (checked the same way), then production builds that must fail: no upload origin,
 * no API base (no localhost fallback), a test Clerk key, and a malformed Clerk key (that one in a
 * preview build too). Self-checks prove each rule fails on a tampered copy.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const TURNSTILE = "https://challenges.cloudflare.com";
const CLERK_IMAGES = "https://img.clerk.com";
const CLERK_PROTECT = "https://cdn.protect.clerk.com";
const CLERK_PROTECT_PROBES = "https://*.client.protect.clerk.com:*";
const PREVIEW_MEDIA = "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";
const PREVIEW_UPLOAD = "https://ambros-private-preview.s3.ap-southeast-1.amazonaws.com";
const WILDCARDS = ["*", "https:", "http:"];
const FORBIDDEN_SCRIPT_TOKENS = [
  "'unsafe-inline'",
  "'unsafe-eval'",
  ...WILDCARDS,
  "data:",
  "blob:",
];

const originOf = (value) => {
  try {
    return value ? new URL(value.trim()).origin : null;
  } catch {
    return null;
  }
};

/** What a build made with `env` must allow, from the same env names as apps/admin/csp.ts. */
export function expectedFromEnv(env) {
  return {
    api: originOf(env.VITE_API_BASE_URL) ?? "http://localhost:3000",
    clerk: clerkFrontendApiOrigin(env.VITE_CLERK_PUBLISHABLE_KEY),
    upload: originOf(env.ADMIN_UPLOAD_ORIGIN) ?? PREVIEW_UPLOAD,
    media: [
      originOf(env.VITE_CURRENT_MEDIA_BASE_URL) ?? PREVIEW_MEDIA,
      originOf(env.MEDIA_CDN_BASE_URL),
    ],
    sentryDsn: env.VITE_SENTRY_DSN ?? null,
  };
}

export function verifyAdminCsp(dir, expected) {
  const errors = [];
  const headersPath = path.join(dir, "_headers");
  const headers = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, "utf8") : "";
  const csp = parseCsp(headers);
  if (!/^\s*X-Frame-Options\s*:\s*DENY\s*$/im.test(headers)) {
    errors.push("dist/_headers has no X-Frame-Options: DENY");
  }
  if (!csp) return [...errors, "dist/_headers has no Content-Security-Policy"];

  const tokens = (d) => csp[d] ?? [];
  const has = (d, token) => tokens(d).includes(token);
  if (!has("frame-ancestors", "'none'")) errors.push("frame-ancestors must be 'none'");
  if (!has("object-src", "'none'")) errors.push("object-src must be 'none'");
  if (!has("base-uri", "'self'")) errors.push("base-uri must be 'self'");
  if (tokens("form-action").join(" ") !== "'self'") errors.push("form-action must be 'self' only");
  for (const [d, list] of Object.entries(csp)) {
    for (const token of WILDCARDS)
      if (list.includes(token)) errors.push(`${d} must not allow ${token}`);
  }

  const sentry = sentryIngestOrigin(expected.sentryDsn);
  const protect = expected.clerk && CLERK_PROTECT;
  const allowed = {
    "script-src": ["'self'", expected.clerk, protect, TURNSTILE],
    "connect-src": [
      "'self'",
      expected.api,
      expected.clerk,
      protect,
      expected.clerk && CLERK_PROTECT_PROBES,
      expected.upload,
      TURNSTILE,
      sentry,
    ],
    "img-src": ["'self'", "data:", "blob:", CLERK_IMAGES, ...expected.media],
  };
  const required = {
    "script-src": ["'self'", expected.clerk, protect, TURNSTILE],
    "connect-src": ["'self'", expected.api, expected.clerk, expected.upload],
    "img-src": ["'self'", CLERK_IMAGES, expected.media[0]],
    "frame-src": [TURNSTILE],
  };
  for (const [d, list] of Object.entries(required)) {
    for (const token of list.filter(Boolean))
      if (!has(d, token)) errors.push(`${d} is missing ${token}`);
  }
  for (const [d, list] of Object.entries(allowed)) {
    for (const token of tokens(d)) {
      if (d === "script-src" && token.startsWith("'sha256-")) continue;
      if (!list.includes(token)) errors.push(`${d} allows ${token}, which isn't on its list`);
    }
  }
  for (const token of FORBIDDEN_SCRIPT_TOKENS) {
    if (has("script-src", token)) errors.push(`script-src must not allow ${token}`);
  }
  errors.push(...verifySentryConnectSrc(tokens("connect-src"), expected.sentryDsn));

  const cspHashes = new Set(tokens("script-src").filter((t) => t.startsWith("'sha256-")));
  const inlineHashes = new Set(collectInlineScriptHashes(dir));
  for (const h of inlineHashes) if (!cspHashes.has(h)) errors.push(`inline script ${h} not in CSP`);
  for (const h of cspHashes) if (!inlineHashes.has(h)) errors.push(`stale CSP hash ${h}`);
  if (collectHtmlFiles(dir).length === 0) errors.push("no built HTML files");
  return errors;
}

const editHeaders = (dir, fn) => {
  const file = path.join(dir, "_headers");
  fs.writeFileSync(file, fn(fs.readFileSync(file, "utf8")));
};

/** Runs the check and its self-checks on a built dist; returns failure strings. */
export function checkAdminCspBuild(distDir, expected, label = "apps/admin") {
  const failures = verifyAdminCsp(distDir, expected).map((e) => `${label}: ${e}`);
  if (!fs.existsSync(path.join(distDir, "_headers"))) return failures;
  const selfChecks = [
    [
      "a missing X-Frame-Options",
      (d) => editHeaders(d, (h) => h.replace(/^.*X-Frame-Options.*$/m, "")),
    ],
    [
      "a framed admin",
      (d) => editHeaders(d, (h) => h.replace("frame-ancestors 'none'", "frame-ancestors *")),
    ],
    [
      "an unknown script origin",
      (d) =>
        editHeaders(d, (h) =>
          h.replace("script-src 'self'", "script-src 'self' https://evil.invalid"),
        ),
    ],
    [
      "a wildcard connect-src",
      (d) => editHeaders(d, (h) => h.replace("connect-src 'self'", "connect-src 'self' https:")),
    ],
    [
      "an unknown image origin",
      (d) =>
        editHeaders(d, (h) => h.replace("img-src 'self'", "img-src 'self' https://evil.invalid")),
    ],
    [
      "'unsafe-inline' in script-src",
      (d) =>
        editHeaders(d, (h) => h.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")),
    ],
  ];
  for (const [name, mutate] of selfChecks) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "admin-csp-check-"));
    try {
      fs.cpSync(distDir, tmp, { recursive: true });
      mutate(tmp);
      if (verifyAdminCsp(tmp, expected).length === 0) {
        failures.push(`self-check failed: ${name} did not fail verification`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return failures;
}

function buildAdmin(outDir, env) {
  execFileSync(
    "pnpm",
    ["--filter", "@ambros/admin", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
    { cwd: repoRoot, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...env } },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const failures = [];
  const distDir = path.join(repoRoot, "apps/admin/dist");
  if (fs.existsSync(distDir)) {
    failures.push(...checkAdminCspBuild(distDir, expectedFromEnv(process.env)));
  } else {
    failures.push("apps/admin: missing apps/admin/dist (run the build first)");
  }

  // A production build with Clerk, Sentry, a separate media CDN and the production upload bucket.
  const prodEnv = {
    PLATFORM_MODE: "production",
    VITE_PLATFORM_MODE: "",
    SITE_INDEXABLE: "false",
    VITE_API_BASE_URL: "https://api.admin-csp-check.invalid",
    VITE_CLERK_PUBLISHABLE_KEY: `pk_live_${Buffer.from("clerk.admin-csp-check.invalid$").toString("base64")}`,
    VITE_CURRENT_MEDIA_BASE_URL: "https://media.admin-csp-check.invalid",
    MEDIA_CDN_BASE_URL: "https://cdn.admin-csp-check.invalid/photos",
    ADMIN_UPLOAD_ORIGIN: "https://private.admin-csp-check.invalid",
    VITE_SENTRY_DSN: "https://key@o1.ingest.sentry.admin-csp-check.invalid/2",
  };
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-csp-build-"));
  try {
    buildAdmin(outDir, prodEnv);
    failures.push(...checkAdminCspBuild(outDir, expectedFromEnv(prodEnv), "apps/admin production"));

    const mustFail = [
      [
        "PLATFORM_MODE=production built without ADMIN_UPLOAD_ORIGIN",
        { ...prodEnv, ADMIN_UPLOAD_ORIGIN: "" },
      ],
      [
        "PLATFORM_MODE=production built without VITE_API_BASE_URL",
        { ...prodEnv, VITE_API_BASE_URL: "" },
      ],
      [
        "PLATFORM_MODE=production built with a pk_test_ Clerk key",
        {
          ...prodEnv,
          VITE_CLERK_PUBLISHABLE_KEY: prodEnv.VITE_CLERK_PUBLISHABLE_KEY.replace(
            "pk_live_",
            "pk_test_",
          ),
        },
      ],
      [
        "a preview build accepted a malformed Clerk key",
        {
          SITE_INDEXABLE: "false",
          PLATFORM_MODE: "preview",
          VITE_PLATFORM_MODE: "",
          VITE_CLERK_PUBLISHABLE_KEY: "pk_liv_typo",
        },
      ],
    ];
    for (const [label, env] of mustFail) {
      let built = true;
      try {
        buildAdmin(outDir, env);
      } catch {
        built = false;
      }
      if (built) failures.push(label);
    }
  } catch (error) {
    failures.push(
      `apps/admin production build failed: ${error.stderr?.toString() || error.message}`,
    );
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }

  if (failures.length > 0) {
    console.error("Admin CSP verification failed:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    "Admin CSP verification passed (frame-ancestors 'none', X-Frame-Options DENY, named origins only; production build with Clerk and Sentry checked).",
  );
}
