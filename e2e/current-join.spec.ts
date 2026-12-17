import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { stubCatalog } from "./fixtures/current-catalog";
import { relativeFeed, stubEventsFeed } from "./fixtures/current-events";
import { stubPromotionsFeed } from "./fixtures/current-promotions";

// p2.08: Join and Sign in, start to finish, plus the phone layout and accessibility checks that
// replaced the old age-gate tests. Hermetic: the API host is `.invalid` and every call is stubbed.
// The number, address and birth dates are synthetic.

const PHONE = "6710000000";
const EMAIL = "member@example.test";
const CODE = "246810";
const ADULT: Dob = ["01", "15", "1990"];
const WRONG_CODE = "That code doesn’t match or has expired. Check it, or send a new code.";

type Dob = [string, string, string];
type Method = "phone" | "email";

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
}

/**
 * The Rewards API as Join uses it: signup answers "sent" (or under_21 for a birth year after
 * 2008), and verify accepts only CODE. Returns every call it got, in order.
 */
async function stubJoinApi(page: Page) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const consumer = {
    public_reference: "CGR-SYNTHETIC8",
    status: "active",
    phone_masked: null as string | null,
    email: null as string | null,
    email_verified: false,
    age_verified: true,
    sms_marketing_opt_in: false,
  };
  const sent = {
    status: "otp_sent",
    message: "sent",
    preview_mode: true,
    expires_in_seconds: 600,
  };
  const record = (route: Route, path: string) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push({ path, body });
    return body;
  };

  // Catch-alls first: a call a test doesn't expect fails at once instead of waiting on DNS.
  await page.route(/media\.current-e2e\.invalid/, (route) => route.abort());
  await page.route(/api\.current-e2e\.invalid/, (route) => route.abort());
  await stubCatalog(page);
  await stubEventsFeed(page, () => relativeFeed());
  await stubPromotionsFeed(page, () => []);
  await page.route("**/api/v1/rewards/signup", (route) => {
    const body = record(route, "signup");
    if (Number(String(body.birth_date).slice(0, 4)) > 2008) {
      return json(route, 422, {
        error: "age_requirement_not_met",
        code: "under_21",
        message: "Rewards are for adults 21 and older.",
      });
    }
    return json(route, 202, sent);
  });
  await page.route("**/api/v1/rewards/otp", (route) => {
    record(route, "otp");
    return json(route, 202, sent);
  });
  await page.route("**/api/v1/rewards/otp/verify", (route) => {
    const body = record(route, "verify");
    if (body.code !== CODE) {
      return json(route, 422, { error: "otp_invalid", code: "otp_invalid", message: "x" });
    }
    if (body.phone) consumer.phone_masked = "•••-•••-0000";
    if (body.email) Object.assign(consumer, { email: body.email, email_verified: true });
    return json(route, 200, {
      session: {
        token_type: "Bearer",
        access_token: "synthetic-access-join",
        access_token_expires_at: "2099-01-01T00:00:00Z",
        expires_in: 900,
        refresh_token_expires_at: "2099-01-01T00:00:00Z",
      },
      consumer,
      age_verified: true,
    });
  });
  await page.route("**/api/v1/rewards/me", (route) =>
    json(route, 200, { consumer, age_verified: true, points_balance: 0 }),
  );
  await page.route("**/api/v1/rewards/redemptions", (route) =>
    json(route, 200, { redemptions: [], points_balance: 0 }),
  );
  await page.route("**/api/v1/rewards/history*", (route) =>
    json(route, 200, { history: [], history_next: null, points_balance: 0 }),
  );
  await page.route("**/api/v1/rewards/notify_interests", (route) =>
    json(route, 200, { interests: [] }),
  );
  return calls;
}

/** Stands in for the Cloudflare script, as in current-drop-shell.spec.ts: tok-1, tok-2, ... */
async function stubTurnstile(page: Page) {
  await page.addInitScript(() => {
    let renders = 0;
    (window as unknown as { turnstile: unknown }).turnstile = {
      render(_el: HTMLElement, opts: { callback: (t: string) => void }) {
        renders += 1;
        const n = renders;
        setTimeout(() => opts.callback(`tok-${n}`), 50);
        return `w${n}`;
      },
      reset() {},
      remove() {},
    };
  });
}

