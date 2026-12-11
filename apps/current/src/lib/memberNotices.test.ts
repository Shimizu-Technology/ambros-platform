// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  commitNotice,
  MAX_MEMBERS,
  previewNotice,
  recordVisit,
  REOPENED_NOTICE,
  WON_NOTICE,
} from "./memberNotices";
import type { ApiHistoryRow } from "./rewardsApi";

const NOW = Date.parse("2026-12-11T00:00:00Z");
const DAY = 24 * 3600 * 1000;

function row(id: number, notice: string | null, ageDays = 1): ApiHistoryRow {
  return {
    id,
    kind: "staff_adjustment",
    points: 5,
    title: "Adjusted by Current Guam: goodwill",
    detail: null,
    notice,
    created_at: new Date(NOW - ageDays * DAY).toISOString(),
  };
}

describe("member notices (slice M5)", () => {
  beforeEach(() => window.localStorage.clear());

  it("previews without recording, then stays quiet once committed", () => {
    const rows = [row(5, "Recent change.", 2), row(4, "Old change.", 30)];
    const first = previewNotice("CGR-A", rows, null, NOW);
    expect(first?.text).toBe("Recent change.");
    // A preview alone (say, a cancelled load) records nothing.
    expect(previewNotice("CGR-A", rows, null, NOW)?.text).toBe("Recent change.");
    commitNotice(first!);
    expect(previewNotice("CGR-A", rows, null, NOW)).toBeNull();
    expect(
      previewNotice(
        "CGR-A",
        [row(8, "Newest."), row(7, null), row(6, "Also new."), ...rows],
        null,
        NOW,
      )?.text,
    ).toBe("Newest. 1 more change is in your history.");
  });

  it("keeps each member's marker apart", () => {
    commitNotice(previewNotice("CGR-A", [row(9, "For A.")], null, NOW)!);
    expect(previewNotice("CGR-B", [row(9, "For B.")], null, NOW)?.text).toBe("For B.");
  });

  it("says a drawing win once per win stamp, for that member only (slice D1)", () => {
    const won = new Date(NOW - DAY).toISOString();
    const first = previewNotice("CGR-W", [], null, NOW, won);
    expect(first?.text).toBe(WON_NOTICE);
    expect(previewNotice("CGR-OTHER", [], null, NOW, null)).toBeNull();
    commitNotice(first!);
    expect(previewNotice("CGR-W", [], null, NOW, won)).toBeNull();
    const later = new Date(NOW).toISOString();
    expect(previewNotice("CGR-W", [], null, NOW, later)?.text).toBe(WON_NOTICE);
  });

  it("says a Notify me notice once per stamp, for that member only (slice N3)", () => {
    const told = { at: new Date(NOW - DAY).toISOString(), text: "“Spec Hat” is back in stock." };
    const first = previewNotice("CGR-N", [], null, NOW, null, told);
    expect(first?.text).toBe(told.text);
    expect(previewNotice("CGR-OTHER", [], null, NOW, null, null)).toBeNull();
    commitNotice(first!);
    expect(previewNotice("CGR-N", [], null, NOW, null, told)).toBeNull();
    const next = { at: new Date(NOW).toISOString(), text: "“Spec Party” has started." };
    expect(previewNotice("CGR-N", [], null, NOW, null, next)?.text).toBe(next.text);
    // An old stamp on a device that never saw this member is past the first-look window.
    const old = { at: new Date(NOW - 30 * DAY).toISOString(), text: "old" };
    expect(previewNotice("CGR-NEW", [], null, NOW, null, old)).toBeNull();
  });

  it("says the account reopened once per server stamp, for that member only", () => {
    const stamp = new Date(NOW - DAY).toISOString();
    const pending = previewNotice("CGR-A", [], stamp, NOW);
    expect(pending?.text).toBe(REOPENED_NOTICE);
    commitNotice(pending!);
    expect(previewNotice("CGR-A", [], stamp, NOW)).toBeNull();
    expect(previewNotice("CGR-B", [], null, NOW)).toBeNull();
    const later = new Date(NOW).toISOString();
    expect(previewNotice("CGR-A", [], later, NOW)?.text).toBe(REOPENED_NOTICE);
  });

  it("keeps one capped key, dropping the least recently shown member", () => {
    for (let i = 0; i < MAX_MEMBERS + 5; i += 1) {
      commitNotice(previewNotice(`CGR-${i}`, [row(9, `For ${i}.`)], null, NOW)!, NOW + i);
    }
    expect(Object.keys(window.localStorage)).toEqual(["cg_member_seen_v3"]);
    const kept = Object.keys(JSON.parse(window.localStorage.getItem("cg_member_seen_v3")!));
    expect(kept).toHaveLength(MAX_MEMBERS);
    expect(kept).not.toContain("CGR-0");
    expect(kept).toContain(`CGR-${MAX_MEMBERS + 4}`);
    // The oldest member was dropped, so their notice would show again; a kept one stays quiet.
    expect(previewNotice("CGR-0", [row(9, "For 0.")], null, NOW)).not.toBeNull();
    expect(previewNotice(`CGR-${MAX_MEMBERS + 4}`, [row(9, "x")], null, NOW)).toBeNull();
  });

  it("a first visit with nothing to show still counts, so a later old-looking change shows", () => {
    // QR-only history on the first visit: no notice, but the visit is recorded.
    const scans = [row(3, null, 1)];
    expect(previewNotice("CGR-V", scans, null, NOW)).toBeNull();
    recordVisit("CGR-V", scans, null, NOW);
    // Ten days later an adjustment from nine days ago is still new to this device.
    const later = NOW + 10 * DAY;
    expect(previewNotice("CGR-V", [row(4, "Adjusted.", -1), ...scans], null, later)?.text).toBe(
      "Adjusted.",
    );
    // A reopening older than the first-look window shows too, once the device has a marker.
    const oldStamp = new Date(later - 8 * DAY).toISOString();
    expect(previewNotice("CGR-V", scans, oldStamp, later)?.text).toBe(REOPENED_NOTICE);
  });

  it("never moves a marker backwards when a stale tab commits an older notice", () => {
    const newer = previewNotice("CGR-M", [row(11, "Eleven."), row(10, "Ten.")], null, NOW)!;
    const older = { ...newer, seenId: 10, reopenedAt: null };
    commitNotice(newer, NOW);
    commitNotice(older, NOW + 1);
    expect(previewNotice("CGR-M", [row(11, "Eleven."), row(10, "Ten.")], null, NOW)).toBeNull();
  });
});
