/**
 * One-time status notices for a member (slice M5): "Your towel pickup expired. 40 points are
 * back." or "Your account is open again." Shown once, the next time the app opens after the
 * change, then never again on this device.
 *
 * What's been seen lives in localStorage, per member code. Storage can be blocked or empty (a
 * private window, cleared data); then the app just shows no notice, and the History list still
 * has every change.
 */
import type { ApiHistoryRow } from "./rewardsApi";

const PAUSED_KEY = "cg_member_paused_v1";
const SEEN_PREFIX = "cg_history_seen_v1:";
/** On a device that has never seen this member's history, only changes this recent count. */
export const FIRST_LOOK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const REOPENED_NOTICE = "Your account is open again. Welcome back.";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Blocked storage: the notice may show again, which is harmless.
  }
}

/** Sign-in was refused because staff paused the account. */
export function markPaused() {
  write(PAUSED_KEY, "1");
}

/** True once after a paused member signs in again (the pause was lifted), then false. */
export function takeReopened(): boolean {
  if (read(PAUSED_KEY) !== "1") return false;
  write(PAUSED_KEY, null);
  return true;
}

/**
 * The notice for the newest unseen change, with a count of any others, and marks them all seen.
 * `rows` is the newest page of history (newest first). null when there's nothing new to say.
 */
export function takeHistoryNotice(
  memberRef: string,
  rows: ApiHistoryRow[],
  now: number = Date.now(),
): string | null {
  const newest = rows[0];
  if (!newest) return null;
  const key = `${SEEN_PREFIX}${memberRef}`;
  const stored = Number(read(key));
  const seen = Number.isInteger(stored) && stored > 0 ? stored : null;
  write(key, String(Math.max(newest.id, seen ?? 0)));
  const fresh = rows.filter(
    (row) =>
      row.notice &&
      (seen !== null ? row.id > seen : now - Date.parse(row.created_at) <= FIRST_LOOK_WINDOW_MS),
  );
  if (!fresh.length) return null;
  const more = fresh.length - 1;
  return more > 0
    ? `${fresh[0]!.notice} ${more === 1 ? "1 more change is" : `${more} more changes are`} in your history.`
    : fresh[0]!.notice;
}
