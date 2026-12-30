import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { catalogBody, catalogItems, stubCatalog } from "./fixtures/current-catalog";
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

// Not a real iOS keypad: Playwright has none. These only check the layout in the space a keypad
// leaves, in the two ways browsers give it up: the page itself gets shorter (Chrome on Android,
// our `interactive-widget=resizes-content`), or only the visual viewport does and the keypad lies
// over a full-height page (Safari on iPhone).
const KEYPAD = 260; // digits plus the AutoFill bar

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

/** Puts the stand-in keypad up or away, in one of the two ways above. */
async function moveKeypad(
  page: Page,
  keypad: "shortens" | "covers",
  { width, height }: { width: number; height: number },
  up: boolean,
) {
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
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubTurnstile(page);
});

test.describe("Join to signed in", () => {
  test("explains residency separately from the two ways to get a code", async ({ page }) => {
    await stubJoinApi(page);
    await openJoin(page);
    const form = page.getByTestId("join-form");
    await expect(form).toContainText(
      "Free for Guam residents 21 and older. Join with a mobile number or an email.",
    );
    await expect(form).toContainText("your +1 mobile number");
    await form.getByTestId("join-method-email").click();
    await expect(contactField(page, "phone")).toHaveCount(0);
    await expect(form).toContainText("We’ll email you a 6-digit code.");
    await expect(form).toContainText("I’m 21 or older and live in Guam.");
  });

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
      await expect(page.getByTestId("sheet")).toHaveAttribute("inert", "");
      await expect(page.locator("#main")).toBeFocused();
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
    await expect(page.getByTestId("join-error")).toHaveText(WRONG_CODE);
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
  test("phone and date hints use the opaque muted ink", async ({ page }) => {
    await stubJoinApi(page);
    await openJoin(page);
    const form = page.getByTestId("join-form");
    const hints = await form
      .locator("input[placeholder]")
      .evaluateAll((inputs) =>
        inputs.map((input) => [
          input.getAttribute("placeholder"),
          getComputedStyle(input, "::placeholder").color,
          getComputedStyle(input, "::placeholder").opacity,
        ]),
      );
    expect(hints.map(([hint]) => hint)).toEqual(
      expect.arrayContaining(["(671) 000-0000", "MM", "DD", "YYYY"]),
    );
    for (const [, color, opacity] of hints) {
      expect(color).toBe("rgb(108, 103, 98)");
      expect(opacity).toBe("1");
    }
  });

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
      await expect(page.getByTestId("join-error")).toHaveText(WRONG_CODE);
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

test.describe("the human check", () => {
  const BLOCKED = "https://challenges.cloudflare.com/**";

  /** Every sheet box that could move, so each state can be compared with the one before. */
  const boxes = (page: Page) =>
    page.getByTestId("sheet").evaluate((sheet) =>
      [...sheet.querySelectorAll(".pbody, .field, .linkbtn, .pdock, .pfoot, .pfoot button")].map(
        (el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [el.className, x, y, width, height].join(" ");
        },
      ),
    );

  for (const [width, height] of [
    [390, 844],
    [390, 584], // what a keypad leaves
    [320, 308],
    [320, 568],
    [1280, 800],
    [1536, 864],
  ] as const) {
    for (const method of ["phone", "email"] as const) {
      test(`says it's checking, fails and recovers with nothing moving: ${method}, ${width}x${height}`, async ({
        page,
      }) => {
        await stubJoinApi(page);
        // Held until the test answers it, unlike the stub that passes by itself.
        await page.addInitScript(() => {
          const w = window as unknown as { turnstile: unknown; check: unknown };
          w.turnstile = {
            render: (el: HTMLElement, opts: unknown) => {
              w.check = opts;
              const challenge = document.createElement("button");
              challenge.type = "button";
              challenge.textContent = "Synthetic challenge";
              el.replaceChildren(challenge);
              return "held";
            },
            reset() {},
            remove() {},
          };
        });
        const answer = (name: string, token?: string) =>
          page.evaluate(
            ([n, t]) =>
              (window as unknown as { check: Record<string, (t?: string) => void> }).check[n!]!(t),
            [name, token] as const,
          );
        await page.setViewportSize({ width, height });
        await openJoin(page, method);
        await page.getByRole("button", { name: "Already a member? Sign in" }).click();
        await contactField(page, method).fill(method === "phone" ? PHONE : EMAIL);
        const button = page.locator(".pfoot button");
        const status = page.getByTestId("join-check-status");

        await expect(button).toHaveText("Checking you’re human…");
        await expect(button).toBeDisabled();
        await expect(button).toBeInViewport({ ratio: 1 });
        await expect(status).toHaveText("Checking you’re human…");
        // On short screens, scroll to the check before comparing its states. Otherwise
        // tapping Retry scrolls the fields, even when their layout hasn't changed.
        await page
          .locator(".ts")
          .evaluate((check) => check.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.getByRole("button", { name: "Synthetic challenge" }).click({ trial: true });
        const checking = await boxes(page);

        await answer("error-callback");
        await expect(button).toHaveText(method === "phone" ? "Text me a code" : "Email me a code");
        await expect(button).toBeDisabled();
        await expect(button).toBeInViewport({ ratio: 1 });
        await expect(status).toHaveText(
          "We couldn’t check that you’re human. Check your connection or ad blocker, then try again.",
        );
        const retry = page.getByRole("button", { name: "Try the check again" });
        const hint = (await status.boundingBox())!;
        expect((await retry.boundingBox())!.y - hint.y - hint.height).toBeGreaterThanOrEqual(8);
        expect(await boxes(page)).toEqual(checking);
        // One line, and the reason fits the room kept for the check.
        expect(await button.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
          0,
        );

        await retry.click();
        await expect(button).toHaveText("Checking you’re human…");
        await answer("callback", "tok-after-retry");
        await expect(button).toHaveText(method === "phone" ? "Text me a code" : "Email me a code");
        await expect(button).toBeEnabled();
        expect(await boxes(page)).toEqual(checking);
      });
    }
  }

  test("a blocked check script can be asked for again", async ({ page }) => {
    await stubJoinApi(page);
    await page.addInitScript(() => {
      delete (window as unknown as { turnstile?: unknown }).turnstile;
    });
    await page.route(BLOCKED, (route) => route.abort());
    await openJoin(page);
    await fillJoin(page, "phone");
    const retry = page.getByRole("button", { name: "Try the check again" });
    await expect(retry).toBeEnabled();

    await page.unroute(BLOCKED);
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = { render(_e, o) { setTimeout(() => o.callback("tok-2nd"), 50); return "w"; }, reset() {}, remove() {} };`,
      }),
    );
    await retry.click();
    await sendButton(page, "phone").click();
    await expect(page.getByTestId("join-otp")).toBeVisible();
  });
});

test.describe("a hung check script", () => {
  const API = /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;

  /** Hangs the first request; a later one gets a script whose widget passes at once. */
  async function hangFirst(page: Page) {
    const asked: Route[] = [];
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      delete w.turnstile;
      w.drawn = [];
    });
    await page.route(API, (route) => {
      asked.push(route);
      if (asked.length > 1) return arrive(route);
    });
    return asked;
  }
  const arrive = (route: Route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile ||= { render(el, o) { window.drawn.push(el.isConnected); el.append(document.createElement("i")); setTimeout(() => o.callback("tok"), 50); return "w"; }, reset() {}, remove() {} };`,
    });
  const drawn = (page: Page) =>
    page.evaluate(() => (window as unknown as { drawn: boolean[] }).drawn);

  test("Try again makes a new request, and only one widget is drawn", async ({ page }) => {
    await page.clock.install();
    await stubJoinApi(page);
    const asked = await hangFirst(page);
    await openJoin(page);
    await fillJoin(page, "phone");
    await expect.poll(() => asked.length).toBe(1);
    await page.clock.fastForward(15_000);
    await page.getByRole("button", { name: "Try the check again" }).click();
    await expect.poll(() => asked.length).toBe(2);
    await expect(sendButton(page, "phone")).toBeEnabled();
    await arrive(asked[0]!).catch(() => undefined); // the first one turns up after all
    await page.waitForTimeout(200);
    expect(await drawn(page)).toEqual([true]);
    await sendButton(page, "phone").click();
    await expect(page.getByTestId("join-otp")).toBeVisible();
  });

  test("closing and opening Join again makes a new request", async ({ page }) => {
    await page.clock.install();
    await stubJoinApi(page);
    const asked = await hangFirst(page);
    await openJoin(page);
    await expect.poll(() => asked.length).toBe(1);
    await page.clock.fastForward(15_000);
    await expect(page.getByRole("button", { name: "Try the check again" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await openJoinAgain(page);
    await expect.poll(() => asked.length).toBe(2);
    await fillJoin(page, "phone");
    await expect(sendButton(page, "phone")).toBeEnabled();
  });

  const openJoinAgain = async (page: Page) => {
    await page
      .getByTestId("rewards-pitch")
      .getByRole("button", { name: "Join, it’s free" })
      .click();
    await sheetSettled(page);
  };

  test("a late pass keeps a keyboard user's place on the button", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 308 });
    await stubJoinApi(page);
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.turnstile = {
        render: (_el: HTMLElement, opts: unknown) => ((w.check = opts), "held"),
        reset() {},
        remove() {},
      };
    });
    const call = (name: string) =>
      page.evaluate((n) => {
        (window as unknown as { check: Record<string, (t: string) => void> }).check[n]!("tok");
      }, name);
    await openJoin(page);
    await call("error-callback");
    const button = page.locator(".pfoot button");
    await button.focus();
    await call("callback");
    await expect(button).toHaveText("Text me a code");
    await expect(button).toBeDisabled();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("opacity", "0.4");
  });
});

test.describe("choosing a mobile number or email", () => {
  for (const keypad of ["none", "shortens", "covers"] as const) {
    test(`both choices and the question are in view on open (keypad: ${keypad})`, async ({
      page,
    }) => {
      const size = { width: 390, height: 844 };
      await stubJoinApi(page);
      if (keypad === "covers") await stubVisualViewport(page);
      await openJoin(page);
      await expect(contactField(page, "phone")).toBeFocused();
      if (keypad !== "none") await moveKeypad(page, keypad, size, true);
      const group = page.getByRole("group", { name: "How do you want to join?" });
      await expect(async () => {
        const top = (await page.locator(".pbody").boundingBox())!.y;
        const foot = (await page.locator(".pfoot").boundingBox())!.y;
        for (const el of [
          group.getByText("How do you want to join?"),
          group.getByRole("button", { name: "Mobile number", pressed: true }),
          group.getByRole("button", { name: "Email", pressed: false }),
        ]) {
          const box = (await el.boundingBox())!;
          expect(box.y).toBeGreaterThanOrEqual(top);
          expect(box.y + box.height).toBeLessThanOrEqual(foot);
        }
      }).toPass({ timeout: 5_000 });
    });
  }

  test("Sign in asks too", async ({ page }) => {
    await stubJoinApi(page);
    await openJoin(page);
    await page.getByRole("button", { name: "Already a member? Sign in" }).click();
    const group = page.getByRole("group", { name: "How do you want to sign in?" });
    await expect(group.getByText("How do you want to sign in?")).toBeVisible();
    await expect(group.getByRole("button")).toHaveText(["Mobile number", "Email"]);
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
    [390, 844],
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

  for (const [width, height] of [
    [375, 667],
    [320, 568],
  ] as const) {
    for (const keypad of ["shortens", "covers"] as const) {
      const setKeypad = (page: Page, up: boolean) =>
        moveKeypad(page, keypad, { width, height }, up);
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
          // The agreement scrolls with the form. Only submit stays fixed.
          const clear = async () => {
            await expect(agreement).toHaveCSS("position", "static");
            const foot = (await page.locator(".pfoot").boundingBox())!;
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

test.describe("every Join error is in view without scrolling", () => {
  const RATE_LIMITED = "Too many codes requested. Wait a few minutes, then try again.";
  const BAD_DATE = "That date doesn’t exist. Check the month and day.";
  const LOCKED = "Too many wrong codes. Wait 15 minutes, then ask for a new code.";
  const NUMBER =
    "This preview only accepts the reserved demo numbers. Use one from your test list.";
  const ADDRESS =
    "This preview only sends codes to approved email addresses. Use one from your test list.";

  const refuse = (page: Page, path: string, code: string, status = 422) =>
    page.route(`**/api/v1/rewards/${path}`, (route) =>
      json(route, status, { error: code, code, message: "x" }),
    );

  async function openSignin(page: Page, method: Method) {
    await openJoin(page);
    await page.getByRole("button", { name: "Already a member? Sign in" }).click();
    await page.getByTestId(`join-method-${method}`).click();
    await contactField(page, method).fill(method === "phone" ? PHONE : EMAIL);
  }

  async function sendCode(page: Page, code: string) {
    await page.getByLabel("6-digit code").fill(code);
    await page.getByRole("button", { name: "Verify" }).click();
  }

  interface Case {
    name: string;
    text: string;
    /** Everything up to the tap that brings up the error. */
    fill: (page: Page) => Promise<void>;
    tap: (page: Page) => Promise<void>;
    /** The id of the field it's about; none when it isn't about one. */
    field?: string;
    /** Pinned above the button. */
    pinned?: boolean;
  }

  const join = (method: Method, dob?: Dob) => async (page: Page) => {
    await openJoin(page, method);
    await fillJoin(page, method, dob);
  };
  const tapSend = (method: Method) => (page: Page) => sendButton(page, method).click();

  const cases: Case[] = [
    ...(["phone", "email"] as const).map((method) => ({
      name: `a date that doesn't exist (${method})`,
      text: BAD_DATE,
      fill: join(method, ["02", "30", "1995"]),
      tap: tapSend(method),
      field: "dobM",
    })),
    {
      name: "a year in the future",
      text: "Check the year.",
      fill: join("phone", ["01", "15", "2999"]),
      tap: tapSend("phone"),
      field: "dobY",
    },
    {
      name: "a refused number",
      text: NUMBER,
      fill: async (page) => {
        await refuse(page, "signup", "sandbox_number_not_allowed");
        await join("phone")(page);
      },
      tap: tapSend("phone"),
      field: "suPhone",
    },
    {
      name: "a refused email",
      text: ADDRESS,
      fill: async (page) => {
        await refuse(page, "signup", "sandbox_email_not_allowed");
        await join("email")(page);
      },
      tap: tapSend("email"),
      field: "suSignInEmail",
    },
    {
      name: "too many codes",
      text: RATE_LIMITED,
      fill: async (page) => {
        await refuse(page, "signup", "otp_rate_limited", 429);
        await join("phone")(page);
      },
      tap: tapSend("phone"),
      pinned: true,
    },
    {
      name: "no connection, by email",
      text: "We couldn’t reach Rewards. Check your connection and try again.",
      fill: async (page) => {
        await page.route("**/api/v1/rewards/signup", (route) => route.abort());
        await join("email")(page);
      },
      tap: tapSend("email"),
      pinned: true,
    },
    {
      name: "a failed human check",
      text: "We couldn’t confirm you’re human. Try again.",
      fill: async (page) => {
        await refuse(page, "signup", "turnstile_failed");
        await join("phone")(page);
      },
      tap: tapSend("phone"),
    },
    {
      name: "under 21",
      text: "Come see us when you hit the big 2‑1.",
      fill: join("phone", ["06", "15", "2010"]),
      tap: tapSend("phone"),
    },
    {
      name: "a refused number on Sign in",
      text: NUMBER,
      fill: async (page) => {
        await refuse(page, "otp", "sandbox_number_not_allowed");
        await openSignin(page, "phone");
      },
      tap: tapSend("phone"),
      field: "suPhone",
    },
    {
      name: "too many codes on Sign in by email",
      text: RATE_LIMITED,
      fill: async (page) => {
        await refuse(page, "otp", "otp_rate_limited", 429);
        await openSignin(page, "email");
      },
      tap: tapSend("email"),
      pinned: true,
    },
    {
      name: "a wrong code",
      text: WRONG_CODE,
      fill: (page) => toCodeStep(page),
      tap: (page) => sendCode(page, "111111"),
      field: "otp",
    },
    {
      name: "too many wrong codes",
      text: LOCKED,
      fill: async (page) => {
        await refuse(page, "otp/verify", "otp_locked", 429);
        await toCodeStep(page, "email");
      },
      tap: (page) => sendCode(page, "111111"),
      pinned: true,
    },
    {
      name: "a new code needs the birth date again",
      text: "Enter your birth date again and confirm the check below to get a new code.",
      fill: (page) => toCodeStep(page),
      tap: (page) => page.getByRole("button", { name: "Send a new code" }).click(),
      field: "dobM",
    },
    {
      name: "a new sign-in code needs the check again",
      text: "Confirm the check below to get a new code.",
      fill: async (page) => {
        await openSignin(page, "phone");
        await sendButton(page, "phone").click();
        await expect(page.getByTestId("join-otp")).toBeVisible();
      },
      tap: (page) => page.getByRole("button", { name: "Send a new code" }).click(),
    },
  ];

  /**
   * By position: the whole message is inside the sheet's scrolling area and the part of the page
   * still showing, with nothing (the pinned button) drawn over it.
   */
  async function expectInView(page: Page, message: Locator, visibleHeight: number) {
    await expect(async () => {
      const seen = await message.evaluate((el) => {
        const { top, bottom, left, right } = el.getBoundingClientRect();
        const body = el.closest(".pbody")!.getBoundingClientRect();
        const x = (left + right) / 2;
        return {
          top,
          bottom,
          bodyTop: body.top,
          bodyBottom: body.bottom,
          uncovered: [top + 2, (top + bottom) / 2, bottom - 2].every((y) => {
            const hit = document.elementFromPoint(x, y);
            return hit !== null && el.contains(hit);
          }),
        };
      });
      expect(seen.top).toBeGreaterThanOrEqual(seen.bodyTop);
      expect(seen.bottom).toBeLessThanOrEqual(Math.min(seen.bodyBottom, visibleHeight));
      expect(seen.uncovered, "nothing covers it").toBe(true);
    }).toPass({ timeout: 3_000 });
  }

  /** Announced as an alert, or read out because focus is on it or on the field it describes. */
  async function expectHeardOnce(message: Locator) {
    const ways = await message.evaluate((el) => {
      const active = document.activeElement;
      const described = (active?.getAttribute("aria-describedby") ?? "").split(" ");
      return {
        alert: el.closest('[role="alert"], [role="status"], [aria-live]') !== null,
        focus: active === el || (el.id !== "" && described.includes(el.id)),
      };
    });
    expect(Number(ways.alert) + Number(ways.focus), JSON.stringify(ways)).toBe(1);
  }

  for (const [width, height] of [
    [390, 844],
    [320, 568],
  ] as const) {
    for (const keypad of ["away", "shortens", "covers"] as const) {
      const where = keypad === "away" ? "no keypad" : `the keypad ${keypad} the page`;
      for (const c of cases) {
        test(`${c.name}: ${width}x${height}, ${where}`, async ({ page }) => {
          await stubJoinApi(page);
          if (keypad === "covers") await stubVisualViewport(page);
          await page.setViewportSize({ width, height });
          await c.fill(page);
          if (keypad !== "away") await moveKeypad(page, keypad, { width, height }, true);
          await c.tap(page);

          const message = page.getByTestId("sheet").getByText(c.text, { exact: true });
          await expect(message).toHaveCount(1);
          await expectInView(page, message, keypad === "away" ? height : height - KEYPAD);
          await expectHeardOnce(message);

          const marked = page.getByTestId("sheet").locator('[aria-invalid="true"]');
          if (c.field) {
            const field = page.locator(`#${c.field}`);
            await expect(field).toBeFocused();
            await expect(field).toHaveAttribute("aria-invalid", "true");
            await expect(field).toHaveAccessibleDescription(c.text);
            await expectInView(page, field, keypad === "away" ? height : height - KEYPAD);
          } else {
            await expect(marked).toHaveCount(0);
          }
          if (c.pinned) {
            // It stays put however the form is scrolled, and the button is still all there.
            for (const to of [0, 10_000]) {
              await page.locator(".pbody").evaluate((el, y) => el.scrollTo(0, y), to);
              await expectInView(page, message, keypad === "away" ? height : height - KEYPAD);
            }
            await expect(page.locator(".pfoot").getByRole("button")).toBeInViewport({ ratio: 1 });
          }
        });
      }
    }
  }

  test("clearing a pinned error releases its space while the keypad stays open", async ({
    page,
  }) => {
    await stubJoinApi(page);
    await stubVisualViewport(page);
    await refuse(page, "signup", "otp_rate_limited", 429);
    await join("phone")(page);
    await moveKeypad(page, "covers", { width: 390, height: 844 }, true);
    await tapSend("phone")(page);
    await expect(page.locator(".pmsg")).toBeVisible();
    const reserved = () =>
      page
        .locator(".pbody")
        .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue("--dock-height")));
    const footer = (await page.locator(".pfoot").boundingBox())!;
    await expect.poll(reserved).toBeGreaterThan(footer.height);
    await page.getByTestId("join-method-email").click();
    await expect(page.locator(".pmsg")).toHaveCount(0);
    await expect.poll(reserved).toBeCloseTo(footer.height);
  });

  test("an error on the field already in use is announced, as focus doesn't move", async ({
    page,
  }) => {
    await stubJoinApi(page);
    await refuse(page, "signup", "sandbox_number_not_allowed");
    await page.setViewportSize({ width: 320, height: 568 });
    await openJoin(page);
    await fillJoin(page, "phone");
    await expect(sendButton(page, "phone")).toBeEnabled();
    await contactField(page, "phone").press("Enter");
    const message = page.getByRole("alert").filter({ hasText: NUMBER });
    await expect(message).toHaveText(NUMBER);
    await expect(contactField(page, "phone")).toBeFocused();
    await expect(contactField(page, "phone")).toHaveAttribute("aria-invalid", "true");
    await expectInView(page, message, 568);
  });

  test("the same bad date twice is pointed out twice", async ({ page }) => {
    await stubJoinApi(page);
    await join("phone", ["02", "30", "1995"])(page);
    for (let i = 0; i < 2; i += 1) {
      await sendButton(page, "phone").click();
      await expect(page.locator("#dobM")).toBeFocused();
      await expectInView(page, page.getByTestId("join-error"), 844);
      await page.locator(".pbody").evaluate((el) => el.scrollTo(0, 10_000));
    }
    await fillDob(page, ADULT);
    await sendButton(page, "phone").click();
    await expect(page.getByTestId("join-otp")).toBeVisible();
    await expect(page.getByTestId("join-error")).toHaveCount(0);
  });

  for (const method of ["phone", "email"] as const) {
    test(`switching is off while a ${method} Join is pending, and a late refusal is in view`, async ({
      page,
    }) => {
      await stubJoinApi(page);
      await page.setViewportSize({ width: 320, height: 568 });
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      const code = method === "phone" ? "sandbox_number_not_allowed" : "sandbox_email_not_allowed";
      await page.route("**/api/v1/rewards/signup", async (route) => {
        await held;
        await json(route, 422, { error: code, code, message: "x" });
      });
      await join(method)(page);
      await sendButton(page, method).click();
      await expect(page.getByRole("button", { name: "Sending…" })).toBeVisible();
      await expect(page.getByTestId("join-method-phone")).toBeDisabled();
      await expect(page.getByTestId("join-method-email")).toBeDisabled();
      await expect(page.getByRole("button", { name: "Already a member? Sign in" })).toBeDisabled();
      answer();
      await expect(page.getByTestId("join-error")).toHaveText(
        method === "phone" ? NUMBER : ADDRESS,
      );
      await expectInView(page, page.getByTestId("join-error"), 568);
      await expect(contactField(page, method)).toBeFocused();
      await expect(page.getByTestId("join-method-email")).toBeEnabled();
    });
  }

  test("a late success verifies the number the code went to", async ({ page }) => {
    const calls = await stubJoinApi(page);
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/v1/rewards/signup", async (route) => {
      await held;
      await route.fallback();
    });
    await join("phone")(page);
    await sendButton(page, "phone").click();
    await expect(page.getByTestId("join-method-email")).toBeDisabled();
    await contactField(page, "phone").fill("6710000009");
    answer();
    await expect(page.getByTestId("join-otp")).toContainText("(671) 000-0000");
    await sendCode(page, CODE);
    await expect(page.getByTestId("join-done")).toBeVisible();
    expect(calls.at(-1)!.body).toEqual({ phone: `+1${PHONE}`, code: CODE });
  });

  for (const keypad of ["shortens", "covers"] as const) {
    test(`fixing the date clears its error and leaves the fields where they are (the keypad ${keypad} the page)`, async ({
      page,
    }) => {
      const size = { width: 320, height: 568 };
      await stubJoinApi(page);
      if (keypad === "covers") await stubVisualViewport(page);
      await page.setViewportSize(size);
      await join("phone", ["02", "30", "1995"])(page);
      await moveKeypad(page, keypad, size, true);
      await sendButton(page, "phone").click();
      await expectInView(page, page.getByTestId("join-error"), 568 - KEYPAD);
      const month = page.locator("#dobM");
      const before = (await month.boundingBox())!.y;
      await month.press("Backspace");
      await expect(page.getByTestId("join-error")).toHaveCount(0);
      await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);
      await expect(month).toBeFocused();
      expect(Math.abs((await month.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
    });

    test(`"You're in" starts at its top when the keypad ${keypad} the page`, async ({ page }) => {
      const size = { width: 320, height: 568 };
      await stubJoinApi(page);
      if (keypad === "covers") await stubVisualViewport(page);
      await page.setViewportSize(size);
      await toCodeStep(page);
      await moveKeypad(page, keypad, size, true);
      await sendCode(page, CODE);
      await expect(page.getByRole("button", { name: "Done" })).toBeFocused();
      expect(await page.locator(".pbody").evaluate((el) => el.scrollTop)).toBe(0);
      await expectInView(page, page.getByTestId("join-done").locator(".ok"), 568 - KEYPAD);
    });
  }
});

// On macOS WebKit, Option-Tab includes checkboxes, buttons and links in the tab order.
const tabKey = (browserName: string) =>
  browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

async function settledBox(target: Locator) {
  await expect(target).toBeFocused();
  return target.evaluate(async (el) => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    let previous = el.getBoundingClientRect().top;
    for (let i = 0; i < 60; i++) {
      await frame();
      const { top, bottom, width, height } = el.getBoundingClientRect();
      if (top === previous) return { top, bottom, width, height };
      previous = top;
    }
    throw new Error("Focus scroll did not settle");
  });
}

for (const [width, height, covered] of [
  [390, 844, false],
  [390, 844, true],
  [1280, 800, false],
] as const) {
  test(`Join keyboard focus clears the dock at ${width}px (overlay keypad: ${covered})`, async ({
    page,
    browserName,
  }) => {
    await stubJoinApi(page);
    await page.setViewportSize({ width, height });
    if (covered) await stubVisualViewport(page);
    await openJoin(page);
    await expect(page.locator("#suPhone")).toBeFocused();
    if (covered) await moveKeypad(page, "covers", { width, height }, true);
    const body = page.locator(".pbody");
    const dock = page.locator(covered ? ".pfoot" : ".pdock");
    const fields = page.locator(".su .dob input, .su .check input, .su a, #suEmail, .su > button");
    expect(await fields.count()).toBeGreaterThanOrEqual(12);
    for (const field of await fields.all()) {
      await page.keyboard.press(tabKey(browserName));
      const box = await settledBox(field);
      expect(box.top).toBeGreaterThanOrEqual((await body.boundingBox())!.y);
      const pinned = (await dock.boundingBox())!;
      expect(box.bottom).toBeLessThanOrEqual(pinned.y);
      expect(pinned.y + pinned.height).toBeLessThanOrEqual(height - (covered ? KEYPAD : 0));
    }
    await page.keyboard.press(tabKey(browserName));
    const terms = await settledBox(page.locator(".pagree a[href='/terms']"));
    expect(Math.min(terms.width, terms.height)).toBeGreaterThanOrEqual(44);
    expect(terms.bottom).toBeLessThanOrEqual((await page.locator(".pfoot").boundingBox())!.y);
  });
}

for (const live of [false, true]) {
  test(`Rewards footer focus clears the fixed tabs with ${live ? "a live drawing" : "no live drawing"}`, async ({
    page,
    browserName,
  }) => {
    await stubJoinApi(page);
    const items = catalogItems().map((item) =>
      item.kind === "raffle" ? { ...item, entries_open: live, raffle_notice: null } : item,
    );
    await stubCatalog(page, () => catalogBody(items));
    await page.goto("/rewards");
    await expect(page.getByTestId("rung-raffle-canopy")).toBeVisible();
    const links = page.locator(".foot > p:first-child a");
    await expect(links).toHaveCount(live ? 4 : 3);
    await expect(links.filter({ hasText: "Official Rules" })).toHaveCount(live ? 1 : 0);
    await links.first().focus();
    for (const [i, link] of (await links.all()).entries()) {
      if (i) await page.keyboard.press(tabKey(browserName));
      const box = await settledBox(link);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual((await page.locator(".tabbar").boundingBox())!.y);
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
  });
}

test("Shift+Tab keeps Rewards links below the sticky header", async ({ page, browserName }) => {
  await stubJoinApi(page);
  await page.goto("/rewards");
  const categories = page.getByTestId("shop-categories").getByRole("link");
  await categories.nth(1).focus();
  await categories.first().evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top + 8));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.keyboard.press("Shift+" + tabKey(browserName));
  const box = await settledBox(categories.first());
  const headerBottom = await page
    .locator(".top")
    .evaluate((el) => el.getBoundingClientRect().bottom);
  expect(box.top).toBeGreaterThanOrEqual(headerBottom);
});

async function contrast(target: Locator, property: "color" | "borderTopColor") {
  return target.evaluate((el, property) => {
    const rgb = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const blend = (fg: number[], bg: number[], opacity = 1) => {
      const alpha = (fg[3] ?? 1) * opacity;
      return bg.map((channel, i) => channel * (1 - alpha) + fg[i] * alpha);
    };
    const background = (node: Element | null): number[] =>
      node
        ? blend(rgb(getComputedStyle(node).backgroundColor), background(node.parentElement))
        : [255, 255, 255];
    const luminance = (channels: number[]) =>
      channels.reduce((sum, channel, i) => {
        const c = channel / 255;
        return (
          sum +
          [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        );
      }, 0);
    const style = getComputedStyle(el);
    const bg = background(el);
    const a = luminance(blend(rgb(style[property]), bg, Number(style.opacity)));
    const b = luminance(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, property);
}

test("Join identifies birth date parts and maintains input boundary contrast", async ({ page }) => {
  await stubJoinApi(page);
  await openJoin(page);
  expect(
    await page
      .locator(".dob input")
      .evaluateAll((inputs) => inputs.map((input) => input.getAttribute("autocomplete"))),
  ).toEqual(["bday-month", "bday-day", "bday-year"]);
  for (const field of await page.locator("#suPhone, .dob input, #suEmail").all()) {
    const boundary =
      (await field.getAttribute("id")) === "suPhone" ? page.locator(".phone") : field;
    await field.blur();
    const normal = await boundary.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(await contrast(boundary, "borderTopColor")).toBeGreaterThanOrEqual(3);
    await field.focus();
    expect(await contrast(boundary, "borderTopColor")).toBeGreaterThanOrEqual(3);
    await field.blur();
    await field.evaluate((el) => el.setAttribute("disabled", ""));
    expect(await contrast(boundary, "borderTopColor")).toBeGreaterThanOrEqual(3);
    await field.evaluate((el) => {
      el.removeAttribute("disabled");
      el.setAttribute("aria-invalid", "true");
    });
    await expect(boundary).not.toHaveCSS("border-top-color", normal);
    expect(await contrast(boundary, "borderTopColor")).toBeGreaterThanOrEqual(3);
    await field.evaluate((el) => el.removeAttribute("aria-invalid"));
  }
  const email = page.locator("#suEmail");
  const normal = await email.evaluate((el) => getComputedStyle(el).borderTopColor);
  await page.route("**/api/v1/rewards/signup", (route) =>
    json(route, 422, { error: "invalid_email", code: "invalid_email" }),
  );
  await fillJoin(page, "phone");
  await email.pressSequentially("incomplete");
  await email.press("Tab");
  await expect(email).toHaveCSS("border-top-color", normal);
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("join-error")).toHaveCount(0);
  await sendButton(page, "phone").click();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAttribute("aria-describedby", "join-error");
  await expect(page.getByTestId("join-error")).toHaveText(
    "Enter a valid email address or leave it blank.",
  );
  await email.blur();
  await expect(email).not.toHaveCSS("border-top-color", normal);
  expect(await contrast(email, "borderTopColor")).toBeGreaterThanOrEqual(3);
});

test("Shop counts retain contrast on selected and unselected chips", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubJoinApi(page);
  await page.goto("/rewards/shop/hats");
  for (const selector of ['[aria-current="page"]', ":not([aria-current])"]) {
    const count = page.locator(`.chip${selector} .num`).first();
    await expect(count).toBeVisible();
    expect(await contrast(count, "color")).toBeGreaterThanOrEqual(4.5);
  }
});

test("a Terms detour keeps Join in memory and the birth date out of storage", async ({ page }) => {
  await stubJoinApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openJoin(page);
  await fillJoin(page, "phone");
  await page.getByTestId("join-agreement").getByRole("link", { name: "Terms" }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goBack();
  await sheetSettled(page);
  await expect(page.locator("#dobY")).toHaveValue(ADULT[2]);
  await expect(page.locator("#suAttest")).toBeChecked();
  await expect(page.getByTestId("join-sms-opt-in")).not.toBeChecked();
  const persisted = await page.evaluate(() => ({
    entry: history.state.usr,
    storage: JSON.stringify([localStorage, sessionStorage]),
  }));
  expect(persisted.entry).toEqual({ sheet: expect.any(String) });
  expect(persisted.storage.replace(/\b\d{13}\b/g, "")).not.toContain(ADULT[2]);
});

/**
 * Real taps on every word of the Join form. A capture listener records which control each tap
 * reaches (and cancels it, so nothing navigates or toggles); it must be the word's own link, button
 * or box label, or none for plain text. Safari moves a near miss to a nearby link or field, which
 * hit-testing alone can't show.
 */
async function sweepTaps(
  page: Page,
  root = "[data-testid='sheet']",
  scroller = ".pbody",
  // Links a plain word beside them may reach: links inside a sentence, which the browser's tap
  // snapping takes from the word next to them. A link's own words must still reach that link.
  exempt = "",
) {
  await page.evaluate((exemptSel) => {
    const ids = new WeakMap<Element, number>();
    let next = 1;
    const w = window as unknown as {
      ownerId: (el: Element | null) => number;
      lastTap: number | null;
      lastExempt: boolean;
    };
    w.ownerId = (el) => {
      const owner = el?.closest("a, button, label, input, [role='button']");
      if (!owner) return 0;
      if (!ids.has(owner)) ids.set(owner, next++);
      return ids.get(owner)!;
    };
    w.lastTap = null;
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target as Element;
        w.lastTap = w.ownerId(target);
        w.lastExempt = !!exemptSel && !!target.closest("a")?.matches(exemptSel);
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  }, exempt);
  const body = page.locator(scroller ? `${root} ${scroller}` : root);
  const misses: string[] = [];
  const height = await body.evaluate((el) => el.scrollHeight);
  for (let top = 0; top < height; top += 200) {
    await body.evaluate((el, y) => (el.scrollTop = y), top);
    const words = await page.locator(root).evaluate((sheet, scrollerSel) => {
      const w = window as unknown as { ownerId: (el: Element | null) => number };
      const found: { word: string; x: number; y: number; owner: number }[] = [];
      const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent || parent.closest("[hidden], .vh")) continue;
        const owner = parent.closest("a, button, label, input, [role='button']");
        // A button waiting on the form (aria-disabled) takes no taps of its own.
        if (owner?.matches("[aria-disabled='true'], :disabled")) continue;
        const text = node.textContent ?? "";
        // Words only: a lone mark of punctuation right after a link is part of that link's reach.
        for (const word of text.matchAll(/[\p{L}\p{N}][^\s]*/gu)) {
          const range = document.createRange();
          range.setStart(node, word.index!);
          range.setEnd(node, word.index! + word[0].length);
          for (const rect of range.getClientRects()) {
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            const hit = document.elementFromPoint(x, y);
            const view = document.querySelector(scrollerSel)!.getBoundingClientRect();
            // Only words actually on screen at this scroll: not under the handle, the pinned
            // dock (unless they're in it), cut off by the top of the scroller or past its bottom.
            if (
              !hit ||
              y < view.top + rect.height / 2 ||
              y > view.bottom - rect.height / 2 ||
              !hit.closest(scrollerSel) ||
              (hit.closest(".pdock") && !parent.closest(".pdock"))
            )
              continue;
            found.push({ word: word[0], x, y, owner: w.ownerId(parent) });
          }
        }
      }
      return found;
    }, scroller || root);
    for (const { word, x, y, owner } of words) {
      await page.evaluate(() => ((window as unknown as { lastTap: null }).lastTap = null));
      await page.touchscreen.tap(x, y);
      const [got, exempted] = await page.evaluate(() => {
        const w = window as unknown as { lastTap: number | null; lastExempt: boolean };
        return [w.lastTap, w.lastExempt] as const;
      });
      if (got !== null && got !== owner && !(owner === 0 && exempted))
        misses.push(`"${word}" at ${Math.round(x)},${Math.round(y)}`);
    }
  }
  return misses;
}

test.describe("only the links, boxes and buttons on Join take taps", () => {
  test.use({ hasTouch: true });
  for (const width of [320, 390]) {
    for (const method of ["phone", "email"] as const) {
      test(`${method} at ${width}px`, async ({ page }) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        await stubJoinApi(page);
        await openJoin(page, method);
        await page.evaluate(() => document.fonts.ready);
        // Terms and Privacy under each consent box: own row, full 44px.
        const rows = page.locator(".check + .legal-row");
        await expect(rows).toHaveCount(method === "phone" ? 2 : 1);
        for (const link of await rows.getByRole("link").all()) {
          expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        expect(await sweepTaps(page)).toEqual([]);
      });
    }
  }
});

test.describe("Tab through a pending human check in its own frame", () => {
  // The real widget never finishes here (nothing answers it), and it may put its frame inside a
  // shadow root, in which case the page reports the root's host, a div in the check, as focused.
  for (const [width, shadow] of [
    [320, false],
    [390, false],
    [390, true],
  ] as const) {
    test(`keeps it above the pinned button at ${width}px${shadow ? ", frame in a shadow root" : ""}`, async ({
      page,
      browserName,
    }) => {
      // Safari's Tab skips buttons and links unless Option is held (or the setting is on).
      const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      // A cross-origin frame with three controls, like the real widget.
      await page.route("https://challenges.cloudflare.com/e2e-check/**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<button>Verify</button><br><button>Privacy</button><br><button>Help</button>",
        }),
      );
      await page.addInitScript((inShadow) => {
        (window as unknown as { turnstile: unknown }).turnstile = {
          render(el: HTMLElement) {
            const frame = document.createElement("iframe");
            frame.src = "https://challenges.cloudflare.com/e2e-check/widget";
            frame.title = "Human check";
            frame.style.cssText = "width:300px;height:65px;border:0";
            if (inShadow) {
              const host = document.createElement("div");
              host.attachShadow({ mode: "open" }).append(frame);
              el.append(host);
            } else el.append(frame);
            return "w1";
          },
          reset() {},
          remove() {},
        };
      }, shadow);
      await stubJoinApi(page);
      await openJoin(page);
      const frame = page.frameLocator('iframe[title="Human check"]');
      await expect(frame.getByRole("button", { name: "Help" })).toBeAttached();
      // Start on the last link before the check, then Tab into the frame and through it.
      await page
        .locator(".check + .legal-row")
        .last()
        .getByRole("link", { name: "Privacy" })
        .focus();
      // Scroll so that link sits just above the pinned button and the check is hidden under it.
      await page.locator('[data-testid="sheet"] .pbody').evaluate((body) => {
        const rows = body.querySelectorAll<HTMLElement>(".check + .legal-row");
        const link = rows[rows.length - 1]!.querySelector<HTMLElement>("a[href='/privacy']")!;
        const dock = body.querySelector<HTMLElement>(".pdock")!;
        body.scrollTop +=
          link.getBoundingClientRect().bottom - dock.getBoundingClientRect().top + 2;
      });
      const hidden = (await page.locator('iframe[title="Human check"]').boundingBox())!;
      const dockTop = (await page.locator(".pdock").boundingBox())!.y;
      expect(hidden.y + hidden.height).toBeGreaterThan(dockTop);
      for (const name of ["Verify", "Privacy", "Help"]) {
        await page.keyboard.press(tab);
        await expect(frame.getByRole("button", { name })).toBeFocused();
        await expect
          .poll(
            async () => {
              const box = (await page.locator('iframe[title="Human check"]').boundingBox())!;
              const dock = (await page.locator(".pdock").boundingBox())!;
              return box.y + box.height <= dock.y + 0.5;
            },
            { message: name },
          )
          .toBe(true);
      }
    });
  }
});

test.describe("the Rewards points guide keeps taps on its words", () => {
  test.use({ hasTouch: true });
  for (const width of [320, 390, 768, 1280]) {
    test(`at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await stubCatalog(page);
      await page.goto("/rewards");
      const guide = page.getByTestId("points-guide");
      await expect(guide).toContainText("pts.");
      await guide.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      expect(await sweepTaps(page, "[data-testid='points-guide']", "")).toEqual([]);
    });
  }
});

async function checkLegalAreas(body: Locator) {
  // Allow the queued fit and the resize observer to run before reading the tap areas.
  await body.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const areas = await body.evaluate((el) =>
    [...el.querySelectorAll("a")].map((a) => ({
      name: a.textContent,
      pad: getComputedStyle(a).paddingTop,
      tight: a.classList.contains("tight"),
      boxes: [...a.getClientRects()].map((r) => [r.left, r.top, r.right, r.bottom]),
    })),
  );
  for (let i = 0; i < areas.length; i++)
    for (let j = i + 1; j < areas.length; j++)
      for (const [l1, t1, r1, b1] of areas[i].boxes)
        for (const [l2, t2, r2, b2] of areas[j].boxes)
          expect(
            l1 < r2 && l2 < r1 && t1 < b2 && t2 < b1,
            `${areas[i].name} / ${areas[j].name}`,
          ).toBe(false);
  return areas;
}

async function checkLegalSpacing(body: Locator) {
  const gaps = await body.evaluate((el) =>
    [...el.querySelectorAll("p, li")].map((block) => {
      // The words' own boxes, not the links' padded tap areas.
      const words = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const bottoms: number[] = [];
      for (let node = words.nextNode(); node; node = words.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) if (r.width) bottoms.push(Math.round(r.bottom));
      }
      const tops = [...new Set(bottoms)]
        .sort((a, b) => a - b)
        .filter((top, i, all) => i === 0 || top - all[i - 1] > 4);
      return tops.slice(1).map((top, i) => top - tops[i]);
    }),
  );
  for (const block of gaps)
    if (block.length) expect(Math.max(...block) - Math.min(...block)).toBeLessThanOrEqual(1);
  return gaps;
}

test("legal links stay separate when the body font arrives before the display font", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page);
  // The second link wraps differently in Schibsted without changing the paragraph's height.
  const terms = {
    markdown:
      "Read [Current Rewards Rules](/rules) and [Privacy Policy](/privacy) " +
      "to learn how we handle your information and how to enter each drawing.",
    updated_at: null,
  };
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    json(route, 200, { legal_pages: { terms, privacy: terms, official_rules: terms } }),
  );
  // Hold both real font requests until the fallback text has painted.
  const pending = new Map<string, Route>();
  for (const name of ["schibsted-grotesk", "oswald"]) {
    await page.route(`**/${name}-latin-wght-*.woff2`, (route) => {
      pending.set(name, route);
    });
  }
  await page.goto("/terms", { waitUntil: "domcontentloaded" });
  const body = page.getByTestId("legal-body");
  await expect(body.getByRole("link")).toHaveCount(2);
  await expect.poll(() => pending.size).toBe(2);
  await checkLegalAreas(body);

  await pending.get("schibsted-grotesk")!.continue();
  await page.evaluate(() => document.fonts.load('16px "Schibsted Grotesk"'));
  expect(await page.evaluate(() => document.fonts.status)).toBe("loading");
  const loading = await checkLegalAreas(body);
  expect(loading.map((link) => link.pad)).toEqual(["0px", "0px"]);

  await pending.get("oswald")!.continue();
  await page.evaluate(() => document.fonts.ready);
  const fitted = await checkLegalAreas(body);
  expect(fitted.map((link) => link.pad)).toEqual(["1px", "1px"]);
  expect((await checkLegalSpacing(body)).flat().length).toBeGreaterThanOrEqual(2);

  await page.setViewportSize({ width: 760, height: 844 });
  const wide = await checkLegalAreas(body);
  expect(wide.map((link) => link.pad)).toEqual(["10px", "10px"]);

  // A later failed load can settle the new fonts.ready without firing loadingdone in WebKit.
  await page.route("**/late.woff2", (route) => {
    pending.set("late", route);
  });
  await page.evaluate(() => {
    const face = new FontFace("Late", "url(/late.woff2)");
    document.fonts.add(face);
    void face.load().catch(() => {});
  });
  await expect.poll(() => pending.has("late")).toBe(true);
  await expect(body.getByRole("link").first()).toHaveCSS("padding-top", "0px");
  await pending.get("late")!.abort();
  await page.evaluate(() => document.fonts.ready);
  await expect(body.getByRole("link").first()).toHaveCSS("padding-top", "10px");
});

test("a keyboard-focused legal link keeps its focus ring on its own line", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 760, height: 844 });
  await stubCatalog(page);
  const terms = {
    markdown:
      "Points have no cash value and can't be sold or transferred. Read the " +
      "[Privacy Policy](/privacy) to see what we keep about you, and for how long, before you " +
      "join, and check the rules for each drawing before you enter it.",
    updated_at: null,
  };
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    json(route, 200, { legal_pages: { terms, privacy: terms, official_rules: terms } }),
  );
  await page.goto("/terms");
  const body = page.getByTestId("legal-body");
  const link = body.getByRole("link", { name: "Privacy Policy" });
  await page.evaluate(() => document.fonts.ready);
  await expect(link).toHaveCSS("padding-top", "10px");
  const line = () => link.evaluate((a) => a.getClientRects()[0]!.top + scrollY);
  const before = await line();
  for (let i = 0; i < 60; i++) {
    if (await link.evaluate((a) => a === document.activeElement)) break;
    // WebKit on macOS reaches links with Option+Tab.
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  }
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("padding-top", "0px");
  expect(await line()).toBe(before + 10);
  // Without padding the ring hugs the text, which is shorter than one line.
  const lineHeight = await body
    .locator("p")
    .first()
    .evaluate((p) => parseFloat(getComputedStyle(p).lineHeight));
  const box = (await link.boundingBox())!;
  expect(box.height).toBeLessThan(lineHeight);
});

test("a legal link focused during a resize gets the same tap area as the others", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 760, height: 844 });
  await stubCatalog(page);
  // Two links that open neighbouring paragraphs: their padded areas meet, but an
  // unpadded (focused) one alone would not, so a focused re-measure must still count it.
  const terms = {
    markdown:
      "[Official Rules](/rules) cover each drawing.\n\n" +
      "[Privacy Policy](/privacy) covers your information.",
    updated_at: null,
  };
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    json(route, 200, { legal_pages: { terms, privacy: terms, official_rules: terms } }),
  );
  await page.goto("/terms");
  const body = page.getByTestId("legal-body");
  await page.evaluate(() => document.fonts.ready);
  const links = body.getByRole("link");
  await expect(links).toHaveCount(2);
  expect((await checkLegalAreas(body)).map((link) => link.pad)).toEqual(["1px", "1px"]);
  const first = links.first();
  for (let i = 0; i < 60; i++) {
    if (await first.evaluate((a) => a === document.activeElement)) break;
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  }
  await expect(first).toBeFocused();
  await expect(first).toHaveCSS("padding-top", "0px");
  // A width change re-measures while the link is still focused.
  await page.setViewportSize({ width: 740, height: 844 });
  await checkLegalAreas(body);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect((await checkLegalAreas(body)).map((link) => link.pad)).toEqual(["1px", "1px"]);
});

test.describe("links in the legal pages take only their own taps", () => {
  test.use({ hasTouch: true });
  for (const width of [320, 390]) {
    for (const [path, live] of [
      ["/terms", false],
      ["/privacy", false],
      ["/rules", false],
      ["/terms", true],
      ["/privacy", true],
      ["/rules", true],
    ] as const) {
      test(`${path}${live ? " during a drawing" : ""} at ${width}px`, async ({ page }) => {
        test.setTimeout(120_000);
        // A tall window keeps every paragraph on screen, so each word gets a real tap.
        await page.setViewportSize({ width, height: 6000 });
        await stubCatalog(page, () =>
          catalogBody(
            catalogItems().map((item) => ({
              ...item,
              entries_open: live,
              // A demo notice hides the live summary; a real drawing has none.
              ...(live ? { raffle_notice: null } : {}),
            })),
          ),
        );
        const terms =
          "# Drops and prize drawings\n\n" +
          // A heading with two links that wraps onto two lines on a phone.
          "## [Member questions](/privacy) about drawings and the [Official Rules](/rules) for each\n\n" +
          "Points have no cash value and can't be sold or transferred. " +
          "Prize drawings run under their own [Official Rules](/rules), which say who can enter, how " +
          "winners are picked and when prizes must be collected. Read the [Privacy Policy](/privacy) " +
          "to see what we keep about you, and for how long, before you join.\n\n" +
          "- Free entry by mail is explained in the [Official Rules](/rules) for each drawing\n" +
          "- One entry per envelope, and the same chance as any other entry\n" +
          "- Enter a [prize drawing](/rules) I can win, or a [drawing](/rules) a friend picked\n\n" +
          // An email with a phone number on the line below: their tap areas would meet.
          "Questions? Write to [member-questions@example.com](mailto:member-questions@example.com) " +
          "[+1 (671) 000-0100](tel:+16710000100) any day of the week.";
        await page.route("**/api/v1/public/current_legal_pages", (route) =>
          route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              legal_pages: {
                terms: { markdown: terms, updated_at: null },
                privacy: { markdown: "# What we collect\n\nYour mobile number.", updated_at: null },
                official_rules: { markdown: "# Rules\n\nNo purchase necessary.", updated_at: null },
              },
              member_support: { email: null, phone: "(671) 000-0100", label: null },
            }),
          }),
        );
        await page.goto(path);
        const body = page.getByTestId("legal-body");
        await expect(body).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        // Links inside a sentence stay inline with a taller tap area, and their lines keep the
        // paragraph's rhythm: every line in a paragraph sits the same distance below the last.
        for (const link of await body.getByRole("link").all()) {
          await expect(link).toHaveCSS("display", "inline");
          await expect(link).toHaveCSS("margin-left", "0px");
        }
        // Each link has the full 10px unless its area would meet another link's; then 1px. The
        // padded areas of two links never meet, and an email with a phone number below it on
        // Terms is narrowed.
        const areas = await checkLegalAreas(body);
        for (const area of areas) expect(area.pad, area.name!).toBe(area.tight ? "1px" : "10px");
        if (path === "/terms") {
          expect(areas.some((area) => !area.tight)).toBe(true);
          expect(areas.find((area) => area.name?.startsWith("member-questions"))?.tight).toBe(true);
          // A web font arriving late can rewrap the links without resizing the text, which no
          // observer sees. Undo the fit the same quiet way; a finished font load refits them.
          await body.evaluate((el) =>
            el.querySelectorAll("a.tight").forEach((a) => a.classList.remove("tight")),
          );
          await page.evaluate(() => document.fonts.dispatchEvent(new Event("loadingdone")));
          await checkLegalAreas(body);
        }
        // A tap on any part of a link's own words always opens that link.
        const stolen = await body.evaluate((el) =>
          [...el.querySelectorAll("a")].flatMap((a) => {
            const range = document.createRange();
            range.selectNodeContents(a);
            return (
              [...range.getClientRects()]
                .filter((r) => r.width)
                // The middle and 2px inside each edge of every piece of the link's words.
                .flatMap((r) =>
                  [
                    [r.left + r.width / 2, r.top + r.height / 2],
                    [r.left + r.width / 2, r.top + 2],
                    [r.left + r.width / 2, r.bottom - 2],
                    [r.left + 2, r.top + r.height / 2],
                    [r.right - 2, r.top + r.height / 2],
                  ].map(([x, y]) => document.elementFromPoint(x, y)?.closest("a")),
                )
                .filter((hit) => hit !== a)
                .map(() => a.textContent)
            );
          }),
        );
        expect(stolen).toEqual([]);
        const gaps = await checkLegalSpacing(body);
        if (path === "/terms") expect(gaps.flat().length).toBeGreaterThan(0);
        if (live) await expect(page.locator(".legal-x")).toContainText("uses one set of Terms");
        // The whole page above the footer: Go home, the label, the text and "See also". A word
        // beside a link inside a sentence may reach that link; nothing else may.
        await page.evaluate(() => document.querySelector("footer")?.remove());
        expect(await sweepTaps(page, ".legal", "", ".legal-body a")).toEqual([]);
      });
    }
  }
});

test("See also moves between legal pages without reloading", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubCatalog(page);
  await page.route("**/api/v1/public/current_legal_pages", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        legal_pages: {
          terms: {
            markdown: "# Terms\n\nRead the [Privacy Policy](/privacy), then join.",
            updated_at: null,
          },
          privacy: {
            markdown: "# Privacy\n\nSee the [Terms](/terms). Then the [Terms](/terms) again",
            updated_at: null,
          },
          official_rules: { markdown: "# Rules\n\nNo purchase necessary.", updated_at: null },
        },
        member_support: { email: null, phone: "(671) 000-0100", label: null },
      }),
    }),
  );
  await page.goto("/terms");
  const body = page.getByTestId("legal-body");
  await expect(body.getByRole("link", { name: "Privacy Policy" })).toBeVisible();
  // "See also" moves inside the app; a mark on the window proves the page didn't reload.
  await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));
  await page.locator(".legal-x").getByRole("link", { name: "Privacy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
  await expect(body.getByRole("link", { name: "Terms" })).toHaveCount(2);
});
