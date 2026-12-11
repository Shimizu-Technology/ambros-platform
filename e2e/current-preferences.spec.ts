import { expect, test, type Page, type Route } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";

// Slice N2: Preferences (texts and email on or off, email, Close my account). Hermetic: the API
// and media hosts are `.invalid` and every call is stubbed. Member and contact are synthetic.

const SESSION = {
  token_type: "Bearer",
  access_token: "synthetic-access-p",
  access_token_expires_at: "2099-01-01T00:00:00Z",
  expires_in: 900,
  refresh_token: "cgr_synthetic_p",
  refresh_token_expires_at: "2099-01-01T00:00:00Z",
};

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

async function signedIn(page: Page) {
  const consumer: Record<string, unknown> = {
    public_reference: "CGR-SYNTHETIC7",
    status: "active",
    phone_masked: "•••-•••-0142",
    age_verified: true,
    sms_marketing_opt_in: false,
    email: null,
    email_verified: false,
    email_marketing_opt_in: false,
  };
  const patches: Record<string, unknown>[] = [];
  let closed = 0;
  let resent = 0;
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("cg_rewards_refresh_v1")) {
      sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_stub");
    }
  });
  await page.route("**/api/v1/rewards/token/refresh", (route) =>
    json(route, 200, { session: SESSION }),
  );
  await page.route("**/api/v1/rewards/session", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/v1/rewards/me", async (route) => {
    const method = route.request().method();
    if (method === "PATCH") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      if ("sms_marketing_opt_in" in body) consumer.sms_marketing_opt_in = body.sms_marketing_opt_in;
      if ("email_marketing_opt_in" in body) {
        consumer.email_marketing_opt_in = body.email_marketing_opt_in;
      }
      if ("email" in body) consumer.email = body.email || null;
    }
    if (method === "DELETE") {
      closed += 1;
      return json(route, 200, { status: "closed", public_reference: "CGR-SYNTHETIC7" });
    }
    return json(route, 200, { consumer, age_verified: true, points_balance: 120 });
  });
  // Slice N3: "Send the link again".
  await page.route("**/api/v1/rewards/me/email_confirmation", (route) => {
    resent += 1;
    return json(route, 202, { status: "sent" });
  });
  await page.route("**/api/v1/rewards/redemptions", (route) =>
    json(route, 200, { redemptions: [], points_balance: 120 }),
  );
  await page.route("**/api/v1/rewards/history*", (route) =>
    json(route, 200, { history: [], history_next: null, points_balance: 120 }),
  );
  return { patches, closed: () => closed, resent: () => resent };
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [390, 1280]) {
  test(`Preferences: texts, email and closing the account at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await signedIn(page);
    await page.goto("/rewards");
    await page.getByTestId("rewards-preferences").click();
    await expect(page).toHaveURL(/\/rewards\/preferences$/);
    await expect(page.getByRole("heading", { name: "Preferences", level: 1 })).toBeVisible();

    // Texts: the full words with the masked number, then an explicit yes.
    const texts = page.getByTestId("prefs-sms");
    const textSwitch = texts.getByRole("switch", { name: "Marketing texts" });
    expect((await textSwitch.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await textSwitch.click();
    const ask = texts.getByTestId("prefs-sms-consent");
    await expect(ask).toContainText("at •••-•••-0142.");
    await expect(ask).toContainText("Reply STOP to cancel, HELP for help.");
    expect(api.patches).toHaveLength(0);
    await noSideScroll(page);
    await ask.getByRole("button", { name: "Yes, text me" }).click();
    await expect(textSwitch).toHaveAttribute("aria-checked", "true");
    expect(api.patches.at(-1)).toEqual({
      sms_marketing_opt_in: true,
      sms_consent_text_version: "sms-app-2026-12-11",
    });
    await textSwitch.click();
    await expect(textSwitch).toHaveAttribute("aria-checked", "false");
    expect(api.patches.at(-1)).toEqual({ sms_marketing_opt_in: false });

    // Email: save it (unverified), then turn emails on.
    await page.getByLabel("Email address").fill("member@example.test");
    await page.getByRole("button", { name: "Save email" }).click();
    const confirm = page.getByTestId("prefs-email-unverified");
    await expect(confirm).toContainText(
      "Confirm your email: tap the link we email to member@example.test",
    );
    const resend = confirm.getByTestId("prefs-email-resend");
    expect((await resend.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await resend.click();
    await expect(confirm.getByTestId("prefs-saved")).toHaveText(
      "We sent a new link. It works for 48 hours.",
    );
    expect(api.resent()).toBe(1);
    await noSideScroll(page);
    const emails = page.getByTestId("prefs-email");
    await emails.getByRole("switch", { name: "Marketing emails" }).click();
    await emails.getByRole("button", { name: "Yes, email me" }).click();
    await expect(emails.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(api.patches.at(-1)).toEqual({
      email_marketing_opt_in: true,
      email_consent_text_version: "email-2026-12-11",
    });

    // Close: a confirm step first.
    await page.getByTestId("prefs-close").click();
    const dialog = page.getByRole("alertdialog", { name: "Close your account?" });
    await dialog.getByRole("button", { name: "Keep my account" }).click();
    expect(api.closed()).toBe(0);
    await page.getByTestId("prefs-close").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Close my account" }).click();
    await expect(page.getByTestId("prefs-closed")).toBeVisible();
    expect(api.closed()).toBe(1);
    await expect(page.getByText(/Signed in as/)).toHaveCount(0);
    await noSideScroll(page);
  });
}

test("a visitor is asked to sign in", async ({ page }) => {
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
  await page.goto("/rewards/preferences");
  await expect(page.getByTestId("prefs-signed-out")).toContainText("Sign in");
});
