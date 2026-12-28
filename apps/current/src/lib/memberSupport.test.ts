import { afterEach, describe, expect, it } from "vitest";
import { fetchLegalPages } from "../data/legal";
import { ERROR_COPY, RewardsApiError } from "./rewardsApi";
import {
  contactCurrentGuam,
  DEFAULT_MEMBER_SUPPORT,
  getMemberSupport,
  memberSupportFrom,
  resetMemberSupport,
  setMemberSupport,
  telHref,
} from "./memberSupport";

afterEach(() => resetMemberSupport());

describe("member support contact", () => {
  it("names the main line until the API sends a contact", () => {
    expect(getMemberSupport()).toEqual(DEFAULT_MEMBER_SUPPORT);
    expect(ERROR_COPY.account_suspended).toBe(
      "This account is paused. Contact Current Guam at +1 (671) 477-1826.",
    );
    expect(ERROR_COPY.claim_closed).toContain("Contact Current Guam at +1 (671) 477-1826 if");
  });

  it("uses the phone alone and recognizes the previous API default", () => {
    setMemberSupport({ email: null, phone: "671-000-0100" });
    expect(contactCurrentGuam()).toBe("Contact Current Guam at 671-000-0100");
    setMemberSupport({ email: "info@ambrosguam.com", phone: null, label: null });
    expect(getMemberSupport()).toEqual(DEFAULT_MEMBER_SUPPORT);
  });

  it("uses the saved contact in every Contact Current Guam line", () => {
    setMemberSupport({ email: "help@example.test", phone: "671-000-0100", label: "Rewards help" });
    expect(contactCurrentGuam()).toBe("Contact Current Guam at help@example.test or 671-000-0100");
    for (const code of [
      "account_suspended",
      "email_is_sign_in",
      "claim_closed",
      "winner_changed",
    ] as const) {
      expect(ERROR_COPY[code]).toContain("Contact Current Guam at help@example.test");
    }
  });

  it("ignores a malformed contact and keeps the last good one", () => {
    setMemberSupport({ email: "help@example.test" });
    setMemberSupport({ email: "not an email" });
    setMemberSupport(null);
    expect(getMemberSupport().email).toBe("help@example.test");
  });

  it("is read from the legal pages response", async () => {
    const page = { markdown: "# Synthetic", updated_at: null };
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({
          legal_pages: { terms: page, privacy: page, official_rules: page },
          member_support: { email: "desk@example.test", phone: null, label: null },
        }),
        { status: 200 },
      );
    await fetchLegalPages("https://api.example.test", fetchImpl as typeof fetch);
    expect(getMemberSupport()).toEqual({ email: "desk@example.test", phone: null, label: null });
  });

  it.each([
    "help@ambrosguam.com?bcc=attacker@evil.test",
    "help@x.test)[click](https://evil.test",
    "<help@example.test>",
    "help@example.test>",
    '"help"@example.test',
    "help@example.test\u0000",
    "help@exa\tmple.test",
    "help&me@example.test",
  ])("refuses the email %j", (email) => {
    expect(memberSupportFrom({ email })).toBeNull();
  });

  it("drops a phone or label that fails its check, and keeps the email", () => {
    for (const phone of ["() - .", "671?000", "<671>", "671\n0000100", "6".repeat(41)]) {
      expect(memberSupportFrom({ email: "help@example.test", phone })?.phone).toBeNull();
    }
    expect(
      memberSupportFrom({ email: "help@example.test", label: "Help\u0007desk" })?.label,
    ).toBeNull();
    expect(
      memberSupportFrom({ email: "help@example.test", label: "x".repeat(61) })?.label,
    ).toBeNull();
    expect(
      memberSupportFrom({ email: "help@example.test", phone: "+1 (671) 000-0100" })?.phone,
    ).toBe("+1 (671) 000-0100");
  });

  it("links a phone as tel: only when it has digits", () => {
    expect(telHref("+1 (671) 000-0100")).toBe("tel:+16710000100");
    expect(telHref("( ) -")).toBeNull();
  });

  it("shows the API's live contact for a paused account or a sign-in email", () => {
    const paused = new RewardsApiError(
      "account_suspended",
      403,
      "This account is paused. Contact Current Guam at desk@example.test.",
    );
    expect(paused.message).toBe(
      "This account is paused. Contact Current Guam at desk@example.test.",
    );
    expect(new RewardsApiError("account_suspended", 403).message).toContain("+1 (671) 477-1826");
  });
});
