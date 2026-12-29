// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFixtureClients } from "../data/clients";
import { App } from "../App";
import { EMAIL_WORDING, SMS_SIGNUP_WORDING } from "../lib/consentWording";
import {
  ERROR_COPY,
  RewardsApiError,
  type RewardsApi,
  type RewardsErrorCode,
} from "../lib/rewardsApi";

afterEach(cleanup);

function fakeApi(overrides: Partial<RewardsApi> = {}): RewardsApi {
  return {
    available: true,
    signup: vi.fn(async () => ({
      status: "otp_sent" as const,
      message: "",
      preview_mode: true,
      expires_in_seconds: 600,
    })),
    requestCode: vi.fn(async () => ({
      status: "otp_sent" as const,
      message: "",
      preview_mode: true,
      expires_in_seconds: 600,
    })),
    verify: vi.fn(async () => ({
      public_reference: "cg_t",
      status: "active",
      phone_masked: "•••-•••-0000",
      age_verified: true,
      sms_marketing_opt_in: false,
    })),
    restore: vi.fn(async () => null),
    me: vi.fn(),
    refresh: vi.fn(async () => "ended" as const),
    signOut: vi.fn(async () => undefined),
    notifyInterests: vi.fn(async () => []),
    setNotifyInterest: vi.fn(async () => undefined),
    resendEmailConfirmation: vi.fn(async () => "sent" as const),
    ...overrides,
  } as RewardsApi;
}

async function openJoin(api: RewardsApi) {
  render(
    <MemoryRouter initialEntries={["/rewards"]}>
      <App rewardsApi={api} />
    </MemoryRouter>,
  );
  const header = screen.getByTestId("site-header");
  fireEvent.click(within(header).getByRole("button", { name: "Join" }));
  return screen.findByTestId("join-form");
}

function fill(form: HTMLElement, dob: [string, string, string], phone = "6710000000") {
  fireEvent.change(within(form).getByLabelText("Mobile number"), { target: { value: phone } });
  fireEvent.change(within(form).getByLabelText("Month, 2 digits"), { target: { value: dob[0] } });
  fireEvent.change(within(form).getByLabelText("Day, 2 digits"), { target: { value: dob[1] } });
  fireEvent.change(within(form).getByLabelText("Year, 4 digits"), { target: { value: dob[2] } });
  fireEvent.click(within(form).getAllByRole("checkbox")[0]!);
}

const submit = (form: HTMLElement) =>
  fireEvent.click(within(form).getByRole("button", { name: "Text me a code" }));

it("describes the winter cap on the item sheet", async () => {
  render(
    <MemoryRouter initialEntries={["/rewards/items/bud-winter-hat"]}>
      <App clients={createFixtureClients()} rewardsApi={fakeApi()} />
    </MemoryRouter>,
  );
  const detail = await screen.findByTestId("item-detail", {}, { timeout: 5000 });
  expect(within(detail).getByAltText("Cream Budweiser cap with a red brim")).toBeTruthy();
  expect(detail.textContent).toContain("13 × 12-packs");
  expect(detail.textContent).not.toContain("starting from zero");
});

