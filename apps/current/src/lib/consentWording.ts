/**
 * The exact marketing consent words (slice N2, legal-compliance §6.4). `consentWording.json` is a
 * copy of the API's `config/consent_wording.json`, checked word for word by the API's
 * `consent_wording_spec.rb`. The app sends the version it showed; the server records its own copy
 * of those words, and refuses a version that isn't current (`consent_text_outdated`).
 */
import wording from "./consentWording.json";

export interface ConsentWording {
  version: string;
  channel: "sms" | "email";
  /** The bold first sentence. */
  lead: string;
  /** The rest; `{phone}` is the masked number in the in-app texts wording. */
  body: string;
  /** "See Terms and Privacy.", shown with links. */
  tail: string;
}

export const SMS_SIGNUP_WORDING = wording.sms_signup as ConsentWording;
export const SMS_APP_WORDING = wording.sms_app as ConsentWording;
export const EMAIL_WORDING = wording.email as ConsentWording;

/** The body with the masked number filled in, as the server records it. */
export function consentBody(entry: ConsentWording, phoneMasked?: string | null): string {
  return entry.body.replace("{phone}", phoneMasked ?? "your mobile number");
}
