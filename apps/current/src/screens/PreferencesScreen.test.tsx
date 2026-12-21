// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { EMAIL_WORDING, SMS_APP_WORDING } from "../lib/consentWording";
import {
  RewardsApiError,
  tokenStore,
  type ConsumerSummary,
  type PreferencesInput,
  type RewardsApi,
} from "../lib/rewardsApi";
import type { Session } from "../state/AppState";

afterEach(() => {
  cleanup();
  tokenStore.clear();
});

const MEMBER: ConsumerSummary = {
  public_reference: "CGR-SYNTHETIC9",
  status: "active",
  phone_masked: "•••-•••-0142",
  age_verified: true,
  sms_marketing_opt_in: false,
  email: null,
  email_verified: false,
  email_marketing_opt_in: false,
  points_balance: 40,
};

function fakeApi(overrides: Partial<RewardsApi> = {}): RewardsApi {
  let current = { ...MEMBER };
  return {
    available: true,
    signup: vi.fn(),
    requestCode: vi.fn(),
    verify: vi.fn(),
    restore: vi.fn(async () => null),
    me: vi.fn(async () => current),
    refresh: vi.fn(async () => "renewed" as const),
    signOut: vi.fn(async () => undefined),
    notifyInterests: vi.fn(async () => []),
    setNotifyInterest: vi.fn(async () => undefined),
    resendEmailConfirmation: vi.fn(async () => "sent" as const),
    redemptions: vi.fn(async () => ({ redemptions: [], points_balance: 40 })),
    history: vi.fn(async () => ({ history: [], history_next: null, points_balance: 40 })),
    redeem: vi.fn(),
    cancelRedemption: vi.fn(),
    updatePreferences: vi.fn(async (input: PreferencesInput) => {
      current = {
        ...current,
        ...(input.smsOptIn !== undefined ? { sms_marketing_opt_in: input.smsOptIn } : {}),
        ...(input.emailOptIn !== undefined ? { email_marketing_opt_in: input.emailOptIn } : {}),
        ...(input.email !== undefined ? { email: input.email, email_verified: false } : {}),
      };
      return current;
    }),
    closeAccount: vi.fn(async () => undefined),
    ...overrides,
  } as RewardsApi;
}

function renderPrefs(rewardsApi: RewardsApi, session?: Session) {
  return render(
    <MemoryRouter initialEntries={["/rewards/preferences"]}>
      <App
        rewardsApi={rewardsApi}
        initialSession={session ?? { status: "member", kind: "live", account: MEMBER }}
      />
    </MemoryRouter>,
  );
}