it("lets visitors check pickup days and windows and keeps their shirt size through Join", async () => {
  render(
    <MemoryRouter initialEntries={["/rewards/items/bl-summer-tee"]}>
      <App clients={createFixtureClients()} rewardsApi={fakeApi()} />
    </MemoryRouter>,
  );
  const detail = await screen.findByTestId("item-detail");
  const toggle = within(detail).getByText("See the 7 pickup stores and hours");
  fireEvent.click(toggle);
  const list = toggle.closest("details")!;
  expect(list.open).toBe(true);
  expect(list.querySelectorAll("dt")).toHaveLength(7);
  expect(list.querySelectorAll("dt a")).toHaveLength(7);
  expect(
    within(list)
      .getByRole("link", { name: /Day Buy Day/ })
      .getAttribute("href"),
  ).toBe("https://www.google.com/maps/search/?api=1&query=Day%20Buy%20Day%2C%20Piti%2C%20Guam");
  expect(list.textContent).toContain("Hågat");
  expect(list.textContent).toContain("Inalåhan");
  expect(list.textContent).toContain("Piti");
  expect(list.querySelector("dd br")).toBeNull();
  expect(list.textContent).toContain("Mon, Wed, Fri");
  expect(list.textContent).toContain("10 AM – 12 PM");
  fireEvent.click(within(detail).getByRole("button", { name: "M" }));
  fireEvent.click(within(detail).getByRole("button", { name: "Join Rewards to redeem" }));
  const form = await screen.findByTestId("join-form");
  expect(form.textContent).toContain("After joining, you’ll return to this item.");
  fill(form, ["01", "15", "1990"]);
  submit(form);
  fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  fireEvent.click(await screen.findByRole("button", { name: "Back to the item" }));
  expect((await screen.findByRole("button", { name: "M" })).getAttribute("aria-pressed")).toBe(
    "true",
  );
});

it("hides size choices when the shirt is sold out", async () => {
  const clients = createFixtureClients();
  const catalog = await clients.catalog.getCatalog();
  clients.catalog.getCatalog = async () => ({
    ...catalog,
    items: catalog.items.map((item) => ({ ...item, soldOut: true })),
  });
  render(
    <MemoryRouter initialEntries={["/rewards/items/bl-summer-tee"]}>
      <App clients={clients} rewardsApi={fakeApi()} />
    </MemoryRouter>,
  );
  await screen.findByTestId("item-sold-out");
  expect(screen.queryByRole("group", { name: "Size" })).toBeNull();
});

it("sends a +1 number outside the local area code with the residency attestation", async () => {
  const api = fakeApi();
  const form = await openJoin(api);
  fill(form, ["01", "15", "1990"], "2020000000");
  submit(form);
  await screen.findByTestId("join-otp");
  expect(api.signup).toHaveBeenCalledWith(
    expect.objectContaining({ contact: { phone: "+12020000000" }, attested: true }),
  );
});

describe("Join: DOB input", () => {
  it("explains what to bring and flags an underage date immediately, until corrected", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    expect(form.textContent).toContain(
      "Free for Guam residents 21 and older. Join with a mobile number or an email.",
    );
    expect(form.textContent).toContain("your +1 mobile number");
    expect(form.textContent).not.toContain("Scan with camera");
    expect(form.textContent).not.toContain("about a minute");
    expect(within(form).getAllByRole("checkbox", { name: /^Optional/ })).toHaveLength(2);
    fill(form, ["06", "15", "2015"]);
    expect(within(form).getByRole("alert").textContent).toBe(
      "Rewards are for adults 21 and older.",
    );
    expect(api.signup).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText("Year, 4 digits"), { target: { value: "1990" } });
    expect(within(form).queryByRole("alert")).toBeNull();
  });

  it("identifies the three numeric birth date parts", async () => {
    const form = await openJoin(fakeApi());
    const fields = within(form).getByTestId("dob-input").querySelectorAll("input");
    expect(fields).toHaveLength(3);
    for (const input of fields) {
      expect(input.getAttribute("type")).toBe("text");
      expect(input.getAttribute("inputmode")).toBe("numeric");
    }
    expect(Array.from(fields, (input) => input.autocomplete)).toEqual([
      "bday-month",
      "bday-day",
      "bday-year",
    ]);
  });

  it("keeps the submit disabled until phone, full DOB and the attestation are in", async () => {
    const form = await openJoin(fakeApi());
    const button = within(form).getByRole("button", { name: "Text me a code" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fill(form, ["01", "15", "1990"]);
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });
});

