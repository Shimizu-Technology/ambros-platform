import type { AdminNotifyMeCounts } from "../types/admin";

function people(count: number) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "person" : "people"}`;
}

/**
 * Slice N3: the list row's "Notify me" line, as "2 people waiting to be told · Told 5 people
 * (3 by email)". Null when nobody asked (or the list didn't send counts).
 */
export function notifyMeWords(counts: AdminNotifyMeCounts | null | undefined): string | null {
  if (!counts) return null;
  const parts: string[] = [];
  if (counts.waiting > 0) parts.push(`${people(counts.waiting)} waiting to be told`);
  if (counts.told > 0) {
    const email = counts.emailed > 0 ? ` (${counts.emailed.toLocaleString("en-US")} by email)` : "";
    parts.push(`Told ${people(counts.told)}${email}`);
  }
  return parts.length ? parts.join(" · ") : null;
}
