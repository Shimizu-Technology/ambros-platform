import { AdminApiError } from "../lib/api";

export const INVALID_EMAIL_MESSAGE = "That email address doesn't look right. Check it for typos.";
export const INVITE_UNAVAILABLE_MESSAGE =
  "We couldn't send the invite just now. Wait a minute and try again.";
export const OFFLINE_MESSAGE =
  "We couldn't reach the server. Check your internet connection and try again.";

// Plain sentences for codes the API sends. A code missing here falls back to the server's own
// message when that reads as plain words, otherwise to a sentence by status.
const BY_CODE: Record<string, string> = {
  invite_email_invalid: INVALID_EMAIL_MESSAGE,
  staff_not_found: "We couldn't find that person. Refresh the page and try again.",
  missing_staff_token: "Your sign-in has ended. Sign in again to continue.",
  invalid_staff_token: "Your sign-in has ended. Sign in again to continue.",
  list_changed:
    "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
};

const BY_STATUS: Array<[(status: number) => boolean, string]> = [
  [(s) => s === 401, "Your sign-in has ended. Sign in again to continue."],
  [(s) => s === 403, "You don't have access to do that. Ask an Owner if you need it."],
  [(s) => s === 404, "We couldn't find that. It may have been removed. Refresh and try again."],
  [(s) => s === 409, "Someone else changed this at the same time. Refresh and try again."],
  [(s) => s === 422 || s === 400, "Some details need fixing. Check the form and try again."],
  [(s) => s === 429, "Too many tries in a row. Wait a minute and try again."],
  [(s) => s >= 500 || s === 0, "Something went wrong on our side. Wait a minute and try again."],
];

// Wording staff should never see: status codes, vendor and API names, snake_case keys.
const TECHNICAL =
  /\b(HTTP|status \d{3}|\d{3} error|API|Clerk|E\.164|JSON|null|undefined|slug|ID)\b|[a-z]+_[a-z_]+|#\d+/;

/** Is this Clerk telling us the email address itself is malformed (a typo)? */
function isInvalidEmailFromClerk(message: string): boolean {
  return /\b(is invalid|email_address|form_param_format_invalid|form_identifier_invalid)\b/i.test(
    message,
  );
}

/**
 * Turns any error from an admin API call into one plain sentence for staff. Never shows HTTP
 * codes, "status 500", or vendor wording such as "Clerk invitation API".
 */
export function friendlyApiError(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError) {
    if (error.code === "clerk_invitation_failed") {
      return isInvalidEmailFromClerk(error.message)
        ? INVALID_EMAIL_MESSAGE
        : INVITE_UNAVAILABLE_MESSAGE;
    }
    const mapped = BY_CODE[error.code];
    if (mapped) return mapped;
    const message = error.message?.trim();
    if (message && !TECHNICAL.test(message)) return message;
    const byStatus = BY_STATUS.find(([matches]) => matches(error.status));
    return byStatus ? byStatus[1] : fallback;
  }
  if (error instanceof TypeError) return OFFLINE_MESSAGE;
  return fallback;
}