describe("Join: Enter on a form that isn't filled in", () => {
  it("points to the first thing left, in order, and sends nothing", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    const enter = () => fireEvent.submit(form);
    const error = () => within(form).getByTestId("join-error");
    const phone = within(form).getByLabelText("Mobile number");

    enter();
    expect(error().textContent).toBe("Enter a 10-digit mobile number.");
    expect(phone.getAttribute("aria-invalid")).toBe("true");
    // Focus was in the field already, so it's announced instead.
    phone.focus();
    enter();
    expect(error().getAttribute("role")).toBe("alert");
    expect(document.activeElement).toBe(phone);

    fireEvent.change(phone, { target: { value: "6710000000" } });
    fireEvent.change(within(form).getByLabelText("Month, 2 digits"), { target: { value: "01" } });
    enter();
    expect(error().textContent).toBe("Enter your birth date as MM / DD / YYYY.");
    expect(document.activeElement).toBe(within(form).getByLabelText("Day, 2 digits"));

    fireEvent.change(within(form).getByLabelText("Day, 2 digits"), { target: { value: "15" } });
    fireEvent.change(within(form).getByLabelText("Year, 4 digits"), { target: { value: "1990" } });
    enter();
    expect(error().textContent).toBe(
      "Check the box to confirm you’re 21+, live in Guam and aren’t excluded.",
    );
    expect(document.activeElement?.id).toBe("suAttest");

    fireEvent.click(within(form).getAllByRole("checkbox")[0]!);
    fireEvent.click(within(form).getByTestId("join-email-opt-in"));
    enter();
    expect(error().textContent).toBe("Add your email above to get Current Guam emails.");
    expect(document.activeElement).toBe(within(form).getByLabelText("Email (optional)"));
    expect(api.signup).not.toHaveBeenCalled();
  });
});

describe("Join: the email opt-in", () => {
  it("unticking it clears the error asking for an email", async () => {
    const form = await openJoin(fakeApi());
    fill(form, ["01", "15", "1990"]);
    const optional = within(form).getByLabelText("Email (optional)");
    const box = within(form).getByTestId("join-email-opt-in");
    fireEvent.click(box);
    fireEvent.submit(form);
    expect(within(form).getByTestId("join-error").textContent).toBe(
      "Add your email above to get Current Guam emails.",
    );
    expect(optional.getAttribute("aria-invalid")).toBe("true");

    fireEvent.click(box);
    expect(within(form).queryByTestId("join-error")).toBeNull();
    expect(optional.hasAttribute("aria-invalid")).toBe(false);
    expect(optional.hasAttribute("aria-describedby")).toBe(false);
  });

  it("ticking it keeps an error that's about something else", async () => {
    const form = await openJoin(fakeApi());
    fireEvent.submit(form);
    expect(within(form).getByTestId("join-error").textContent).toBe(
      "Enter a 10-digit mobile number.",
    );
    const box = within(form).getByTestId("join-email-opt-in");
    fireEvent.click(box);
    fireEvent.click(box);
    expect(within(form).getByTestId("join-error").textContent).toBe(
      "Enter a 10-digit mobile number.",
    );
  });
});

