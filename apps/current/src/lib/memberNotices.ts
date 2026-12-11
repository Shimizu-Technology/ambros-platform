/**
 * One-time status notices for a member (slice M5): "Your towel pickup expired. 40 points are
 * back." or "Your account is open again." Shown once, the next time the app opens after the
 * change, then never again on this device.
 *
 * Both come from the server, per member: history rows carry a `notice`, and `/rewards/me` carries
 * `reopened_at` when staff unpaused the account. What this device has shown is one marker per
 * member code, kept together in one localStorage key and capped at MAX_MEMBERS (the least recently
 * shown drop off), so a shared phone doesn't pile up keys. Reading it (preview) never writes; the marker moves only once the
 * notice is on screen (commit), so a cancelled load or a sign-out race can't swallow a notice.
 * Storage can be blocked or empty; then the app shows the notice again, and the History list
 * still has every change.
 */
import type { ApiHistoryRow } from "./rewardsApi";

const SEEN_KEY = "cg_member_seen_v3";
/** How many members' markers one device keeps; the least recently shown go first. */
export const MAX_MEMBERS = 30;
/** On a device that has never seen this member's history, only changes this recent count. */
export const FIRST_LOOK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const REOPENED_NOTICE = "Your account is open again. Welcome back.";

/** What this device last showed a member: the newest history row id and the reopen stamp. */
interface SeenMarker {
  id: number | null;
  reopenedAt: string | null;
  /** When it was last written (ms), to drop the oldest past MAX_MEMBERS. */
  at: number;
}

function readAll(): Record<string, SeenMarker> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, SeenMarker> = {};
    for (const [ref, raw] of Object.entries(parsed as Record<string, Partial<SeenMarker>>)) {
      if (!raw || typeof raw !== "object") continue;
      out[ref] = {
        id: typeof raw.id === "number" && Number.isInteger(raw.id) ? raw.id : null,
        reopenedAt: typeof raw.reopenedAt === "string" ? raw.reopenedAt : null,
        at: typeof raw.at === "number" ? raw.at : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** A notice ready to show, and what to record once it has been shown. */
export interface PendingNotice {
  memberRef: string;
  text: string;
  seenId: number | null;
  reopenedAt: string | null;
}

function readMarker(memberRef: string): SeenMarker {
  return readAll()[memberRef] ?? { id: null, reopenedAt: null, at: 0 };
}

/**
 * The notice to show this member now, without recording anything. `rows` is the newest history
 * page (newest first); `reopenedAt` is the account's stamp from `/rewards/me`. null: nothing new.
 */
export function previewNotice(
  memberRef: string,
  rows: ApiHistoryRow[],
  reopenedAt: string | null,
  now: number = Date.now(),
): PendingNotice | null {
  const seen = readMarker(memberRef);
  const reopened =
    reopenedAt !== null &&
    reopenedAt !== seen.reopenedAt &&
    (seen.reopenedAt !== null || now - Date.parse(reopenedAt) <= FIRST_LOOK_WINDOW_MS);
  const fresh = rows.filter(
    (row) =>
      row.notice &&
      (seen.id !== null
        ? row.id > seen.id
        : now - Date.parse(row.created_at) <= FIRST_LOOK_WINDOW_MS),
  );
  if (!reopened && !fresh.length) return null;
  const more = fresh.length - 1;
  const history =
    fresh.length === 0
      ? null
      : more > 0
        ? `${fresh[0]!.notice} ${more === 1 ? "1 more change is" : `${more} more changes are`} in your history.`
        : fresh[0]!.notice;
  return {
    memberRef,
    text: [reopened ? REOPENED_NOTICE : null, history].filter(Boolean).join(" "),
    seenId: rows[0] ? Math.max(rows[0].id, seen.id ?? 0) : seen.id,
    reopenedAt: reopenedAt ?? seen.reopenedAt,
  };
}

/** Records a notice as shown on this device. Call it once the notice is on screen. */
export function commitNotice(notice: PendingNotice, now: number = Date.now()) {
  const all = readAll();
  all[notice.memberRef] = { id: notice.seenId, reopenedAt: notice.reopenedAt, at: now };
  const kept = Object.entries(all)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_MEMBERS);
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Blocked storage: the notice may show again, which is harmless.
  }
}
