// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { commitNotice, previewNotice, REOPENED_NOTICE } from "./memberNotices";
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
});
