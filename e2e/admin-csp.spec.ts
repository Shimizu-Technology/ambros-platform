import { expect, test, type Page } from "@playwright/test";
import { ADMIN_CSP_E2E } from "../playwright.admin.config";

// D-28 and D-24 in a real browser: the built admin under the Content-Security-Policy and
// X-Frame-Options its build wrote (playwright.admin.config.ts serves it). Clerk's Frontend API,
// Clerk's image host, Clerk Protect and Sentry's ingest host are answered here, so the check is
// whether the browser lets the admin reach them: script from Clerk, sign-in calls, avatars and an
// error report all pass with no CSP violation, a script from anywhere else is refused, and another
// site can't frame the admin. A real Clerk sign-in was checked the same way on the Clerk dev
// instance when this landed (see the PR).

const { url, clerkOrigin, sentryOrigin } = ADMIN_CSP_E2E;

// Stands in for clerk-js: it makes the calls the real one makes on load (the Frontend API, an
// avatar, the Clerk Protect script), then records that it ran.
const CLERK_STUB = `
  fetch("${clerkOrigin}/v1/environment").then(() => { window.__clerkApi = true; }, () => {});
  const avatar = new Image();
  avatar.onload = () => { window.__clerkImage = true; };
  avatar.src = "https://img.clerk.com/e2e.png";
  const protect = document.createElement("script");
  protect.src = "https://cdn.protect.clerk.com/e2e/bootstrap.js";
  document.head.appendChild(protect);
  window.__clerkScript = true;
`;
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function watchViolations(page: Page) {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) violations.push(message.text());
  });
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (event) =>
      console.warn(`Refused to (CSP event) ${event.violatedDirective} ${event.blockedURI}`),
    ),
  );
  return violations;
}

test("the built admin sends a strict CSP and X-Frame-Options", async ({ request }) => {
  const response = await request.get(url);
  expect(response.headers()["x-frame-options"]).toBe("DENY");
  const csp = response.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("form-action 'self'");
  expect(csp).toMatch(/script-src 'self' https:\/\/clerk\.admin-e2e\.invalid /);
  expect(csp).toContain(sentryOrigin);
});

test("Clerk, its avatars and Sentry are reachable under the CSP; an unknown script isn't", async ({
  page,
}) => {
  const violations = await watchViolations(page);
  const sentryBodies: string[] = [];
  await page.route(`${clerkOrigin}/**`, (route) =>
    route.request().url().endsWith(".js")
      ? route.fulfill({ contentType: "text/javascript", body: CLERK_STUB })
      : route.fulfill({ contentType: "application/json", body: "{}" }),
  );
  await page.route("https://img.clerk.com/**", (route) =>
    route.fulfill({ contentType: "image/png", body: PIXEL }),
  );
  await page.route("https://cdn.protect.clerk.com/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "window.__clerkProtect = true;" }),
  );
  await page.route(`${sentryOrigin}/**`, (route) => {
    sentryBodies.push(route.request().postData() ?? "");
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });

  await page.goto(url);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__clerkScript))
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__clerkApi))
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__clerkImage))
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__clerkProtect))
    .toBe(true);

  // Sentry loads after the app starts; an uncaught error then reaches the ingest host, scrubbed.
  await page.waitForFunction(() =>
    performance.getEntriesByType("resource").some((e) => /\/assets\/dist-/.test(e.name)),
  );
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("boom for owner@example.test, member CGR-AB12CD34EF");
    });
  });
  await expect.poll(() => sentryBodies.length, { timeout: 10_000 }).toBeGreaterThan(0);
  const report = sentryBodies.join("\n");
  expect(report).toContain("[email]");
  expect(report).not.toContain("owner@example.test");
  expect(report).not.toContain("CGR-AB12CD34EF");
  expect(violations).toEqual([]);

  // Anything not on the list is refused.
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.src = "https://evil.admin-e2e.invalid/x.js";
    document.head.appendChild(script);
  });
  await expect.poll(() => violations.some((v) => v.includes("evil.admin-e2e.invalid"))).toBe(true);
});

test("another site can't frame the admin", async ({ page }) => {
  const violations = await watchViolations(page);
  // The UI-kit harness server is another origin (another port), standing in for any other site.
  await page.goto("/e2e-harness.html");
  await page.evaluate((src) => {
    const frame = document.createElement("iframe");
    frame.src = src;
    document.body.appendChild(frame);
  }, url);
  await expect
    .poll(() => violations.some((v) => /frame-ancestors|X-Frame-Options/i.test(v)))
    .toBe(true);
  const framed = page.frames().find((frame) => frame.url().startsWith(url));
  expect(
    (await framed
      ?.locator("#root")
      .count()
      .catch(() => 0)) ?? 0,
  ).toBe(0);
});
