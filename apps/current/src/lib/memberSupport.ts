/**
 * How a member reaches Current Guam: the member support contact staff set on the admin's Legal
 * pages screen. The API sends it as `member_support` ({ email, phone, label }) with the legal
 * pages (`GET /api/v1/public/current_legal_pages`). Until that has loaded, or when it can't, the
 * island's public inbox stands in, so every "Contact Current Guam" line always names a way to
 * reach someone.
 */
import { useSyncExternalStore } from "react";

export interface MemberSupport {
  email: string;
  phone: string | null;
  label: string | null;
}

/** The island's public inbox: the API's default too (MemberSupportContact::DEFAULT_EMAIL). */
export const DEFAULT_MEMBER_SUPPORT: MemberSupport = Object.freeze({
  email: "info@ambrosguam.com",
  phone: null,
  label: null,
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
  if (!email) return null;
  return {
    email,
    phone: text(row.phone, LIMITS.phone, PHONE),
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

/** For tests: back to the island's public inbox. */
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

/** "Contact Current Guam at info@example.com" (" or <phone>" when set). No full stop. */
export function contactCurrentGuam(support: MemberSupport = current): string {
  const reach = support.phone ? `${support.email} or ${support.phone}` : support.email;
  return `Contact Current Guam at ${reach}`;
}
