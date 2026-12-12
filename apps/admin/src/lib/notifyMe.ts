import type { AdminNotifyMeCounts } from "../types/admin";

function people(count: number) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "person" : "people"}`;
}

const WHEN = {
  promotion: "when it starts",
  item: "when it's back in stock",
} as const;

/**
 * Slice N3: the list row's "Notify me" line, as "2 people asked to be told when it starts · Told 5
 * people so far (3 also by email)". "Told" is a running total: every sell-out and restock adds to
 * it. Null when nobody asked (or the list didn't send counts).
 */
export function notifyMeWords(
  counts: AdminNotifyMeCounts | null | undefined,
  kind: keyof typeof WHEN,
): string | null {
  if (!counts) return null;
  const parts: string[] = [];
  if (counts.waiting > 0) {
    parts.push(`${people(counts.waiting)} asked to be told ${WHEN[kind]}`);
  }
  if (counts.told > 0) {
    const email =
      counts.emailed > 0 ? ` (${counts.emailed.toLocaleString("en-US")} also by email)` : "";
    parts.push(`Told ${people(counts.told)} so far${email}`);
  }
  return parts.length ? parts.join(" · ") : null;
}
