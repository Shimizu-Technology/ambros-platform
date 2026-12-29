/** The Legal pages setting supplies the contact. Until it loads use the published main line. */
import { useSyncExternalStore } from "react";

export interface MemberSupport {
  email: string | null;
  phone: string | null;
  label: string | null;
}

/** Offline equivalent of MemberSupportContact::DEFAULT. */
export const DEFAULT_MEMBER_SUPPORT: MemberSupport = Object.freeze({
  email: null,
  phone: "+1 (671) 477-1826",
  label: "Ambros HQ",
});

/**
 * The same allowlists as the API (MemberSupportContact): the email and phone go into mailto: and
 * tel: hrefs, so no `?`, `&`, brackets, quotes, angle brackets or control characters get in.
 */
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const PHONE = /^(?=.*\d)[0-9+().\- ]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const LIMITS = { email: 254, phone: 40, label: 60 } as const;

let current: MemberSupport = DEFAULT_MEMBER_SUPPORT;
const listeners = new Set<() => void>();

function text(value: unknown, limit: number, pattern?: RegExp): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > limit || CONTROL.test(trimmed)) return null;
  return pattern && !pattern.test(trimmed) ? null : trimmed;
}

/** The tel: href for a phone, or null when it has no digits. */
export function telHref(phone: string): string | null {
  const dialable = phone.replace(/[^0-9+]/g, "");
  return /\d/.test(dialable) ? `tel:${dialable}` : null;
}

/** The contact in an API payload, or null when it's missing or malformed. */
export function memberSupportFrom(value: unknown): MemberSupport | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const email = text(row.email, LIMITS.email, EMAIL);
  const phone = text(row.phone, LIMITS.phone, PHONE);
  // An older legal endpoint still supplies the former fallback before the API release.
  if (email?.toLowerCase() === "info@ambrosguam.com" && !phone && !row.label)
    return DEFAULT_MEMBER_SUPPORT;
  if (!email && !phone) return null;
  return {
    email,
    phone,
    label: text(row.label, LIMITS.label),
  };
}

export function getMemberSupport(): MemberSupport {
  return current;
}

/** Keeps a contact from the API; anything malformed is ignored and the last good one stays. */
export function setMemberSupport(value: unknown) {
  const next = memberSupportFrom(value);
  if (!next) return;
  if (
    next.email === current.email &&
    next.phone === current.phone &&
    next.label === current.label
  ) {
    return;
  }
  current = next;
  for (const listener of listeners) listener();
}

/** For tests: back to the main line. */
export function resetMemberSupport() {
  current = DEFAULT_MEMBER_SUPPORT;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMemberSupport(): MemberSupport {
  return useSyncExternalStore(subscribe, getMemberSupport, getMemberSupport);
}

/** Match the Terms when the only contact is the published main line. */
export function contactCurrentGuam(support: MemberSupport = current): string {
  if (!support.email && support.phone === DEFAULT_MEMBER_SUPPORT.phone)
    return `Call Ambros HQ at ${support.phone}`;
  const reach = [support.email, support.phone].filter(Boolean).join(" or ");
  return `Contact Current Guam at ${reach}`;
}
