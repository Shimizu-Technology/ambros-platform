// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { RewardsApiError, type RewardsApi } from "../lib/rewardsApi";
import type { TurnstileApi, TurnstileRenderOptions } from "../lib/turnstile";

// Turnstile is on in the preview: VITE_TURNSTILE_SITE_KEY is set and window.turnstile is stubbed.
interface Widget {
  id: string;
  container: HTMLElement;
  opts: TurnstileRenderOptions;
}
let widgets: Widget[] = [];
let removed: string[] = [];

beforeEach(() => {
  widgets = [];
  removed = [];
  vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "synthetic-site-key");
  const api: TurnstileApi = {
    render: (container, opts) => {
      const id = `w${widgets.length + 1}`;
      widgets.push({ id, container, opts });
      return id;
    },
    reset: vi.fn(),
    remove: (id) => removed.push(id),
  };
  window.turnstile = api;
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  delete window.turnstile;
});

const sent = {
  status: "otp_sent" as const,
  message: "",
  preview_mode: true,
  expires_in_seconds: 600,
};

function fakeApi(): RewardsApi {
  return {
    available: true,
    redemptions: vi.fn(),
    history: vi.fn(),
    redeem: vi.fn(),
    cancelRedemption: vi.fn(),
    bookPrize: vi.fn(),
    signup: vi.fn(async () => sent),
    requestCode: vi.fn(async () => sent),
    verify: vi.fn(),
    restore: vi.fn(async () => null),
    me: vi.fn(),
    refresh: vi.fn(async () => "ended" as const),
    signOut: vi.fn(async () => undefined),
    notifyInterests: vi.fn(async () => []),
    setNotifyInterest: vi.fn(async () => undefined),
    resendEmailConfirmation: vi.fn(async () => "sent" as const),
    updatePreferences: vi.fn(),
    closeAccount: vi.fn(async () => undefined),
  } as RewardsApi;
}

async function openJoin(api: RewardsApi) {
  render(
    <MemoryRouter initialEntries={["/rewards"]}>
      <App rewardsApi={api} />
    </MemoryRouter>,
  );
  fireEvent.click(within(screen.getByTestId("site-header")).getByRole("button", { name: "Join" }));
  return screen.findByTestId("join-form");
}

/** The form's button, whatever it says just now. */
const footButton = (form: HTMLElement) =>
  form.querySelector<HTMLButtonElement>(".pfoot button[type=submit]")!;

const solve = (w: Widget | undefined, token: string) => act(() => w!.opts.callback(token));
const last = () => widgets[widgets.length - 1];

function fillSignin(form: HTMLElement) {
  fireEvent.change(within(form).getByLabelText("Mobile number"), {
    target: { value: "6710000000" },
  });
}

async function toSignin() {
  fireEvent.click(screen.getByRole("button", { name: "Already a member? Sign in" }));
  return screen.findByTestId("join-signin");
}

describe("Turnstile in Join and Sign in", () => {
  it("Join → Sign in renders a fresh widget and needs a new token", async () => {
    const form = await openJoin(fakeApi());
    await waitFor(() => expect(widgets).toHaveLength(1));
    expect(form.contains(widgets[0]!.container)).toBe(true);
    await solve(widgets[0], "tok-join");

    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    expect(signin.contains(last()!.container)).toBe(true);
    expect(removed).toContain("w1");
    fillSignin(signin);
    const send = footButton(signin);
    expect(send).toHaveProperty("disabled", true);
    await solve(widgets[0], "late-from-old-widget");
    expect(send).toHaveProperty("disabled", true);
    await solve(last(), "tok-signin");
    expect(send).toHaveProperty("disabled", false);
  });

  it("Sign in → Join renders a fresh widget and clears the token", async () => {
    await openJoin(fakeApi());
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    await solve(last(), "tok-signin");
    fireEvent.click(within(signin).getByRole("button", { name: "New here? Join instead" }));
    const form = await screen.findByTestId("join-form");
    await waitFor(() => expect(widgets).toHaveLength(3));
    expect(form.contains(last()!.container)).toBe(true);
    expect(removed).toContain("w2");
  });

  it("the code step drops the spent token; resend and Change come back for a new one", async () => {
    const api = fakeApi();
    await openJoin(api);
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    fillSignin(signin);
    await solve(last(), "tok-1");
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    await screen.findByTestId("join-otp");
    expect(api.requestCode).toHaveBeenCalledWith({ phone: "+16710000000" }, "tok-1");
    // The widget is removed when the Sign in step unmounts (an effect cleanup), which can land a
    // moment after the code step appears: wait for it rather than checking at once (CI flake).
    await waitFor(() => expect(removed).toContain("w2"));

    // Resend: back to Sign in with a new widget; the spent token is never reused.
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    const again = await screen.findByTestId("join-signin");
    await waitFor(() => expect(widgets).toHaveLength(3));
    fillSignin(again);
    const send = footButton(again);
    expect(send).toHaveProperty("disabled", true);
    await solve(last(), "tok-2");
    expect(send).toHaveProperty("disabled", false);
    fireEvent.click(send);
    await screen.findByTestId("join-otp");
    expect(api.requestCode).toHaveBeenLastCalledWith({ phone: "+16710000000" }, "tok-2");

    // Change: the same, with a fourth widget.
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const third = await screen.findByTestId("join-signin");
    await waitFor(() => expect(widgets).toHaveLength(4));
    expect(footButton(third)).toHaveProperty("disabled", true);
  });
});