describe("Join: error states", () => {
  it("catches an impossible date (Feb 30) without calling the API", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    fill(form, ["02", "30", "1995"]);
    submit(form);
    expect(
      await within(form).findByText("That date doesn’t exist. Check the month and day."),
    ).toBeTruthy();
    expect(api.signup).not.toHaveBeenCalled();
  });

  it("refuses Feb 29 in a non-leap year but sends it in a leap year", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    fill(form, ["02", "29", "2003"]);
    submit(form);
    expect(
      await within(form).findByText("That date doesn’t exist. Check the month and day."),
    ).toBeTruthy();
    expect(api.signup).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText("Year, 4 digits"), { target: { value: "2004" } });
    submit(form);
    await waitFor(() =>
      expect(api.signup).toHaveBeenCalledWith(expect.objectContaining({ birthDate: "2004-02-29" })),
    );
  });

  it("shows the calm under-21 message on the API's 422 and no code step", async () => {
    const api = fakeApi({
      signup: vi.fn(async () => Promise.reject(new RewardsApiError("under_21", 422))),
    });
    const form = await openJoin(api);
    fill(form, ["06", "15", "2010"]);
    submit(form);
    expect(await screen.findByTestId("join-under-21")).toBeTruthy();
    expect(screen.getByText("Come see us when you hit the big 2‑1.")).toBeTruthy();
    expect(screen.getByText(/We didn’t save your birth date\./)).toBeTruthy();
    expect(screen.queryByTestId("join-otp")).toBeNull();
    expect(api.signup).toHaveBeenCalledWith(
      expect.objectContaining({ birthDate: "2010-06-15", contact: { phone: "+16710000000" } }),
    );
  });

  it.each<[RewardsErrorCode, string]>([
    ["sandbox_number_not_allowed", "This preview only accepts the reserved demo numbers."],
    ["phone_country_not_supported", "We can’t text a code to this number. Use your email instead."],
    ["sms_opted_out", "Text START to our number first, or use your email instead."],
    // Joining by phone: texting is off or over budget, so email is suggested.
    ["otp_delivery_unavailable", "We can’t text codes right now. Use your email instead"],
    ["otp_rate_limited", "Too many codes requested."],
    ["network", "We couldn’t reach Rewards."],
    ["unavailable", "Rewards sign-up isn’t available in this preview right now."],
  ])("shows %s as an inline message and keeps the form", async (code, text) => {
    const api = fakeApi({
      signup: vi.fn(async () => Promise.reject(new RewardsApiError(code, 0))),
    });
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    const alert = await within(form).findByTestId("join-error");
    await waitFor(() => expect(alert.textContent).toContain(text));
    expect(screen.getByTestId("join-form")).toBeTruthy();
  });

  it.each<[RewardsErrorCode, string]>([
    ["invalid_phone", "suPhone"],
    ["sandbox_number_not_allowed", "suPhone"],
    ["phone_country_not_supported", "suPhone"],
    ["sms_opted_out", "suPhone"],
    ["invalid_birth_date", "dobM"],
    ["attestation_required", "suAttest"],
    // Joining by phone, so this is about the optional email.
    ["invalid_email", "suEmail"],
  ])("ties %s to its field, which takes focus", async (code, id) => {
    const api = fakeApi({
      signup: vi.fn(async () => Promise.reject(new RewardsApiError(code, 422))),
    });
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    const message = await within(form).findByTestId("join-error");
    const field = document.getElementById(id)!;
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(message.id);
    expect(document.activeElement).toBe(field);
    // Heard once: read with the field that takes focus, so not announced as well.
    expect(message.getAttribute("role")).toBeNull();
  });

  it("marks no field for an error that isn't about one", async () => {
    const api = fakeApi({
      signup: vi.fn(async () => Promise.reject(new RewardsApiError("network", 0))),
    });
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    const message = await within(form).findByTestId("join-error");
    expect(form.querySelector("[aria-invalid], [aria-describedby]")).toBeNull();
    // Only the button and its error stay pinned.
    expect(message.closest(".pdock")?.contains(within(form).getByTestId("join-agreement"))).toBe(
      false,
    );
  });

  it("never shows a sandbox code on screen: the member types the code they were sent", async () => {
    const api = fakeApi({
      signup: vi.fn(async () => ({
        status: "otp_sent" as const,
        message: "",
        preview_mode: true,
        expires_in_seconds: 600,
        sandbox_otp: "135790",
      })),
    });
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    const otp = await screen.findByLabelText("6-digit code");
    expect(screen.queryByTestId("sandbox-otp-banner")).toBeNull();
    expect(document.body.textContent).not.toContain("135790");
    fireEvent.change(otp, { target: { value: "135790" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByTestId("join-done")).toBeTruthy();
    expect(api.verify).toHaveBeenCalledWith({ phone: "+16710000000" }, "135790");
  });

  it("sends the wording versions for ticked marketing boxes, and the optional email", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    expect(within(form).getByTestId("join-sms-wording").textContent).toContain(
      "Msg & data rates may apply. Reply STOP to cancel, HELP for help.",
    );
    fireEvent.click(within(form).getByTestId("join-sms-opt-in"));
    fireEvent.click(within(form).getByTestId("join-email-opt-in"));
    // The email box needs an address.
    expect(within(form).getByTestId("join-email-needed")).toBeTruthy();
    expect(
      within(form).getByRole("button", { name: "Text me a code" }).getAttribute("aria-disabled"),
    ).toBe("true");
    fireEvent.change(within(form).getByLabelText("Email (optional)"), {
      target: { value: " member@example.test " },
    });
    submit(form);
    await waitFor(() =>
      expect(api.signup).toHaveBeenCalledWith(
        expect.objectContaining({
          smsOptIn: true,
          smsConsentVersion: SMS_SIGNUP_WORDING.version,
          email: "member@example.test",
          emailOptIn: true,
          emailConsentVersion: EMAIL_WORDING.version,
        }),
      ),
    );
  });

  it("shows the §6.4 join agreement line under the button", async () => {
    const form = await openJoin(fakeApi());
    expect(within(form).getByTestId("join-agreement").textContent).toBe(
      "By tapping “Text me a code,” you confirm you’re 21 or older and live in Guam, agree to the Terms and Privacy Policy, and ask us to text a one-time sign-in code to this number.",
    );
  });

  it("shows a wrong code inline on the code step", async () => {
    const api = fakeApi({
      verify: vi.fn(async () => Promise.reject(new RewardsApiError("otp_invalid", 422))),
    });
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    const otp = await screen.findByLabelText("6-digit code");
    fireEvent.change(otp, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText(/That code doesn’t match or has expired/)).toBeTruthy();
  });
});

