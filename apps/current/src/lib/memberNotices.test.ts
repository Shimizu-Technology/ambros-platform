// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { markPaused, takeHistoryNotice, takeReopened } from "./memberNotices";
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

  it("on a first look, says only recent changes, then nothing until a newer one", () => {
    expect(
      takeHistoryNotice("CGR-A", [row(5, "Recent change.", 2), row(4, "Old change.", 30)], NOW),
    ).toBe("Recent change.");
    expect(takeHistoryNotice("CGR-A", [row(5, "Recent change.", 2)], NOW)).toBeNull();
    expect(
      takeHistoryNotice(
        "CGR-A",
        [row(8, "Newest."), row(7, null), row(6, "Also new."), row(5, "Recent change.")],
        NOW,
      ),
    ).toBe("Newest. 1 more change is in your history.");
  });

  it("keeps each member's seen marker apart", () => {
    takeHistoryNotice("CGR-A", [row(9, "For A.")], NOW);
    expect(takeHistoryNotice("CGR-B", [row(9, "For B.")], NOW)).toBe("For B.");
  });

  it("says the account reopened once after a pause", () => {
    expect(takeReopened()).toBe(false);
    markPaused();
    expect(takeReopened()).toBe(true);
    expect(takeReopened()).toBe(false);
  });
});
