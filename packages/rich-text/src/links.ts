// Link rules shared by the public renderer and the admin editor, so both refuse the same things.
// Allowed: https:, mailto:, tel:, and links inside the site ("/careers", "#top").
// Everything else (javascript:, data:, vbscript:, file:, protocol-relative "//host") is refused.

const ALLOWED_SCHEMES = new Set(["https", "mailto", "tel"]);

// Browsers ignore ASCII control characters and whitespace inside a URL scheme, so
// "java\tscript:" still runs. Strip them before reading the scheme.
// eslint-disable-next-line no-control-regex
const IGNORED_IN_SCHEME = /[\u0000- \u007f-\u009f]/g;

/** The safe href for a stored link, or null when the link must not be rendered as a link. */
export function safeHref(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const href = raw.trim();
  if (!href) return null;
  // Browsers silently drop tabs and newlines inside a URL ("ht\ttps://evil.com" opens
  // https://evil.com), so a stored link with any control character is refused outright.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(href)) return null;
  const compact = href.replace(IGNORED_IN_SCHEME, "");

  // Links inside the site. "//host" would leave the site with the page's scheme, so refuse it;
  // a backslash is treated as "/" by browsers, so refuse "/\host" too.
  if (compact.startsWith("/") || compact.startsWith("#")) {
    if (compact.startsWith("//") || compact.startsWith("/\\")) return null;
    return href;
  }

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact)?.[1]?.toLowerCase();
  if (!scheme || !ALLOWED_SCHEMES.has(scheme)) return null;
  // The scheme must be spelled exactly as stored ("mail to:" is not mailto:).
  if (!new RegExp(`^${scheme}:`, "i").test(href)) return null;
  if (scheme === "https") {
    // Only the full form: "https:evil.com" would also reach evil.com, but isExternalHref (and so
    // the new-tab rel="noopener") reads the plain "https://" prefix.
    if (!/^https:\/\//i.test(href)) return null;
    try {
      const url = new URL(href);
      if (!url.hostname) return null;
    } catch {
      return null;
    }
  }
  return href;
}

/** Does this link leave the site (and so open in a new tab)? */
export function isExternalHref(href: string): boolean {
  return /^https:/i.test(href.trim());
}

export type LinkInputResult = { ok: true; href: string } | { ok: false; message: string };

const EMAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/;
const PHONE = /^\+?[\d\s().-]{7,}$/;
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i;

/**
 * Turns what a person typed into the link box into a stored href, in plain words when it can't:
 * "ambros.com/careers" becomes "https://ambros.com/careers", an email address becomes a
 * mailto: link and a phone number a tel: link.
 */
export function normalizeLinkInput(input: string): LinkInputResult {
  const value = input.trim();
  if (!value) return { ok: false, message: "Type the web address the link should open." };

  let candidate = value;
  if (/^mailto:|^tel:|^https:|^\/|^#/i.test(value)) {
    candidate = value;
  } else if (/^http:\/\//i.test(value)) {
    return {
      ok: false,
      message: "Use a secure address that starts with https:// (not http://).",
    };
  } else if (EMAIL.test(value)) {
    candidate = `mailto:${value}`;
  } else if (PHONE.test(value) && /\d{7,}/.test(value.replace(/\D/g, ""))) {
    candidate = `tel:${value.replace(/[^\d+]/g, "")}`;
  } else if (DOMAIN.test(value)) {
    candidate = `https://${value}`;
  }

  const href = safeHref(candidate);
  if (!href || /\s/.test(href)) {
    return {
      ok: false,
      message:
        "That link can't be used. Use a web address (like ambros.com/careers), an email address or a phone number.",
    };
  }
  return { ok: true, href };
}