describe("Join and Sign in by email", () => {
  function fillByEmail(form: HTMLElement, email = "member@example.test") {
    fireEvent.click(within(form).getByTestId("join-method-email"));
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: email } });
    fireEvent.change(within(form).getByLabelText("Month, 2 digits"), { target: { value: "01" } });
    fireEvent.change(within(form).getByLabelText("Day, 2 digits"), { target: { value: "15" } });
    fireEvent.change(within(form).getByLabelText("Year, 4 digits"), { target: { value: "1990" } });
    fireEvent.click(within(form).getAllByRole("checkbox")[0]!);
  }

  it("joins with an email, the same 21+ check, and no texts box", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    const button = () => within(form).getByRole("button", { name: "Email me a code" });
    fireEvent.click(within(form).getByTestId("join-method-email"));
    expect(within(form).getByTestId("join-method-email").getAttribute("aria-pressed")).toBe("true");
    expect(within(form).queryByTestId("join-sms-opt-in")).toBeNull();
    expect(within(form).queryByLabelText("Mobile number")).toBeNull();
    expect(button().getAttribute("aria-disabled")).toBe("true");

    fillByEmail(form, "not-an-address");
    expect(button().getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(within(form).getByLabelText("Email"), {
      target: { value: " member@example.test " },
    });
    expect(button().getAttribute("aria-disabled")).toBeNull();
    expect(within(form).getByTestId("join-agreement").textContent).toBe(
      "By tapping “Email me a code,” you confirm you’re 21 or older and live in Guam, agree to the Terms and Privacy Policy, and ask us to email a one-time sign-in code to this address.",
    );

    fireEvent.click(button());
    await waitFor(() =>
      expect(api.signup).toHaveBeenCalledWith(
        expect.objectContaining({
          birthDate: "1990-01-15",
          contact: { email: "member@example.test" },
          smsOptIn: false,
          email: undefined,
        }),
      ),
    );
    expect((await screen.findByTestId("join-otp")).textContent).toContain(
      "We sent a 6-digit code to member@example.test.",
    );
    expect(screen.getByTestId("otp-email-hint")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "246810" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByTestId("join-done")).toBeTruthy();
    expect(api.verify).toHaveBeenCalledWith({ email: "member@example.test" }, "246810");
  });

  it("signs a member in by email", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    fireEvent.click(within(form).getByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.click(within(signin).getByTestId("join-method-email"));
    expect(within(signin).getByTestId("signin-lead").textContent).toBe(
      "Already a member? We’ll email a code to the address on your account.",
    );
    fireEvent.change(within(signin).getByLabelText("Email"), {
      target: { value: "member@example.test" },
    });
    fireEvent.click(within(signin).getByRole("button", { name: "Email me a code" }));
    await waitFor(() =>
      expect(api.requestCode).toHaveBeenCalledWith({ email: "member@example.test" }, undefined),
    );
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "135790" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() =>
      expect(api.verify).toHaveBeenCalledWith({ email: "member@example.test" }, "135790"),
    );
  });

  it("shows the preview allowlist refusal in plain words", async () => {
    const api = fakeApi({
      signup: vi.fn(async () =>
        Promise.reject(new RewardsApiError("sandbox_email_not_allowed", 422)),
      ),
    });
    const form = await openJoin(api);
    fillByEmail(form);
    fireEvent.click(within(form).getByRole("button", { name: "Email me a code" }));
    const alert = await within(form).findByTestId("join-error");
    await waitFor(() =>
      expect(alert.textContent).toContain("only sends codes to approved email addresses"),
    );
  });
});

