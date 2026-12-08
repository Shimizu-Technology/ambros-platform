import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyBuildAgeGate } from "../packages/age-gate/dist/csp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const isProduction =
  String(process.env.PLATFORM_MODE || process.env.VITE_PLATFORM_MODE || "")
    .trim()
    .toLowerCase() === "production";

const TARGETS = [
  {
    appName: "apps/current",
    distDir: path.join(repoRoot, "apps/current/dist"),
    requireGatedHtml: true,
  },
  {
    appName: "apps/ambros",
    distDir: path.join(repoRoot, "apps/ambros/dist"),
    requireGatedHtml: false,
  },
];

const failures = [];
const summary = [];

for (const target of TARGETS) {
  const result = verifyBuildAgeGate({
    distDir: target.distDir,
    appName: target.appName,
    isProduction,
    requireGatedHtml: target.requireGatedHtml,
  });

  if (!result.ok) {
    failures.push(...result.errors);
  } else {
    summary.push(
      `${target.appName} (${result.htmlFilesScanned} HTML, ${result.inlineScriptsChecked} hashed inline scripts)`,
    );
  }
}

// Self-check Test #14: tampering/removing a hash from _headers MUST fail verification
const currentDist = path.join(repoRoot, "apps/current/dist");
if (fs.existsSync(currentDist)) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-csp-check-"));
  try {
    fs.cpSync(currentDist, tmpDir, { recursive: true });
    const tmpHeaders = path.join(tmpDir, "_headers");
    const content = fs.readFileSync(tmpHeaders, "utf8");
    const tampered = content.replace(/'sha256-[^']+'/, "");
    fs.writeFileSync(tmpHeaders, tampered, "utf8");

    const tamperResult = verifyBuildAgeGate({
      distDir: tmpDir,
      appName: "self-check:tampered-csp",
      isProduction: false,
      requireGatedHtml: true,
    });
    if (tamperResult.ok || tamperResult.missingHashes.length === 0) {
      failures.push("Self-check failed: removing a CSP hash did not fail verification.");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Self-check Test #13: production bundle containing "Reset age gate" MUST fail verification
const prodTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "age-gate-prod-strip-"));
try {
  fs.writeFileSync(path.join(prodTmpDir, "index.html"), "<html><body><h1>Test</h1></body></html>");
  fs.writeFileSync(
    path.join(prodTmpDir, "_headers"),
    "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'\n",
  );
  fs.writeFileSync(path.join(prodTmpDir, "bundle.js"), 'console.log("Reset age gate");');

  const prodResult = verifyBuildAgeGate({
    distDir: prodTmpDir,
    appName: "self-check:prod-strip",
    isProduction: true,
    requireGatedHtml: false,
  });
  if (prodResult.ok) {
    failures.push('Self-check failed: production bundle with "Reset age gate" did not fail.');
  }
} finally {
  fs.rmSync(prodTmpDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error("Age-gate build & CSP verification failed:");
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  `Age-gate build & CSP verification passed [${isProduction ? "production" : "preview"}]: ${summary.join(", ")}.`,
);
