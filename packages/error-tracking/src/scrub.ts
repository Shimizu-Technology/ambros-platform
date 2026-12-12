/**
 * Strips personal data and secrets from what the web apps send to Sentry (D-24). The same rules
 * run on the API (api/app/services/error_tracking_scrubber.rb), so a change here belongs there too.
 *
 * What goes: request bodies, cookies, headers other than the user agent, and the user; any value
 * under a key that looks personal or secret (the API's filter_parameters, in short); and, inside any
 * text (messages, exception messages, URLs, breadcrumbs), the printed-QR path (/s/{code}) and
 * #code= fragments, emails, phone numbers, member codes (CGR-...), pickup codes (CG-...), QR tokens,
 * bearer tokens, JWTs and other long opaque tokens. No lookbehind, so older Safari can parse it.
 */

export const FILTERED = "[Filtered]";

const MAX_DEPTH = 8;

/** Keys whose values are never sent, matched anywhere in the key (as filter_parameters does). */
const SENSITIVE_KEY =
  /passw|email|secret|token|_key|^key$|crypt|salt|certificate|otp|ssn|cvv|cvc|contact|organization|message|details|applicant|answers|internal_notes|note|phone|address|birth|bday|dob|^(otp_)?code$|qr_code|turnstile|upload|member|pickup|claim|filename|csv|^file$|^q$|^arguments$|^args$|^data$|^body$|^cookies$/i;

const TEXT_RULES: Array<[RegExp, string]> = [
  // The printed-QR short link and the Scan tab's fragment.
  [/\/s\/[^/?#\s"']+/g, `/s/${FILTERED}`],
  [/([#&?;]code=)[^&#\s"']*/gi, `$1${FILTERED}`],
  // Any query or fragment value whose key looks secret (S3 presigned URLs included).
  [
    /([?&#;][\w.-]*(?:token|secret|signature|credential|password|key|otp|email|phone|code)=)[^&#\s"']*/gi,
    `$1${FILTERED}`,
  ],
  [/\bBearer\s+[^\s"',]+/gi, `Bearer ${FILTERED}`],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, "[jwt]"],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"],
  [/\bCGR-?[A-Z0-9]{10}\b/gi, "[member code]"],
  [/\bCG-?[A-Z0-9]{6}\b/gi, "[pickup code]"],
  // A QR token in its grouped display form (7 groups of 4).
  [/\b(?:[0-9A-Z]{4}-){6}[0-9A-Z]{4}\b/gi, "[token]"],
  // Long opaque strings: 20+ letters and digits mixed (QR tokens, API keys), or 32+ base64url
  // characters with upper case, lower case and digits (session and refresh tokens).
  [/\b(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{20,}\b/g, "[token]"],
  [/(^|[^\w-])(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{32,}(?![\w-])/g, "$1[token]"],
  // Phone numbers: E.164, and 7 to 11 digits written with spaces, dots, dashes or brackets.
  [/\+\d[\d\s().-]{6,17}\d/g, "[phone]"],
  [/(^|[^\w.])(?:\(?\d{3}\)?[\s.-]?)?\d{3}[\s.-]\d{4}(?![\w.])/g, "$1[phone]"],
  [/(^|[^\w.:/-])\d{10,11}(?![\w.])/g, "$1[phone]"],
];

export function scrubText<T>(value: T): T {
  if (typeof value !== "string") return value;
  return TEXT_RULES.reduce<string>(
    (out, [pattern, replacement]) => out.replace(pattern, replacement),
    value,
  ) as T;
}

/** Recursively filters objects and arrays: sensitive keys become [Filtered], strings are scrubbed. */
export function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return FILTERED;
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? FILTERED : scrubValue(inner, depth + 1);
    }
    return out;
  }
  return value;
}

/** The parts of a Sentry event this touches (kept loose so tests need no SDK). */
export interface ScrubbableEvent {
  message?: string;
  transaction?: string;
  request?: {
    url?: string;
    data?: unknown;
    query_string?: unknown;
    cookies?: unknown;
    headers?: Record<string, string>;
  };
  exception?: { values?: Array<{ value?: string }> };
  breadcrumbs?: ScrubbableBreadcrumb[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  user?: unknown;
}

export interface ScrubbableBreadcrumb {
  message?: string;
  data?: Record<string, unknown>;
}

/** Sentry beforeSend. Returns the event, scrubbed in place. */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  if (event.request) {
    const request = event.request;
    delete request.data;
    delete request.cookies;
    delete request.query_string;
    if (request.url) request.url = scrubText(request.url);
    const userAgent = request.headers?.["User-Agent"];
    request.headers = userAgent ? { "User-Agent": userAgent } : {};
  }
  delete event.user;
  if (event.message) event.message = scrubText(event.message);
  if (event.transaction) event.transaction = scrubText(event.transaction);
  for (const single of event.exception?.values ?? []) {
    if (single.value) single.value = scrubText(single.value);
  }
  for (const crumb of event.breadcrumbs ?? []) scrubBreadcrumb(crumb);
  if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
  // The trace context holds only Sentry's own ids, which must stay valid hex.
  if (event.contexts) {
    const { trace, ...rest } = event.contexts;
    event.contexts = {
      ...(scrubValue(rest) as Record<string, unknown>),
      ...(trace ? { trace } : {}),
    };
  }
  if (event.tags) event.tags = scrubValue(event.tags) as Record<string, unknown>;
  return event;
}

/**
 * Sentry beforeBreadcrumb. Fetch and XHR breadcrumbs keep their method, status and scrubbed URL;
 * navigation breadcrumbs their scrubbed from and to; everything else is filtered by key.
 */
export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(crumb: B): B {
  if (crumb.message) crumb.message = scrubText(crumb.message);
  if (crumb.data) {
    const data: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(crumb.data)) {
      data[key] = ["url", "from", "to"].includes(key)
        ? scrubText(inner)
        : SENSITIVE_KEY.test(key)
          ? FILTERED
          : scrubValue(inner, 1);
    }
    crumb.data = data;
  }
  return crumb;
}
