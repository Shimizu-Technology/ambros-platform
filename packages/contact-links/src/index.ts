// Contact links shared by the public site's desks (apps/ambros) and the admin lists
// (apps/admin), so a number or address one links the other links the same way.

const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;
const EXTENSION = /^(.*?)\s*(?:ext\.?|x)\s*(\d{1,6})$/i;

// Stored phone numbers are at most about 40 characters and an email address at most 254: anything
// far longer is not a contact value, and is refused before any pattern runs over it.
const MAX_PHONE_LENGTH = 64;
const MAX_EMAIL_LENGTH = 320;

/**
 * `+1 (671) 477-1826` → `tel:+16714771826`. Ten digits, or eleven starting with 1, are North
 * American numbers (+1: all four island companies share the plan except Palau). An international
 * number needs 7 to 15 digits after a leading +. A trailing "ext. 12" or "x12" becomes `;ext=12`.
 * Anything else (letters, a + anywhere but the start, too few digits) returns null rather than
 * a guessed link.
 */
export function telHref(raw: string | null | undefined): string | null {
  if ((raw ?? "").length > MAX_PHONE_LENGTH) return null;
  let value = (raw ?? "").trim();
  let ext = "";
  const extension = EXTENSION.exec(value);
  if (extension) {
    value = extension[1]!.trim();
    ext = `;ext=${extension[2]}`;
  }
  if (!value || /[^0-9+()\s.-]/.test(value) || value.lastIndexOf("+") > 0) return null;
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) {
    if (digits.length < 7 || digits.length > 15) return null;
    return `tel:+${digits}${ext}`;
  }
  if (digits.length === 10) return `tel:+1${digits}${ext}`;
  if (digits.length === 11 && digits.startsWith("1")) return `tel:+${digits}${ext}`;
  return null;
}

/** `+16714771826` → `https://wa.me/16714771826`. */
export function whatsappHref(raw: string | null | undefined): string | null {
  if ((raw ?? "").length > MAX_PHONE_LENGTH) return null;
  const value = (raw ?? "").trim();
  if (!/^\+[1-9]\d{6,14}$/.test(value)) return null;
  return `https://wa.me/${value.slice(1)}`;
}

/** Percent-encodes each side of the last @ so `#` or `?` can never become a fragment or query. */
export function mailtoHref(raw: string | null | undefined): string | null {
  if ((raw ?? "").length > MAX_EMAIL_LENGTH) return null;
  const value = (raw ?? "").trim();
  if (!EMAIL_PATTERN.test(value)) return null;
  const at = value.lastIndexOf("@");
  const local = encodeURIComponent(value.slice(0, at));
  const domain = encodeURIComponent(value.slice(at + 1));
  return `mailto:${local}@${domain}`;
}
