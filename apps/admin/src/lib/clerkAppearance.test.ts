import { describe, expect, it } from "vitest";
import { STAFF_SIGN_IN_APPEARANCE } from "./clerkAppearance";

describe("staff sign-in appearance (v4)", () => {
  const elements = STAFF_SIGN_IN_APPEARANCE.elements as Record<string, Record<string, unknown>>;

  it("keeps Clerk's step titles and instructions visible", () => {
    // MFA, one-time code, backup code and password reset steps put their instructions in the
    // header, so it is styled, never hidden.
    expect(elements.header).toBeUndefined();
    expect(elements.headerTitle?.display).toBeUndefined();
    expect(elements.headerSubtitle?.display).toBeUndefined();
  });

  it("gives every control a 44px target and 16px input text", () => {
    for (const key of [
      "formFieldInput",
      "formButtonPrimary",
      "socialButtonsBlockButton",
      "alternativeMethodsBlockButton",
      "formFieldInputShowPasswordButton",
      "otpCodeFieldInput",
    ]) {
      expect(elements[key]?.minHeight, key).toBe("44px");
    }
    expect(elements.formFieldInputShowPasswordButton?.minWidth).toBe("44px");
    expect(elements.formFieldInput?.fontSize).toBe("16px");
  });

  it("drops Clerk's own card so the sign-in is never a card inside a card", () => {
    expect(elements.card?.boxShadow).toBe("none");
    expect(elements.card?.border).toBe("0");
    expect(elements.cardBox?.boxShadow).toBe("none");
  });
});