async function sheetSettled(page: Page) {
  const sheet = page.getByTestId("sheet");
  await expect(sheet).toHaveClass(/open/);
  await expect
    .poll(() => sheet.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

async function openJoin(page: Page, method: Method = "phone") {
  await page.goto("/rewards");
  await page.getByTestId("rewards-pitch").getByRole("button", { name: "Join, it’s free" }).click();
  await sheetSettled(page);
  if (method === "email") await page.getByTestId("join-method-email").click();
}

const contactField = (page: Page, method: Method) =>
  page.getByLabel(method === "phone" ? "Mobile number" : "Email", { exact: true });

const sendButton = (page: Page, method: Method) =>
  page.getByRole("button", { name: method === "phone" ? "Text me a code" : "Email me a code" });

async function fillDob(page: Page, dob: Dob) {
  await page.getByLabel("Month, 2 digits").fill(dob[0]);
  await page.getByLabel("Day, 2 digits").fill(dob[1]);
  await page.getByLabel("Year, 4 digits").fill(dob[2]);
}

async function fillJoin(page: Page, method: Method, dob: Dob = ADULT) {
  await contactField(page, method).fill(method === "phone" ? PHONE : EMAIL);
  await fillDob(page, dob);
  await page.getByText("I’m 21 or older and live in Guam.").click();
}

async function toCodeStep(page: Page, method: Method = "phone") {
  await openJoin(page, method);
  await fillJoin(page, method);
  await sendButton(page, method).click();
  await expect(page.getByTestId("join-otp")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubTurnstile(page);
});

test.describe("Join to signed in", () => {
  for (const method of ["phone", "email"] as const) {
    test(`joins by ${method} and is signed in`, async ({ page }) => {
      const calls = await stubJoinApi(page);
      await toCodeStep(page, method);
      const contact = method === "phone" ? { phone: `+1${PHONE}` } : { email: EMAIL };
      await expect(page.getByTestId("join-otp")).toContainText(
        method === "phone" ? "(671) 000-0000" : EMAIL,
      );
      await page.getByLabel("6-digit code").fill(CODE);
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByTestId("join-done")).toContainText("You’re in.");
      await page.getByRole("button", { name: "Done" }).click();

      await expect(page.getByTestId("rewards-points")).toBeVisible();
      await expect(page.getByTestId("rewards-pitch")).toHaveCount(0);
      await expect(page.getByTestId("site-footer")).toContainText(
        `Signed in as ${method === "phone" ? "•••-•••-0000" : EMAIL}`,
      );
      expect(calls.map((c) => c.path)).toEqual(["signup", "verify"]);
      expect(calls[0]!.body).toMatchObject({ ...contact, birth_date: "1990-01-15" });
      expect(calls[0]!.body).not.toHaveProperty(method === "phone" ? "email" : "phone");
      expect(calls[1]!.body).toEqual({ ...contact, code: CODE });
      // Neither the birth date nor a token is left where the page can read it.
      const kept = await page.evaluate(
        () =>
          location.href +
          document.cookie +
          JSON.stringify({ ...localStorage }) +
          JSON.stringify({ ...sessionStorage }),
      );
      // Millisecond timestamps go first: one can contain "1990" by chance.
      expect(kept.replace(/\b\d{13}\b/g, "")).not.toContain("1990");
      expect(kept).not.toContain("synthetic-access-join");
    });

    test(`an under-21 birth date is refused when joining by ${method}`, async ({ page }) => {
      const calls = await stubJoinApi(page);
      await openJoin(page, method);
      await fillJoin(page, method, ["06", "15", "2010"]);
      await sendButton(page, method).click();
      await expect(page.getByTestId("join-under-21")).toContainText(
        "We didn’t save your birth date.",
      );
      await expect(page.getByTestId("join-otp")).toHaveCount(0);
      expect(calls.map((c) => c.path)).toEqual(["signup"]);
      await page.getByRole("button", { name: "Back to browsing" }).click();
      await expect(page.getByTestId("rewards-pitch")).toBeVisible();
      await expect(page.getByTestId("site-footer")).not.toContainText("Signed in as");
    });
  }

  test("a wrong code says so and the right one still works", async ({ page }) => {
    const calls = await stubJoinApi(page);
    await toCodeStep(page);
    const verify = page.getByRole("button", { name: "Verify" });
    await page.getByLabel("6-digit code").fill("11111");
    await expect(verify).toBeDisabled();
    await page.getByLabel("6-digit code").fill("111111");
    await verify.click();
    await expect(page.getByTestId("join-otp").getByRole("alert")).toHaveText(WRONG_CODE);
    await expect(page.getByTestId("join-done")).toHaveCount(0);
    await page.getByLabel("6-digit code").fill(CODE);
    await verify.click();
    await expect(page.getByTestId("join-done")).toBeVisible();
    expect(calls.map((c) => c.path)).toEqual(["signup", "verify", "verify"]);
  });

  for (const method of ["phone", "email"] as const) {
    test(`"Send a new code" goes back to the Join form (${method})`, async ({ page }) => {
      const calls = await stubJoinApi(page);
      await toCodeStep(page, method);
      await page.getByRole("button", { name: "Send a new code" }).click();
      await expect(page.getByTestId("join-form")).toBeVisible();
      await expect(page.getByTestId("join-error")).toHaveText(
        "Enter your birth date again and confirm the check below to get a new code.",
      );
      // The contact is kept; the birth date never is.
      await expect(contactField(page, method)).toHaveValue(
        method === "phone" ? "(671) 000-0000" : EMAIL,
      );
      await expect(page.getByLabel("Year, 4 digits")).toHaveValue("");
      await expect(sendButton(page, method)).toBeDisabled();

      await fillDob(page, ADULT);
      await sendButton(page, method).click();
      await expect(page.getByTestId("join-otp")).toBeVisible();
      await page.getByLabel("6-digit code").fill(CODE);
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByTestId("join-done")).toBeVisible();
      // A second signup with a fresh human check; the sign-in endpoint is never asked.
      expect(calls.map((c) => c.path)).toEqual(["signup", "signup", "verify"]);
      expect(calls[0]!.body.turnstile_token).toBe("tok-1");
      expect(calls[1]!.body.turnstile_token).toBe("tok-2");
    });
  }
});

