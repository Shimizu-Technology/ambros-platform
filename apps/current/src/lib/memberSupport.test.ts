import { afterEach, describe, expect, it } from "vitest";
import { fetchLegalPages } from "../data/legal";
import { ERROR_COPY } from "./rewardsApi";
import {
  contactCurrentGuam,
  DEFAULT_MEMBER_SUPPORT,
  getMemberSupport,
  resetMemberSupport,
  setMemberSupport,
} from "./memberSupport";

afterEach(() => resetMemberSupport());

describe("member support contact", () => {
  it("names the island's public inbox until the API sends a contact", () => {
    expect(getMemberSupport()).toEqual(DEFAULT_MEMBER_SUPPORT);
    expect(ERROR_COPY.account_suspended).toBe(
      "This account is paused. Contact Current Guam at info@ambrosguam.com.",
    );
    expect(ERROR_COPY.claim_closed).toContain("Contact Current Guam at info@ambrosguam.com if");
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
});
