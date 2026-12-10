import { describe, expect, it } from "vitest";
import type { AuditLogEntry } from "../types/admin";
import {
  DEFAULT_FILTERS,
  hasActiveFilters,
  dayHeading,
  groupByDay,
  guamDayKey,
  guamTime,
  readFilters,
  toQuery,
  writeFilters,
} from "./activityLog";

// 2026-12-10 09:00 in Guam (UTC+10).
const NOW = new Date("2026-12-09T23:00:00Z");

function entry(id: number, createdAt: string, extra: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id,
    actor_staff_user_id: 1,
    actor_role: "owner",
    action: "brand.updated",
    target_type: "Brand",
    target_id: "4",
    metadata_json: {},
    request_id: null,
    created_at: createdAt,
    summary: `Entry ${id}`,
    actor: { kind: "staff", name: "Sam Example", staff_user_id: 1 },
    area: { key: "ambros", label: "Ambros site" },
    automatic: false,
    known_action: true,
    ...extra,
  };
}

describe("URL filters", () => {
  it("round-trips every filter through the address bar and leaves other keys alone", () => {
    const filters = {
      who: "7",
      area: "careers" as const,
      when: "custom" as const,
      from: "2026-12-01",
      to: "2026-12-09",
      auto: true,
      page: 3,
    };
    const href = writeFilters("https://admin.test/?section=audit_logs&who=1", filters);
    expect(href).toBe(
      "/?section=audit_logs&who=7&area=careers&when=custom&from=2026-12-01&to=2026-12-09&auto=1&page=3",
    );
    expect(readFilters(href.slice(1))).toEqual(filters);
  });

  it("drops values it can't use, so a hand-edited link still opens the log", () => {
    expect(
      readFilters("?who=bob&area=everything&when=forever&from=12/01/2026&auto=yes&page=-2"),
    ).toEqual(DEFAULT_FILTERS);
  });

  it("writes nothing for the defaults and keeps custom dates only for a custom range", () => {
    expect(writeFilters("https://admin.test/?section=audit_logs", DEFAULT_FILTERS)).toBe(
      "/?section=audit_logs",
    );
    expect(
      writeFilters("https://admin.test/?section=audit_logs", {
        ...DEFAULT_FILTERS,
        when: "7d",
        from: "2026-12-01",
      }),
    ).toBe("/?section=audit_logs&when=7d");
  });
});

describe("active filters", () => {
  it("counts Pick dates only once a date is picked", () => {
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, when: "custom" })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, when: "custom", from: "2026-12-01" })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, when: "custom", to: "2026-12-05" })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, when: "7d" })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, auto: true })).toBe(false);
  });
});

describe("server query", () => {
  it("turns date presets into Guam days that include today", () => {
    expect(toQuery({ ...DEFAULT_FILTERS, when: "today" }, NOW)).toMatchObject({
      from: "2026-12-10",
      to: "2026-12-10",
    });
    expect(toQuery({ ...DEFAULT_FILTERS, when: "7d" }, NOW)).toMatchObject({
      from: "2026-12-04",
      to: "2026-12-10",
    });
    expect(toQuery({ ...DEFAULT_FILTERS, when: "30d" }, NOW)).toMatchObject({
      from: "2026-11-11",
      to: "2026-12-10",
    });
  });

  it("hides automatic entries by default, and shows them when Automatic is the person chosen", () => {
    expect(toQuery(DEFAULT_FILTERS, NOW).includeAutomatic).toBe(false);
    expect(toQuery({ ...DEFAULT_FILTERS, auto: true }, NOW).includeAutomatic).toBe(true);
    expect(toQuery({ ...DEFAULT_FILTERS, who: "system" }, NOW)).toMatchObject({
      actor: "system",
      includeAutomatic: true,
    });
  });
});

describe("Guam days", () => {
  it("files an entry under its Guam day and time, not the browser's", () => {
    // 14:30 UTC on Dec 9 is 00:30 on Dec 10 in Guam.
    expect(guamDayKey("2026-12-09T14:30:00Z")).toBe("2026-12-10");
    expect(guamTime("2026-12-09T14:30:00Z")).toBe("12:30 AM");
  });

  it("names days Today, Yesterday, then by date", () => {
    expect(dayHeading("2026-12-10", NOW)).toBe("Today");
    expect(dayHeading("2026-12-09", NOW)).toBe("Yesterday");
    expect(dayHeading("2026-12-08", NOW)).toBe("Tue, Dec 8");
    expect(dayHeading("2025-12-08", NOW)).toBe("Mon, Dec 8, 2025");
  });

  it("groups by day and folds back-to-back automatic repeats into one line", () => {
    const auto = {
      automatic: true,
      action: "preview.pii_purged",
      summary: "Automatic: removed old test data from the preview site",
    };
    const days = groupByDay(
      [
        entry(1, "2026-12-10T01:00:00Z", auto),
        entry(2, "2026-12-10T00:00:00Z", auto),
        entry(3, "2026-12-09T23:00:00Z", auto),
        entry(4, "2026-12-09T22:00:00Z"),
        entry(5, "2026-12-09T13:00:00Z", auto),
      ],
      NOW,
    );
    expect(days.map((d) => d.heading)).toEqual(["Today", "Yesterday"]);
    expect(days[0]!.rows.map((r) => [r.entry.id, r.repeats.map((x) => x.id)])).toEqual([
      [1, [2, 3]],
      [4, []],
    ]);
    expect(days[1]!.rows.map((r) => r.entry.id)).toEqual([5]);
  });

  it("keeps automatic entries with different sentences on their own lines", () => {
    const expired = (id: number, points: number) =>
      entry(id, "2026-12-10T01:00:00Z", {
        automatic: true,
        action: "reward_redemption.expired",
        summary: `Automatic: closed a Rewards pickup nobody collected (${points} points refunded)`,
      });
    const [day] = groupByDay([expired(1, 200), expired(2, 100), expired(3, 100)], NOW);
    expect(day!.rows.map((r) => [r.entry.id, r.repeats.map((x) => x.id)])).toEqual([
      [1, []],
      [2, [3]],
    ]);
  });
});