test.describe("accessibility of each Join step", () => {
  /** axe on the sheet, once its slide-in is over (a half-faded sheet reads as low contrast). */
  async function expectNoSerious(page: Page, step: string) {
    await sheetSettled(page);
    const { violations, passes } = await new AxeBuilder({ page })
      .include('[data-testid="sheet"]')
      .analyze();
    expect(passes.length, `${step}: axe ran`).toBeGreaterThan(0);
    const bad = violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect(bad, step).toEqual([]);
  }

  for (const method of ["phone", "email"] as const) {
    test(`axe: 0 serious or critical, joining by ${method}`, async ({ page }) => {
      await stubJoinApi(page);
      await openJoin(page, method);
      await expectNoSerious(page, "empty form");
      await fillJoin(page, method, ["02", "30", "1995"]);
      await expect(sendButton(page, method)).toBeEnabled();
      await sendButton(page, method).click();
      await expect(page.getByTestId("join-error")).toHaveText(/That date doesn’t exist/);
      await expectNoSerious(page, "form with an error");
      await fillDob(page, ADULT);
      await sendButton(page, method).click();
      await expect(page.getByTestId("join-otp")).toBeVisible();
      await expectNoSerious(page, "code step");
      await page.getByLabel("6-digit code").fill("111111");
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByTestId("join-otp").getByRole("alert")).toHaveText(WRONG_CODE);
      await expectNoSerious(page, "code step with an error");
      await page.getByLabel("6-digit code").fill(CODE);
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByTestId("join-done")).toBeVisible();
      await expectNoSerious(page, "done");
    });
  }

  test("axe: 0 serious or critical on Sign in and the under-21 step", async ({ page }) => {
    await stubJoinApi(page);
    await openJoin(page);
    await page.getByRole("button", { name: "Already a member? Sign in" }).click();
    await expect(page.getByTestId("join-signin")).toBeVisible();
    await expectNoSerious(page, "sign in by phone");
    await page.getByTestId("join-method-email").click();
    await expectNoSerious(page, "sign in by email");
    await page.getByRole("button", { name: "New here? Join instead" }).click();
    await page.getByTestId("join-method-phone").click();
    await fillJoin(page, "phone", ["06", "15", "2010"]);
    await sendButton(page, "phone").click();
    await expect(page.getByTestId("join-under-21")).toBeVisible();
    await expectNoSerious(page, "under 21");
  });
});