describe("a failed human check", () => {
  it("keeps its message when the check passes by itself, and clears it when the person solves it", async () => {
    const api = fakeApi();
    vi.mocked(api.requestCode).mockRejectedValue(new RewardsApiError("turnstile_failed", 422));
    await openJoin(api);
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    fillSignin(signin);
    await solve(last(), "tok-1");
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    await screen.findByTestId("join-error");

    // Straight after the reset, with nobody touching it: the message has only just appeared.
    await solve(last(), "tok-2");
    expect(screen.queryByTestId("join-error")).not.toBeNull();

    const box = document.createElement("button");
    last()!.container.append(box);
    box.focus();
    await solve(last(), "tok-3");
    expect(screen.queryByTestId("join-error")).toBeNull();
  });
});

describe("while the human check runs", () => {
  const CHECKING = "Checking you’re human…";
  const status = () => screen.getByTestId("join-check-status");

  it.each(["phone", "email"] as const)(
    "says why the %s button is off, aloud too, then gives it back",
    async (method) => {
      await openJoin(fakeApi());
      const signin = await toSignin();
      await waitFor(() => expect(widgets).toHaveLength(2));
      const button = footButton(signin);
      const label = method === "phone" ? "Text me a code" : "Email me a code";
      if (method === "email") fireEvent.click(screen.getByTestId("join-method-email"));
      // Nothing typed yet: the check isn't what's missing, so it isn't mentioned.
      expect(button.textContent).toBe(label);
      expect(status().textContent!.trim()).toBe("");

      if (method === "phone") fillSignin(signin);
      else
        fireEvent.change(within(signin).getByLabelText("Email"), {
          target: { value: "member@example.test" },
        });
      expect(button.textContent).toBe(CHECKING);
      expect(button.disabled).toBe(true);
      expect(status().getAttribute("role")).toBe("status");
      expect(status().textContent).toBe(CHECKING);

      await solve(last(), "tok");
      expect(button.textContent).toBe(label);
      expect(button.disabled).toBe(false);
      expect(status().textContent).toBe("Check done. You can get your code now.");
    },
  );

  it("asks for the check when it needs the person, and their solve clears its error", async () => {
    const api = fakeApi();
    vi.mocked(api.requestCode).mockRejectedValue(new RewardsApiError("turnstile_failed", 422));
    await openJoin(api);
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    fillSignin(signin);
    await solve(last(), "tok-1");
    fireEvent.click(footButton(signin));
    await screen.findByTestId("join-error");

    act(() => last()!.opts["before-interactive-callback"]!());
    expect(footButton(signin).textContent).toBe("Verify you’re human first");
    // Focus has moved on before the check comes back (it spins for a moment after the tap).
    within(signin).getByLabelText("Mobile number").focus();
    await solve(last(), "tok-2");
    expect(screen.queryByTestId("join-error")).toBeNull();
  });

  it("a failed check says so and can be tried again, even with the form half filled", async () => {
    const api = fakeApi();
    await openJoin(api);
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    const number = within(signin).getByLabelText("Mobile number");
    await waitFor(() => expect(document.activeElement).toBe(number));
    // Someone who has tapped away from the fields isn't pulled back into one.
    number.blur();
    await act(async () => last()!.opts["error-callback"]!());
    expect(document.activeElement).toBe(document.body);
    expect(status().textContent).toContain("We couldn’t check that you’re human.");
    const button = footButton(signin);
    expect(button.textContent).toBe("Check didn’t work. Try again");
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    await waitFor(() => expect(widgets).toHaveLength(3));
    expect(removed).toContain("w2");
    expect(api.requestCode).not.toHaveBeenCalled();
    expect(signin.contains(document.activeElement)).toBe(true);
    fillSignin(signin);
    await solve(last(), "tok-again");
    fireEvent.click(footButton(signin));
    await waitFor(() =>
      expect(api.requestCode).toHaveBeenCalledWith({ phone: "+16710000000" }, "tok-again"),
    );
  });

  it("a check that never finishes counts as failed, and one that finishes late still counts", async () => {
    await openJoin(fakeApi());
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Already a member? Sign in" }));
      const signin = screen.getByTestId("join-signin");
      await act(async () => {});
      fillSignin(signin);
      expect(footButton(signin).textContent).toBe(CHECKING);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(footButton(signin).textContent).toBe("Check didn’t work. Try again");
      await solve(last(), "tok-late");
      expect(footButton(signin).textContent).toBe("Text me a code");
      expect(footButton(signin).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sheet focus", () => {
  it("moves focus to the new step's field, and Tab from outside comes back in", async () => {
    vi.unstubAllEnvs();
    delete window.turnstile;
    await openJoin(fakeApi());
    const signin = await toSignin();
    fillSignin(signin);
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    const otp = await screen.findByLabelText("6-digit code");
    await waitFor(() => expect(document.activeElement).toBe(otp));

    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByTestId("sheet").contains(document.activeElement)).toBe(true);
  });
});
