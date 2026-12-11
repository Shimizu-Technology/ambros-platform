/**
 * One-time status notices for a member (slice M5): "Your towel pickup expired. 40 points are
 * back." or "Your account is open again." Shown once, the next time the app opens after the
 * change, then never again on this device.
 *
 * Both come from the server, per member: history rows carry a `notice`, and `/rewards/me` carries
 * `reopened_at` when staff unpaused the account, `won_at` when they won a prize drawing (slice
 * D1; the "You won" card on Rewards stays until they book, this is the one-time heads-up), and
 * `notify_notice` when something they tapped Notify me on started or came back (slice N3). What this device has shown is one marker per
 * member code, kept together in one localStorage key and capped at MAX_MEMBERS (the least recently
 * written drop off), so a shared phone doesn't pile up keys. Reading it (preview) never writes. A
 * notice moves the marker only once it is on screen (commit); a load with nothing to show records
 * the visit (recordVisit), so later changes aren't mistaken for a first look. Markers only ever
 * move forward, so a stale tab can't put an older one back.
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
export const WON_NOTICE = "You won a prize drawing! Open Rewards to choose where to pick it up.";

/** What this device last showed a member: the newest history row id, the reopen and win stamps. */
interface SeenMarker {
  id: number | null;
  reopenedAt: string | null;
  wonAt: string | null;
  notifyAt: string | null;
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
        wonAt: typeof raw.wonAt === "string" ? raw.wonAt : null,
        notifyAt: typeof raw.notifyAt === "string" ? raw.notifyAt : null,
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
  wonAt: string | null;
  notifyAt: string | null;
}

/** The server's Notify me heads-up (`/rewards/me` notify_notice). */
export interface NotifyNoticeStamp {
  at: string;
  text: string;
}

function readMarker(memberRef: string): SeenMarker | null {
  return readAll()[memberRef] ?? null;
}

/** The newest history row id this device has accounted for, and whether it has a marker at all. */
export function seenHistory(memberRef: string): { known: boolean; id: number | null } {
  const marker = readMarker(memberRef);
  return { known: marker !== null, id: marker?.id ?? null };
}

const laterStamp = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : Date.parse(b) > Date.parse(a) ? b : a;

/** Merges into the member's marker, never moving it backwards, and keeps the newest MAX_MEMBERS. */
function writeMarker(
  memberRef: string,
  id: number | null,
  reopenedAt: string | null,
  now: number,
  wonAt: string | null = null,
  notifyAt: string | null = null,
) {
  const all = readAll();
  const prev = all[memberRef];
  all[memberRef] = {
    id: prev?.id != null && (id === null || prev.id > id) ? prev.id : id,
    reopenedAt: laterStamp(prev?.reopenedAt ?? null, reopenedAt),
    wonAt: laterStamp(prev?.wonAt ?? null, wonAt),
    notifyAt: laterStamp(prev?.notifyAt ?? null, notifyAt),
    at: now,
  };
  const kept = Object.entries(all)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_MEMBERS);
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Blocked storage: the notice may show again, which is harmless.
  }
}

/** A server stamp newer than what this device showed (on a first look: a recent one). */
function freshStamp(
  stamp: string | null,
  seen: string | null | undefined,
  known: boolean,
  now: number,
) {
  if (stamp === null) return false;
  if (!known) return now - Date.parse(stamp) <= FIRST_LOOK_WINDOW_MS;
  return seen == null || Date.parse(stamp) > Date.parse(seen);
}

/**
 * The notice to show this member now, without recording anything. `rows` is the newest history
 * page (newest first); `reopenedAt`, `wonAt` and `notify` are the account's stamps from `/rewards/me`.
 * null: nothing new.
 */
export function previewNotice(
  memberRef: string,
  rows: ApiHistoryRow[],
  reopenedAt: string | null,
  now: number = Date.now(),
  wonAt: string | null = null,
  notify: NotifyNoticeStamp | null = null,
): PendingNotice | null {
  // First look: this device has no marker for the member at all (no notice shown, no visit).
  const seen = readMarker(memberRef);
  const recent = (at: string) => now - Date.parse(at) <= FIRST_LOOK_WINDOW_MS;
  const reopened =
    reopenedAt !== null &&
    (seen
      ? seen.reopenedAt === null || Date.parse(reopenedAt) > Date.parse(seen.reopenedAt)
      : recent(reopenedAt));
  const won = freshStamp(wonAt, seen?.wonAt, seen !== null, now);
  const told = freshStamp(notify?.at ?? null, seen?.notifyAt, seen !== null, now);
  const fresh = rows.filter(
    (row) => row.notice && (seen ? seen.id === null || row.id > seen.id : recent(row.created_at)),
  );
  if (!reopened && !won && !told && !fresh.length) return null;
  const more = fresh.length - 1;
  const history =
    fresh.length === 0
      ? null
      : more > 0
        ? `${fresh[0]!.notice} ${more === 1 ? "1 more change is" : `${more} more changes are`} in your history.`
        : fresh[0]!.notice;
  return {
    memberRef,
    text: [
      won ? WON_NOTICE : null,
      told ? notify!.text : null,
      reopened ? REOPENED_NOTICE : null,
      history,
    ]
      .filter(Boolean)
      .join(" "),
    seenId: rows[0] ? Math.max(rows[0].id, seen?.id ?? 0) : (seen?.id ?? null),
    reopenedAt: reopenedAt ?? seen?.reopenedAt ?? null,
    wonAt: wonAt ?? seen?.wonAt ?? null,
    notifyAt: notify?.at ?? seen?.notifyAt ?? null,
  };
}

/** Records a notice as shown on this device. Call it once the notice is on screen. */
export function commitNotice(notice: PendingNotice, now: number = Date.now()) {
  writeMarker(
    notice.memberRef,
    notice.seenId,
    notice.reopenedAt,
    now,
    notice.wonAt,
    notice.notifyAt,
  );
}

/**
 * A load that found nothing to show still records the visit: the newest row and the reopen stamp
 * are accounted for. Only call it with what previewNotice just returned null for.
 */
export function recordVisit(
  memberRef: string,
  rows: ApiHistoryRow[],
  reopenedAt: string | null,
  now: number = Date.now(),
  wonAt: string | null = null,
  notifyAt: string | null = null,
) {
  writeMarker(memberRef, rows[0]?.id ?? null, reopenedAt, now, wonAt, notifyAt);
}