describe("Join: a new code", () => {
  it("goes back to the Join form (no sign-in code for an unfinished Join), keeping the details but the birth date", async () => {
    const api = fakeApi();
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    await screen.findByTestId("join-otp");

    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    const again = await screen.findByTestId("join-form");
    expect(api.requestCode).not.toHaveBeenCalled();
    expect(within(again).getByTestId("join-error").textContent).toBe(
      "Enter your birth date again to get a new code.",
    );
    expect((within(again).getByLabelText("Mobile number") as HTMLInputElement).value).toBe(
      "(671) 000-0000",
    );
  });
});

describe("Join: while a request is pending", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }
  const SENT = {
    status: "otp_sent" as const,
    message: "",
    preview_mode: true,
    expires_in_seconds: 600,
  };
  type Sent = typeof SENT;
  const off = (name: string | RegExp) =>
    expect(screen.getByRole("button", { name })).toHaveProperty("disabled", true);

  it("can't switch to email or Sign in, so a late refusal still lands on its field", async () => {
    const answer = deferred<Sent>();
    const form = await openJoin(fakeApi({ signup: vi.fn(() => answer.promise) }));
    fill(form, ["01", "15", "1990"]);
    submit(form);
    off("Email");
    off("Already a member? Sign in");
    fireEvent.click(screen.getByTestId("join-method-email"));
    fireEvent.click(screen.getByRole("button", { name: "Already a member? Sign in" }));

    answer.reject(new RewardsApiError("sandbox_number_not_allowed", 422));
    const message = await screen.findByTestId("join-error");
    expect(message.textContent).toContain("reserved demo numbers");
    expect(document.activeElement).toBe(within(form).getByLabelText("Mobile number"));
    expect(screen.getByTestId("join-method-email")).toHaveProperty("disabled", false);
  });

  it("a late success goes on with the number the code was sent to", async () => {
    const answer = deferred<Sent>();
    const api = fakeApi({ signup: vi.fn(() => answer.promise) });
    const form = await openJoin(api);
    fill(form, ["01", "15", "1990"]);
    submit(form);
    fireEvent.click(screen.getByTestId("join-method-email"));
    fireEvent.change(within(form).getByLabelText("Mobile number"), {
      target: { value: "6710000009" },
    });
    answer.resolve(SENT);
    expect((await screen.findByTestId("join-otp")).textContent).toContain("(671) 000-0000");
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "246810" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() =>
      expect(api.verify).toHaveBeenCalledWith({ phone: "+16710000000" }, "246810"),
    );
  });

  it("Sign in can't switch either", async () => {
    const answer = deferred<Sent>();
    const form = await openJoin(fakeApi({ requestCode: vi.fn(() => answer.promise) }));
    fireEvent.click(within(form).getByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.change(within(signin).getByLabelText("Mobile number"), {
      target: { value: "6710000000" },
    });
    submit(signin);
    off("Email");
    off("New here? Join instead");
    answer.resolve(SENT);
    expect(await screen.findByTestId("join-otp")).toBeTruthy();
  });

  it("the code step's Change and Send a new code wait for the answer", async () => {
    const answer = deferred<never>();
    const form = await openJoin(fakeApi({ verify: vi.fn(() => answer.promise) }));
    fill(form, ["01", "15", "1990"]);
    submit(form);
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    off("Change");
    off("Send a new code");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    answer.reject(new RewardsApiError("otp_invalid", 422));
    await screen.findByTestId("join-error");
    expect(document.activeElement).toBe(screen.getByLabelText("6-digit code"));
  });
});