test.describe("Join on an iPhone SE", () => {
  /** Text under 16px makes iOS Safari zoom the page when the field is focused. */
  async function expectNoZoomFields(step: Locator, count: number) {
    const fields = step.locator("input:not([type=checkbox])");
    await expect(fields).toHaveCount(count);
    const sizes = await fields.evaluateAll((els) =>
      els.map((el) => ({ id: el.id, px: parseFloat(getComputedStyle(el).fontSize) })),
    );
    for (const { id, px } of sizes) expect(px, `#${id}`).toBeGreaterThanOrEqual(16);
  }

  async function expectBigCheckboxes(form: Locator, count: number) {
    const labels = form.locator("label:has(input[type=checkbox])");
    await expect(labels).toHaveCount(count);
    for (const label of await labels.all()) {
      const box = (await label.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }

  for (const [width, height] of [
    [375, 667],
    [320, 568],
  ] as const) {
    test(`fields are 16px+, checkboxes 44px+, no sideways scroll at ${width}px`, async ({
      page,
    }) => {
      await stubJoinApi(page);
      await page.setViewportSize({ width, height });
      await openJoin(page);
      const form = page.getByTestId("join-form");
      const noSideScroll = async (step: string) =>
        expect(
          await page.evaluate(() => {
            const body = document.querySelector(".pbody")!;
            return Math.max(
              body.scrollWidth - body.clientWidth,
              document.documentElement.scrollWidth - window.innerWidth,
            );
          }),
          step,
        ).toBeLessThanOrEqual(0);
      await expectNoZoomFields(form, 5); // number, month, day, year, optional email
      await expectBigCheckboxes(form, 3); // 21+, texts, emails
      await noSideScroll("join by phone");
      await page.getByTestId("join-method-email").click();
      await expectNoZoomFields(form, 4);
      await expectBigCheckboxes(form, 2); // 21+, emails
      await noSideScroll("join by email");
      await fillJoin(page, "email");
      await sendButton(page, "email").click();
      await expectNoZoomFields(page.getByTestId("join-otp"), 1);
      await noSideScroll("code step");
    });
  }

  // Not a real iOS keypad: Playwright has none. These only check the layout in the space a keypad
  // leaves, in the two ways browsers give it up: the page itself gets shorter (Chrome on Android,
  // our `interactive-widget=resizes-content`), or only the visual viewport does and the keypad lies
  // over a full-height page (Safari on iPhone).
  const KEYPAD = 260; // digits plus the AutoFill bar

  /**
   * The whole focused field and the whole button are inside the part of the page still showing,
   * and the field is below the sheet's top edge and clear of the pinned footer.
   */
  async function expectReachable(page: Page, field: Locator, visibleHeight: number) {
    const footer = page.locator(".pfoot");
    const button = footer.getByRole("button");
    await expect(field).toBeFocused();
    await expect(async () => {
      const body = (await page.locator(".pbody").boundingBox())!;
      const f = (await field.boundingBox())!;
      const foot = (await footer.boundingBox())!;
      const b = (await button.boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(foot.y);
      expect(b.y + b.height).toBeLessThanOrEqual(visibleHeight);
      expect(f.y).toBeGreaterThanOrEqual(body.y);
      expect(f.y + f.height).toBeLessThanOrEqual(foot.y);
    }).toPass({ timeout: 5_000 });
  }

  /** A stand-in visualViewport the test can shrink while the page keeps its full height. */
  async function stubVisualViewport(page: Page) {
    await page.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), {
        covered: 0,
        offsetTop: 0,
        offsetLeft: 0,
        scale: 1,
      });
      Object.defineProperty(viewport, "height", {
        get: () => window.innerHeight - viewport.covered,
      });
      Object.defineProperty(viewport, "width", { get: () => window.innerWidth });
      Object.defineProperty(window, "visualViewport", { value: viewport });
    });
  }

  for (const [width, height] of [
    [375, 667],
    [320, 568],
  ] as const) {
    for (const keypad of ["shortens", "covers"] as const) {
      const setKeypad = async (page: Page, up: boolean) => {
        const px = up ? KEYPAD : 0;
        if (keypad === "shortens") {
          await page.setViewportSize({ width, height: height - px });
          return;
        }
        await page.evaluate((covered) => {
          const viewport = window.visualViewport as unknown as EventTarget & { covered: number };
          viewport.covered = covered;
          viewport.dispatchEvent(new Event("resize"));
        }, px);
      };
      const start = async (page: Page) => {
        await stubJoinApi(page);
        if (keypad === "covers") await stubVisualViewport(page);
        await page.setViewportSize({ width, height });
      };
      const visible = height - KEYPAD;

      test(`code step: Verify works when the keypad ${keypad} the page at ${width}px`, async ({
        page,
      }) => {
        await start(page);
        await toCodeStep(page);
        await sheetSettled(page);
        const code = page.getByLabel("6-digit code");
        const verify = page.getByRole("button", { name: "Verify" });
        const resting = (await verify.boundingBox())!;
        await setKeypad(page, true);
        await expectReachable(page, code, visible);
        // Keypad away: the sheet is back at the bottom of the page. Then up again to finish.
        await setKeypad(page, false);
        await expect.poll(async () => (await verify.boundingBox())!.y).toBe(resting.y);
        await setKeypad(page, true);
        await code.fill(CODE);
        await verify.click();
        await expect(page.getByTestId("join-done")).toBeVisible();
      });

      for (const method of ["phone", "email"] as const) {
        test(`Join form by ${method}: each field and the button fit when the keypad ${keypad} the page at ${width}px`, async ({
          page,
        }) => {
          await start(page);
          await openJoin(page, method);
          const agreement = page.getByTestId("join-agreement");
          // At rest the agreement is in view, right on top of the button.
          const clear = async () => {
            const a = (await agreement.boundingBox())!;
            const foot = (await page.locator(".pfoot").boundingBox())!;
            expect(Math.abs(a.y + a.height - foot.y)).toBeLessThanOrEqual(1);
            expect(foot.y + foot.height).toBeLessThanOrEqual(height);
          };
          await clear();
          for (const link of await agreement.getByRole("link").all()) {
            expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          }

          await contactField(page, method).focus();
          await setKeypad(page, true);
          await expectReachable(page, contactField(page, method), visible);
          // From here the keypad stays up, so only focus moves. preventScroll leaves all of the
          // scrolling to the sheet, as when the browser thinks the field is already showing.
          const fields = [
            page.getByLabel("Month, 2 digits"),
            page.getByLabel("Day, 2 digits"),
            page.getByLabel("Year, 4 digits"),
            ...(method === "phone" ? [page.getByLabel("Email (optional)")] : []),
            contactField(page, method),
          ];
          for (const field of fields) {
            await field.evaluate((el) => el.focus({ preventScroll: true }));
            await expectReachable(page, field, visible);
          }

          await fillJoin(page, method);
          // The agreement is still there to read, at the end of the form.
          await agreement.scrollIntoViewIfNeeded();
          await expect(agreement).toBeInViewport();
          await setKeypad(page, false);
          await expect(clear).toPass({ timeout: 5_000 });
          await setKeypad(page, true);
          await sendButton(page, method).click();
          await expect(page.getByTestId("join-otp")).toBeVisible();
        });
      }

      test(`typed 12-pack code: the box and the button fit when the keypad ${keypad} the page at ${width}px`, async ({
        page,
      }) => {
        await start(page);
        await page.goto("/scan?as=member");
        await page.getByRole("button", { name: "Type the code instead" }).click();
        await sheetSettled(page);
        const code = page.getByLabel("12-pack code");
        await expect(code).toBeFocused();
        await setKeypad(page, true);
        await expectReachable(page, code, visible);
        await code.fill("7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
        await page.getByRole("button", { name: "Add my points" }).click();
        await expect(page.getByTestId("scan-result")).toBeVisible();
      });
    }
  }
});
