import { describe, expect, it } from "vitest";
import { evaluateDob, getEligibilityDate, getReferenceDate, splitPastedDob } from "./dob.js";

describe("DOB validation and 21+ boundary matrix (Test #5)", () => {
  const guamToday = { year: 2026, month: 12, day: 8 };

  it("passes when DOB is exactly today minus 21 years", () => {
    const result = evaluateDob("12", "08", "2005", { now: guamToday });
    expect(result).toEqual({ kind: "eligible", minAge: 21 });
  });

  it("locks out when DOB is today minus 21 years plus 1 day", () => {
    const result = evaluateDob("12", "09", "2005", { now: guamToday });
    expect(result).toEqual({ kind: "underage", minAge: 21 });
  });

  it("turns Feb 29 birth date 21 on March 1 in non-leap years (Feb 28 fails, Mar 1 passes)", () => {
    // Born Feb 29, 2004 -> 2025 is a non-leap year
    expect(getEligibilityDate({ year: 2004, month: 2, day: 29 }, 21)).toEqual({
      year: 2025,
      month: 3,
      day: 1,
    });

    const onFeb28 = evaluateDob("02", "29", "2004", {
      now: { year: 2025, month: 2, day: 28 },
    });
    expect(onFeb28).toEqual({ kind: "underage", minAge: 21 });

    const onMar1 = evaluateDob("02", "29", "2004", {
      now: { year: 2025, month: 3, day: 1 },
    });
    expect(onMar1).toEqual({ kind: "eligible", minAge: 21 });
  });

  it("handles deterministic Pacific/Guam timezone conversion across UTC midnight", () => {
    // 2026-12-07T14:30:00Z is 2026-12-08 00:30:00 ChST (Pacific/Guam, UTC+10)
    const utcInstant = new Date("2026-12-07T14:30:00Z");
    expect(getReferenceDate(utcInstant, "Pacific/Guam")).toEqual({
      year: 2026,
      month: 12,
      day: 8,
    });

    const result = evaluateDob("12", "08", "2005", {
      now: utcInstant,
      timeZone: "Pacific/Guam",
    });
    expect(result).toEqual({ kind: "eligible", minAge: 21 });
  });

  it("rejects invalid calendar dates (02/30, 04/31, 02/29 non-leap) with validation error, NEVER lockout", () => {
    for (const [m, d, y] of [
      ["02", "30", "1995"],
      ["04", "31", "1995"],
      ["02", "29", "2001"],
      ["02", "29", "1900"],
    ]) {
      const result = evaluateDob(m!, d!, y!, { now: guamToday });
      expect(result.kind).toBe("invalid");
      if (result.kind === "invalid") {
        expect(result.code).toBe("invalid_calendar_date");
      }
    }
  });

  it("rejects future dates, 2-digit years, and years < 1900 with validation error, NEVER lockout", () => {
    const future = evaluateDob("12", "09", "2026", { now: guamToday });
    expect(future.kind).toBe("invalid");
    if (future.kind === "invalid") expect(future.code).toBe("future_date");

    const twoDigitYear = evaluateDob("05", "15", "95", { now: guamToday });
    expect(twoDigitYear.kind).toBe("invalid");
    if (twoDigitYear.kind === "invalid") expect(twoDigitYear.code).toBe("invalid_year");

    const pre1900 = evaluateDob("05", "15", "1899", { now: guamToday });
    expect(pre1900.kind).toBe("invalid");
    if (pre1900.kind === "invalid") expect(pre1900.code).toBe("invalid_year");

    const empty = evaluateDob("", "", "", { now: guamToday });
    expect(empty.kind).toBe("invalid");
    if (empty.kind === "invalid") expect(empty.code).toBe("empty");

    const badMonth = evaluateDob("13", "10", "1990", { now: guamToday });
    expect(badMonth.kind).toBe("invalid");
    if (badMonth.kind === "invalid") expect(badMonth.code).toBe("invalid_month");
  });

  it("splits pasted DOB strings in delimited and 8-digit formats", () => {
    expect(splitPastedDob("01/15/1995")).toEqual({ month: "01", day: "15", year: "1995" });
    expect(splitPastedDob("1-5-1995")).toEqual({ month: "01", day: "05", year: "1995" });
    expect(splitPastedDob("01151995")).toEqual({ month: "01", day: "15", year: "1995" });
    expect(splitPastedDob("not a date")).toBeNull();
  });
});