describe("Join: an error that has no field on this step is pinned", () => {
  async function toOtp(api: RewardsApi, via: "form" | "signin" = "form") {
    const form = await openJoin(api);
    if (via === "form") {
      fill(form, ["01", "15", "1990"]);
      submit(form);
    } else {
      fireEvent.click(within(form).getByRole("button", { name: "Already a member? Sign in" }));
      const signin = await screen.findByTestId("join-signin");
      fireEvent.change(within(signin).getByLabelText("Mobile number"), {
        target: { value: "6710000000" },
      });
      submit(signin);
    }
    return screen.findByTestId("join-otp");
  }
  const expectPinned = async (text: string) => {
    const message = await screen.findByTestId("join-error");
    expect(message.textContent).toBe(text);
    expect(message.closest(".pdock")).not.toBeNull();
    expect(screen.getByTestId("sheet").querySelector("[aria-invalid]")).toBeNull();
  };

  it.each<RewardsErrorCode>(["account_suspended", "signup_conflict"])(
    "%s on the code step",
    async (code) => {
      await toOtp(
        fakeApi({ verify: vi.fn(async () => Promise.reject(new RewardsApiError(code, 403))) }),
      );
      fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "246810" } });
      fireEvent.click(screen.getByRole("button", { name: "Verify" }));
      await expectPinned(ERROR_COPY[code]);
    },
  );

  it("a refused number when asking for another code", async () => {
    const api = fakeApi();
    await toOtp(api, "signin");
    vi.mocked(api.requestCode).mockRejectedValueOnce(
      new RewardsApiError("sandbox_number_not_allowed", 422),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    await expectPinned(ERROR_COPY.sandbox_number_not_allowed);
  });

  it("invalid_sign_in_email stays with the email field when there is one", async () => {
    const form = await openJoin(
      fakeApi({
        requestCode: vi.fn(async () =>
          Promise.reject(new RewardsApiError("invalid_sign_in_email", 422)),
        ),
      }),
    );
    fireEvent.click(within(form).getByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.click(within(signin).getByTestId("join-method-email"));
    const field = within(signin).getByLabelText("Email");
    fireEvent.change(field, { target: { value: "member@example.test" } });
    fireEvent.click(within(signin).getByRole("button", { name: "Email me a code" }));
    const message = await screen.findByTestId("join-error");
    expect(message.textContent).toBe(ERROR_COPY.invalid_sign_in_email);
    expect(field.getAttribute("aria-describedby")).toBe(message.id);
  });
});

