/**
 * One-time status notices for a member (slice M5): "Your towel pickup expired. 40 points are
 * back." or "Your account is open again." Shown once, the next time the app opens after the
 * change, then never again on this device.
 *
 * Both come from the server, per member: history rows carry a `notice`, and `/rewards/me` carries
 * `reopened_at` when staff unpaused the account. What this device has shown is one marker per
 * member code in localStorage. Reading it (preview) never writes; the marker moves only once the
 * notice is on screen (commit), so a cancelled load or a sign-out race can't swallow a notice.
 * Storage can be blocked or empty; then the app shows the notice again, and the History list
 * still has every change.
 */
import type { ApiHistoryRow } from "./rewardsApi";

const SEEN_PREFIX = "cg_member_seen_v2:";
/** On a device that has never seen this member's history, only changes this recent count. */
export const FIRST_LOOK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const REOPENED_NOTICE = "Your account is open again. Welcome back.";

/** What this device last showed a member: the newest history row id and the reopen stamp. */
interface SeenMarker {
  id: number | null;
  reopenedAt: string | null;
}

/** A notice ready to show, and what to record once it has been shown. */
export interface PendingNotice {
  memberRef: string;
  text: string;
  seenId: number | null;
  reopenedAt: string | null;
}

function readMarker(memberRef: string): SeenMarker {
  try {
    const raw = window.localStorage.getItem(`${SEEN_PREFIX}${memberRef}`);
    const parsed = raw ? (JSON.parse(raw) as Partial<SeenMarker>) : {};
    return {
      id: typeof parsed.id === "number" && Number.isInteger(parsed.id) ? parsed.id : null,
      reopenedAt: typeof parsed.reopenedAt === "string" ? parsed.reopenedAt : null,
    };
  } catch {
    return { id: null, reopenedAt: null };
  }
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
export function commitNotice(notice: PendingNotice) {
  try {
    window.localStorage.setItem(
      `${SEEN_PREFIX}${notice.memberRef}`,
      JSON.stringify({ id: notice.seenId, reopenedAt: notice.reopenedAt }),
    );
  } catch {
    // Blocked storage: the notice may show again, which is harmless.
  }
}