describe("Preferences (slice N2)", () => {
  it("asks a visitor to sign in", async () => {
    render(
      <MemoryRouter initialEntries={["/rewards/preferences"]}>
        <App rewardsApi={fakeApi()} initialSession={{ status: "visitor" }} />
      </MemoryRouter>,
    );
    expect((await screen.findByTestId("prefs-signed-out")).textContent).toContain("Sign in");
  });

  it("turns texts on only after the full words, with the masked number, and an explicit yes", async () => {
    const api = fakeApi();
    renderPrefs(api);
    const section = await screen.findByTestId("prefs-sms");
    const toggle = within(section).getByRole("switch", { name: "Marketing texts" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    expect(api.updatePreferences).not.toHaveBeenCalled();
    const ask = within(section).getByTestId("prefs-sms-consent");
    expect(ask.textContent).toContain(SMS_APP_WORDING.lead);
    expect(ask.textContent).toContain("at •••-•••-0142.");
    expect(ask.textContent).toContain("Reply STOP to cancel, HELP for help.");

    fireEvent.click(within(ask).getByRole("button", { name: "Yes, text me" }));
    await waitFor(() =>
      expect(api.updatePreferences).toHaveBeenCalledWith({
        smsOptIn: true,
        smsConsentVersion: SMS_APP_WORDING.version,
      }),
    );
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByTestId("prefs-saved").textContent).toBe("Marketing texts are on.");

    // Off takes one tap.
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(api.updatePreferences).toHaveBeenLastCalledWith({ smsOptIn: false }),
    );
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  });

  it("needs a saved email before marketing emails, and saves it unverified", async () => {
    const api = fakeApi();
    renderPrefs(api);
    const section = await screen.findByTestId("prefs-email");
    const toggle = within(section).getByRole("switch", { name: "Marketing emails" });
    expect(toggle).toHaveProperty("disabled", true);

    const form = screen.getByTestId("prefs-email-form");
    fireEvent.change(within(form).getByLabelText("Email address"), {
      target: { value: "member@example.test" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save email" }));
    await waitFor(() =>
      expect(api.updatePreferences).toHaveBeenCalledWith({ email: "member@example.test" }),
    );
    expect(await screen.findByTestId("prefs-email-unverified")).toBeTruthy();

    await waitFor(() => expect(toggle).toHaveProperty("disabled", false));
    fireEvent.click(toggle);
    const ask = within(section).getByTestId("prefs-email-consent");
    expect(ask.textContent).toContain(EMAIL_WORDING.lead);
    fireEvent.click(within(ask).getByRole("button", { name: "Yes, email me" }));
    await waitFor(() =>
      expect(api.updatePreferences).toHaveBeenLastCalledWith({
        emailOptIn: true,
        emailConsentVersion: EMAIL_WORDING.version,
      }),
    );
  });

  it("asks the member to confirm an unconfirmed email, and sends the link again (slice N3)", async () => {
    const saved = { ...MEMBER, email: "member@example.test", email_verified: false };
    const api = fakeApi({
      me: vi.fn(async () => saved),
      resendEmailConfirmation: vi
        .fn<RewardsApi["resendEmailConfirmation"]>()
        .mockResolvedValueOnce("sent")
        .mockRejectedValueOnce(new RewardsApiError("confirmation_rate_limited", 429)),
    });
    renderPrefs(api, { status: "member", kind: "live", account: saved });
    const box = await screen.findByTestId("prefs-email-unverified");
    expect(box.textContent).toContain(
      "Confirm your email: tap the link we email to member@example.test",
    );

    fireEvent.click(within(box).getByTestId("prefs-email-resend"));
    expect((await within(box).findByTestId("prefs-saved")).textContent).toBe(
      "We sent a new link. It works for 48 hours.",
    );
    fireEvent.click(within(box).getByTestId("prefs-email-resend"));
    expect((await within(box).findByTestId("prefs-error")).textContent).toBe(
      "We just sent a link. Check your email, or try again in a few minutes.",
    );
    expect(api.resendEmailConfirmation).toHaveBeenCalledTimes(2);
  });

  it("says a confirm link went out only when the server sent one (slice N3)", async () => {
    let queued = true;
    const api = fakeApi();
    const base = api.updatePreferences;
    api.updatePreferences = vi.fn(async (input: PreferencesInput) => ({
      ...(await base(input)),
      email_confirmation_queued: queued,
    }));
    renderPrefs(api);
    const form = await screen.findByTestId("prefs-email-form");
    const field = within(form).getByLabelText("Email address");
    fireEvent.change(field, { target: { value: "member@example.test" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save email" }));
    expect((await screen.findByTestId("prefs-saved")).textContent).toBe(
      "Email saved. We sent a link to confirm it.",
    );

    queued = false;
    fireEvent.change(field, { target: { value: "other@example.test" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save email" }));
    await waitFor(() =>
      expect(screen.getByTestId("prefs-saved").textContent).toBe(
        "Email saved. Tap Send the link again to get a confirm link.",
      ),
    );
  });

  it("locks the emails switch while the address has unsaved changes, and names the saved address", async () => {
    const api = fakeApi({
      me: vi.fn(),
    });
    renderPrefs(api, {
      status: "member",
      kind: "live",
      account: { ...MEMBER, email: "saved@example.test" },
    });
    const section = await screen.findByTestId("prefs-email");
    const toggle = within(section).getByRole("switch", { name: "Marketing emails" });
    expect(toggle).toHaveProperty("disabled", false);

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "typed@example.test" },
    });
    expect(toggle).toHaveProperty("disabled", true);
    expect(within(section).getByText("Save your email above first.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "saved@example.test" },
    });
    fireEvent.click(toggle);
    const ask = within(section).getByTestId("prefs-email-consent");
    expect(within(ask).getByTestId("prefs-email-to").textContent).toBe(
      "Emails go to saved@example.test.",
    );
  });

  it("shows a refusal inline", async () => {
    const api = fakeApi({
      updatePreferences: vi.fn(async () =>
        Promise.reject(new RewardsApiError("consent_text_outdated", 422)),
      ),
    });
    renderPrefs(api);
    const section = await screen.findByTestId("prefs-sms");
    fireEvent.click(within(section).getByRole("switch", { name: "Marketing texts" }));
    fireEvent.click(within(section).getByRole("button", { name: "Yes, text me" }));
    await waitFor(() =>
      expect(screen.getByTestId("prefs-error").textContent).toBe(
        "This page is out of date. Refresh it and try again.",
      ),
    );
  });

  it("says to text START when the number replied STOP, and doesn't promise codes always come", async () => {
    const api = fakeApi({
      updatePreferences: vi.fn(async () =>
        Promise.reject(new RewardsApiError("sms_opted_out", 422)),
      ),
    });
    renderPrefs(api);
    const section = await screen.findByTestId("prefs-sms");
    expect(screen.queryByText(/Sign-in codes always come/)).toBeNull();
    expect(screen.getByText(/Turning offers off here doesn’t stop sign-in codes\./)).toBeTruthy();

    fireEvent.click(within(section).getByRole("switch", { name: "Marketing texts" }));
    fireEvent.click(within(section).getByRole("button", { name: "Yes, text me" }));
    await waitFor(() =>
      expect(screen.getByTestId("prefs-error").textContent).toBe(
        "This number replied STOP to our texts, so we can’t text it. Text START to our number first, then turn marketing texts on here.",
      ),
    );
    expect(screen.getByTestId("prefs-error").textContent).not.toContain("email");
  });

  it("closes the account only after the confirm step", async () => {
    const api = fakeApi();
    renderPrefs(api);
    fireEvent.click(await screen.findByTestId("prefs-close"));
    const dialog = screen.getByRole("alertdialog", { name: "Close your account?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep my account" }));
    expect(api.closeAccount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("prefs-close"));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Close my account" }),
    );
    expect(await screen.findByTestId("prefs-closed")).toBeTruthy();
    expect(api.closeAccount).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Signed in as/)).toBeNull();
  });
});

describe("Preferences for a member who signs in by email", () => {
  const EMAIL_MEMBER: ConsumerSummary = {
    ...MEMBER,
    phone_masked: null,
    email: "member@example.test",
    email_verified: true,
  };

  it("shows the sign-in address without a way to change it, and keeps texts off", async () => {
    const api = fakeApi({ me: vi.fn(async () => EMAIL_MEMBER) });
    renderPrefs(api, { status: "member", kind: "live", account: EMAIL_MEMBER });

    expect((await screen.findByTestId("prefs-email-signin")).textContent).toBe(
      "You sign in with member@example.test. To change it, contact Current Guam.",
    );
    expect(screen.queryByTestId("prefs-email-form")).toBeNull();
    const sms = screen.getByTestId("prefs-sms");
    expect(within(sms).getByRole("switch", { name: "Marketing texts" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(sms.textContent).toContain("Texts need a mobile number on your account.");
    expect(screen.getByTestId("site-footer").textContent).toContain(
      "Signed in as member@example.test",
    );
  });
});
