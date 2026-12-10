import { describe, expect, it } from "vitest";
import { AdminApiError } from "../lib/api";
import { INVALID_EMAIL_MESSAGE, friendlyApiError } from "./apiErrors";

function apiError(status: number, code: string, message: string) {
  return new AdminApiError({ status, error: "x", code, message });
}

describe("friendlyApiError", () => {
  it("turns Clerk's 422 is invalid into the typo sentence, from either API shape", () => {
    expect(
      friendlyApiError(
        apiError(
          502,
          "clerk_invitation_failed",
          "Clerk invitation API rejected request (HTTP 422: is invalid).",
        ),
        "fallback",
      ),
    ).toBe(INVALID_EMAIL_MESSAGE);
    expect(friendlyApiError(apiError(422, "invite_email_invalid", "anything"), "fallback")).toBe(
      "That email address doesn't look right. Check it for typos.",
    );
  });

  it("never shows Clerk, HTTP codes or status numbers", () => {
    const cases = [
      apiError(502, "clerk_invitation_failed", "Unable to reach Clerk invitation API: SocketError"),
      apiError(500, "http_500", "Request failed with status 500."),
      apiError(422, "validation_failed", "A history milestone with that era_slug already exists."),
      apiError(422, "validation_failed", "Branch must be a valid branch ID"),
      apiError(403, "forbidden", "Forbidden: missing admin.staff permission"),
    ];
    for (const error of cases) {
      const message = friendlyApiError(error, "fallback");
      expect(message).not.toMatch(/Clerk|HTTP|status|\d{3}|_|\bID\b|API/);
      expect(message.length).toBeGreaterThan(10);
    }
  });

  it("keeps a server message that already reads as plain words", () => {
    expect(
      friendlyApiError(
        apiError(
          422,
          "staff_deactivated",
          "Cannot resend an invite to a deactivated staff account.",
        ),
        "fallback",
      ),
    ).toBe("Cannot resend an invite to a deactivated staff account.");
  });

  it("explains a network failure and falls back for anything else", () => {
    expect(friendlyApiError(new TypeError("Failed to fetch"), "fallback")).toMatch(
      /internet connection/,
    );
    expect(friendlyApiError(new Error("boom"), "That didn't save. Try again.")).toBe(
      "That didn't save. Try again.",
    );
  });

  it("passes each controller's own duplicate message through instead of a staff-only sentence", () => {
    expect(
      friendlyApiError(
        apiError(422, "duplicate_record", "A brand with that name already exists."),
        "fallback",
      ),
    ).toBe("A brand with that name already exists.");
    expect(
      friendlyApiError(
        apiError(
          422,
          "duplicate_role_assignment",
          "That role is listed twice for the same place. Remove one of them.",
        ),
        "fallback",
      ),
    ).toBe("That role is listed twice for the same place. Remove one of them.");
  });
});