describe("Join: editing clears the error it's about", () => {
  const invalid = () => screen.getByTestId("sheet").querySelectorAll("[aria-invalid]").length;

  it("clears the date error before focus moves on, so the next part isn't read with it", async () => {
    const form = await openJoin(fakeApi());
    fill(form, ["02", "30", "1995"]);
    submit(form);
    await screen.findByTestId("join-error");
    expect(invalid()).toBe(2);
    const day = within(form).getByLabelText("Day, 2 digits");
    let described: string | null = "never focused";
    day.addEventListener("focus", () => {
      described = day.getAttribute("aria-describedby");
    });
    fireEvent.change(within(form).getByLabelText("Month, 2 digits"), { target: { value: "03" } });
    expect(document.activeElement).toBe(day);
    expect(described).toBeNull();
    expect(invalid()).toBe(0);
    expect(screen.queryByTestId("join-error")).toBeNull();
  });

  it("clears a refused number when the number is edited, not when something else is", async () => {
    const form = await openJoin(
      fakeApi({
        signup: vi.fn(async () =>
          Promise.reject(new RewardsApiError("sandbox_number_not_allowed", 422)),
        ),
      }),
    );
    fill(form, ["01", "15", "1990"]);
    submit(form);
    await screen.findByTestId("join-error");
    fireEvent.change(within(form).getByLabelText("Email (optional)"), { target: { value: "m" } });
    expect(screen.queryByTestId("join-error")).not.toBeNull();
    fireEvent.change(within(form).getByLabelText("Mobile number"), {
      target: { value: "6710000001" },
    });
    expect(screen.queryByTestId("join-error")).toBeNull();
    expect(invalid()).toBe(0);
  });

  it("keeps an error that isn't about a field", async () => {
    const form = await openJoin(
      fakeApi({
        signup: vi.fn(async () => Promise.reject(new RewardsApiError("otp_rate_limited", 429))),
      }),
    );
    fill(form, ["01", "15", "1990"]);
    submit(form);
    await screen.findByTestId("join-error");
    fireEvent.change(within(form).getByLabelText("Mobile number"), {
      target: { value: "6710000001" },
    });
    expect(screen.queryByTestId("join-error")).not.toBeNull();
  });

  it("clears a wrong code when the code is edited", async () => {
    const form = await openJoin(
      fakeApi({
        verify: vi.fn(async () => Promise.reject(new RewardsApiError("otp_invalid", 422))),
      }),
    );
    fill(form, ["01", "15", "1990"]);
    submit(form);
    const otp = await screen.findByLabelText("6-digit code");
    fireEvent.change(otp, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await screen.findByTestId("join-error");
    fireEvent.change(otp, { target: { value: "00000" } });
    expect(screen.queryByTestId("join-error")).toBeNull();
    expect(otp.getAttribute("aria-invalid")).toBeNull();
  });

  it("clears a wrong code when the local dev banner fills the right one in", async () => {
    vi.stubEnv("VITE_SHOW_SANDBOX_OTP", "true");
    vi.resetModules(); // the banner is switched on as the module loads
    try {
      const { App: DevApp } = await import("../App");
      const { RewardsApiError: DevError } = await import("../lib/rewardsApi");
      const router = await import("react-router-dom");
      const api = fakeApi({
        signup: vi.fn(async () => ({
          status: "otp_sent" as const,
          message: "",
          preview_mode: true,
          expires_in_seconds: 600,
          sandbox_otp: "246810",
        })),
        verify: vi.fn(async () => Promise.reject(new DevError("otp_invalid", 422))),
      });
      const rtl = await import("@testing-library/react");
      rtl.render(
        <router.MemoryRouter initialEntries={["/rewards"]}>
          <DevApp rewardsApi={api} />
        </router.MemoryRouter>,
      );
      const header = screen.getByTestId("site-header");
      rtl.fireEvent.click(within(header).getByRole("button", { name: "Join" }));
      const form = await screen.findByTestId("join-form");
      fill(form, ["01", "15", "1990"]);
      submit(form);
      const otp = await screen.findByLabelText<HTMLInputElement>("6-digit code");
      rtl.fireEvent.change(otp, { target: { value: "000000" } });
      rtl.fireEvent.click(screen.getByRole("button", { name: "Verify" }));
      await screen.findByTestId("join-error");
      rtl.fireEvent.click(screen.getByRole("button", { name: "Fill it in" }));
      expect(otp.value).toBe("246810");
      expect(screen.queryByTestId("join-error")).toBeNull();
      rtl.cleanup();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
