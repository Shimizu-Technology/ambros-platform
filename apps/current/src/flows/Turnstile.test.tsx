// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { RewardsApiError, type RewardsApi } from "../lib/rewardsApi";
import {
  forgetTurnstileScript,
  type TurnstileApi,
  type TurnstileRenderOptions,
} from "../lib/turnstile";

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
  delete window.turnstile;
  forgetTurnstileScript();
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
    visitDays: vi.fn(),
    rescheduleRedemption: vi.fn(),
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

/** Off, but still focusable, so focus never drops out of the sheet when it turns off. */
const isOff = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";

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
    expect(widgets[0]!.opts.action).toBe("signup");
    await solve(widgets[0], "tok-join");

    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    expect(signin.contains(last()!.container)).toBe(true);
    expect(removed).toContain("w1");
    fillSignin(signin);
    const send = footButton(signin);
    expect(isOff(send)).toBe(true);
    await solve(widgets[0], "late-from-old-widget");
    expect(isOff(send)).toBe(true);
    expect(last()!.opts.action).toBe("signin");
    await solve(last(), "tok-signin");
    expect(isOff(send)).toBe(false);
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
    expect(isOff(send)).toBe(true);
    await solve(last(), "tok-2");
    expect(isOff(send)).toBe(false);
    fireEvent.click(send);
    await screen.findByTestId("join-otp");
    expect(api.requestCode).toHaveBeenLastCalledWith({ phone: "+16710000000" }, "tok-2");

    // Change: the same, with a fourth widget.
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const third = await screen.findByTestId("join-signin");
    await waitFor(() => expect(widgets).toHaveLength(4));
    expect(isOff(footButton(third))).toBe(true);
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
      expect(isOff(button)).toBe(true);
      expect(status().getAttribute("role")).toBe("status");
      expect(status().textContent).toBe(CHECKING);

      await solve(last(), "tok");
      expect(button.textContent).toBe(label);
      expect(isOff(button)).toBe(false);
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
    expect(button.textContent).toBe("Text me a code");
    expect(isOff(button)).toBe(true);
    const retry = within(signin).getByRole("button", { name: "Try the check again" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(widgets).toHaveLength(3));
    // The retried check is still Sign in's.
    expect(last()!.opts.action).toBe("signin");
    expect(removed).toContain("w2");
    expect(api.requestCode).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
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
      expect(within(signin).getByRole("button", { name: "Try the check again" })).toBeTruthy();
      await solve(last(), "tok-late");
      expect(footButton(signin).textContent).toBe("Text me a code");
      expect(isOff(footButton(signin))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a late pass on a half-filled form keeps focus on the button, which sends nothing but says what's left", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    await waitFor(() => expect(widgets).toHaveLength(1));
    act(() => last()!.opts["error-callback"]!());
    const button = footButton(form);
    button.focus();
    await solve(last(), "tok-late");
    expect(button.textContent).toBe("Text me a code");
    expect(isOff(button)).toBe(true);
    expect(button.disabled).toBe(false); // a disabled button would lose its focus
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.submit(form);
    await act(async () => {});
    expect(api.signup).not.toHaveBeenCalled();
    // Pressed anyway (Enter in a field): the first empty field says what it needs.
    expect(screen.getByTestId("join-error").textContent).toBe("Enter a 10-digit mobile number.");
    expect(document.activeElement).toBe(within(form).getByLabelText("Mobile number"));
  });

  it("a late 'after-interactive' doesn't hide a failure behind Checking", async () => {
    await openJoin(fakeApi());
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    fillSignin(signin);
    act(() => last()!.opts["before-interactive-callback"]!());
    act(() => last()!.opts["timeout-callback"]!());
    expect(within(signin).getByRole("button", { name: "Try the check again" })).toBeTruthy();
    act(() => last()!.opts["after-interactive-callback"]!());
    expect(within(signin).getByRole("button", { name: "Try the check again" })).toBeTruthy();
    expect(isOff(footButton(signin))).toBe(true);

    fireEvent.click(within(signin).getByRole("button", { name: "Try the check again" }));
    await waitFor(() => expect(widgets).toHaveLength(3));
    act(() => last()!.opts["before-interactive-callback"]!());
    expect(footButton(signin).textContent).toBe("Verify you’re human first");
    act(() => last()!.opts["after-interactive-callback"]!());
    expect(footButton(signin).textContent).toBe("Checking you’re human…");
  });

  it("never asks for a code without a token, even when everything else is filled in", async () => {
    const api = fakeApi();
    await openJoin(api);
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    fillSignin(signin);
    fireEvent.submit(signin); // still checking
    act(() => last()!.opts["before-interactive-callback"]!());
    fireEvent.submit(signin); // waiting for the person
    await solve(last(), "tok");
    act(() => last()!.opts["expired-callback"]!());
    fireEvent.submit(signin); // ran out
    act(() => last()!.opts["error-callback"]!());
    fireEvent.submit(signin); // Only the separate retry may restart the check.
    expect(widgets).toHaveLength(2);
    expect(api.requestCode).not.toHaveBeenCalled();
  });

  it("says the check is done once, only to someone who was waiting for it", async () => {
    const DONE = "Check done. You can get your code now.";
    await openJoin(fakeApi());
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    const number = within(signin).getByLabelText("Mobile number");
    // Failed before the form was filled in, then passes late once it is.
    act(() => last()!.opts["error-callback"]!());
    fillSignin(signin);
    await solve(last(), "tok");
    expect(status().textContent).toBe(DONE);
    // Editing afterwards doesn't say it again.
    fireEvent.change(number, { target: { value: "671000" } });
    fireEvent.change(number, { target: { value: "6710000001" } });
    expect(footButton(signin).textContent).toBe("Text me a code");
    expect(status().textContent!.trim()).toBe("");
  });

  it("an unanswered challenge can be tried again", async () => {
    await openJoin(fakeApi());
    const signin = await toSignin();
    await waitFor(() => expect(widgets).toHaveLength(2));
    act(() => last()!.opts["before-interactive-callback"]!());
    act(() => last()!.opts["timeout-callback"]!());
    expect(within(signin).getByRole("button", { name: "Try the check again" })).toBeTruthy();
    // It doesn't start over by itself and take that button away.
    expect(last()!.opts["refresh-timeout"]).toBe("never");
  });

  it("closing the sheet stops the check", async () => {
    await openJoin(fakeApi());
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Already a member? Sign in" }));
      await act(async () => {});
      expect(widgets).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(removed).toEqual(["w1", "w2"]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(status().textContent!.trim()).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  describe("when the script hangs", () => {
    const scripts = () => [
      ...document.querySelectorAll<HTMLScriptElement>('script[src*="cloudflare.com/turnstile"]'),
    ];
    const hang = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
    const arrive = (script: HTMLScriptElement, api: TurnstileApi) =>
      act(async () => {
        window.turnstile = api;
        script.dispatchEvent(new Event("load"));
      });

    it("only the current try draws a widget, whichever script arrives first", async () => {
      const api = window.turnstile!;
      delete window.turnstile;
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const form = await openJoin(fakeApi());
        const first = scripts()[0]!;
        await hang();
        fireEvent.click(within(form).getByRole("button", { name: "Try the check again" }));
        await act(async () => {});
        const second = scripts()[0]!;
        expect(second.src).not.toBe(first.src);

        // The first one turns up after all: the check can use it, once, for the current try.
        await arrive(first, api);
        expect(widgets).toHaveLength(1);
        await arrive(second, api);
        expect(widgets).toHaveLength(1);
        expect(removed).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("closing and opening again asks for it afresh", async () => {
      delete window.turnstile;
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await openJoin(fakeApi());
        const first = scripts()[0]!;
        await hang();
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        fireEvent.click(
          within(screen.getByTestId("site-header")).getByRole("button", { name: "Join" }),
        );
        await act(async () => {});
        expect(scripts()).toHaveLength(1);
        expect(scripts()[0]).not.toBe(first);
        expect(scripts()[0]!.src).not.toBe(first.src);
      } finally {
        vi.useRealTimers();
      }
    });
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
