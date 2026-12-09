import { useEffect, useState } from "react";
import { getPublicApiBaseUrl } from "./siteSettings";

/**
 * "Who to contact for what" desks (spec §2 item 11a). A desk is a team (role-based), it names
 * a person only when admin sets a display name, and every channel is optional. Desks carry no
 * images, so the 21+ beer and wine desk is text only and never opens the age gate.
 */
export interface PublicContactDesk {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  hours_text: string | null;
  branch: { slug: string; name: string; territory_code: string } | null;
  brand_category_slugs: string[];
  age_restricted: boolean;
  phone: string | null;
  whatsapp_e164: string | null;
  email: string | null;
  main_line_phone: string | null;
  display_contact_name: string | null;
  is_demo_placeholder: boolean;
  position: number;
}

export type DeskChannelKind = "phone" | "whatsapp" | "email" | "main_line";

export interface DeskChannel {
  kind: DeskChannelKind;
  /** Short action label for the link ("Call", "WhatsApp", "Email", "Main line"). */
  label: string;
  /** What the visitor sees (the number or address). */
  value: string;
  href: string;
  /** Accessible name, e.g. "Call Beer & Wine, +1 671 …". */
  ariaLabel: string;
}

const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

/**
 * `+1 (671) 477-1826` → `tel:+16714771826`. Branch phones may also be stored in the North
 * American local style the branch editor accepts (`(671) 000-1949`, all four branches share
 * the +1 plan except Palau): ten digits, or eleven starting with 1, become +1 numbers.
 * Anything else that is not international returns null rather than a guessed link.
 */
export function telHref(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value || /[^0-9+()\s.-]/.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) {
    if (digits.length < 7 || digits.length > 15) return null;
    return `tel:+${digits}`;
  }
  if (digits.length === 10) return `tel:+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `tel:+${digits}`;
  return null;
}

/** `+16714771826` → `https://wa.me/16714771826`. */
export function whatsappHref(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!/^\+[1-9]\d{6,14}$/.test(value)) return null;
  return `https://wa.me/${value.slice(1)}`;
}

/** Percent-encodes the mailbox so `#` or `?` in it can never become a fragment or query. */
export function mailtoHref(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!EMAIL_PATTERN.test(value)) return null;
  const at = value.lastIndexOf("@");
  const local = encodeURIComponent(value.slice(0, at));
  const domain = encodeURIComponent(value.slice(at + 1));
  return `mailto:${local}@${domain}`;
}

/** Only the channels a desk actually has, each as a working link. Unset channels never render. */
export function deskChannels(desk: PublicContactDesk): DeskChannel[] {
  const channels: DeskChannel[] = [];
  const phoneHref = telHref(desk.phone);
  if (desk.phone && phoneHref) {
    channels.push({
      kind: "phone",
      label: "Call",
      value: desk.phone,
      href: phoneHref,
      ariaLabel: `Call ${desk.name}, ${desk.phone}`,
    });
  }
  const waHref = whatsappHref(desk.whatsapp_e164);
  if (desk.whatsapp_e164 && waHref) {
    channels.push({
      kind: "whatsapp",
      label: "WhatsApp",
      value: desk.whatsapp_e164,
      href: waHref,
      ariaLabel: `Message ${desk.name} on WhatsApp, ${desk.whatsapp_e164}`,
    });
  }
  const emailHref = mailtoHref(desk.email);
  if (desk.email && emailHref) {
    channels.push({
      kind: "email",
      label: "Email",
      value: desk.email,
      href: emailHref,
      ariaLabel: `Email ${desk.name}, ${desk.email}`,
    });
  }
  const mainHref = telHref(desk.main_line_phone);
  if (desk.main_line_phone && mainHref) {
    channels.push({
      kind: "main_line",
      label: "Main line",
      value: desk.main_line_phone,
      href: mainHref,
      ariaLabel: `Call the main line for ${desk.name}, ${desk.main_line_phone}`,
    });
  }
  return channels;
}

/** Desks that cover a brand division (for `/brands` and brand detail pages). */
export function desksForCategory(
  desks: PublicContactDesk[],
  categorySlug: string | null | undefined,
): PublicContactDesk[] {
  const slug = (categorySlug ?? "").trim().toLowerCase();
  if (!slug) return [];
  return desks.filter((desk) => desk.brand_category_slugs.includes(slug));
}

export type ContactDesksFetchResult =
  { status: "ok"; desks: PublicContactDesk[] } | { status: "error"; message: string };

export const CONTACT_DESKS_ERROR =
  "The desk directory is unavailable right now. Call the main line at (671) 477-1826.";

export async function fetchPublicContactDesks(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<ContactDesksFetchResult> {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  if (!normalized) return { status: "error", message: CONTACT_DESKS_ERROR };
  try {
    const response = await fetch(`${normalized}/api/v1/public/contact_desks`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) return { status: "error", message: CONTACT_DESKS_ERROR };
    const payload = (await response.json()) as { contact_desks?: PublicContactDesk[] };
    if (!Array.isArray(payload?.contact_desks)) {
      return { status: "error", message: CONTACT_DESKS_ERROR };
    }
    return {
      status: "ok",
      desks: payload.contact_desks.filter(
        (desk) => desk && typeof desk.name === "string" && Array.isArray(desk.brand_category_slugs),
      ),
    };
  } catch {
    return { status: "error", message: CONTACT_DESKS_ERROR };
  }
}

export type ContactDesksState =
  | { status: "loading"; desks: PublicContactDesk[] }
  | { status: "ok"; desks: PublicContactDesk[] }
  | { status: "error"; desks: PublicContactDesk[]; message: string };

/** Shared loader for the desk directory (contact page, brands page, brand detail). */
export function useContactDesks(options: {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialDesks?: PublicContactDesk[];
}): ContactDesksState & { retry: () => void } {
  const { apiBaseUrl, skipRemoteFetch = false, initialDesks } = options;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ContactDesksState>(() =>
    initialDesks
      ? { status: "ok", desks: initialDesks }
      : skipRemoteFetch
        ? { status: "ok", desks: [] }
        : { status: "loading", desks: [] },
  );

  useEffect(() => {
    if (initialDesks) {
      setState({ status: "ok", desks: initialDesks });
      return;
    }
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    setState((prev) => ({ status: "loading", desks: prev.desks }));
    void fetchPublicContactDesks(apiBaseUrl, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setState(
        result.status === "ok"
          ? { status: "ok", desks: result.desks }
          : { status: "error", desks: [], message: result.message },
      );
    });
    return () => controller.abort();
  }, [apiBaseUrl, skipRemoteFetch, initialDesks, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
