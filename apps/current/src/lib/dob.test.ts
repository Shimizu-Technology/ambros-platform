import { describe, expect, it } from "vitest";
import { cleanDobField, daysInMonth, parseDob, splitPastedDob } from "./dob";
import { guamTime } from "./time";

// "Today" is Thu Dec 10, 2026 in Guam, though it is still Dec 9 in UTC.
const NOW = guamTime(2026, 12, 10, 9);

describe("parseDob", () => {
  it("returns YYYY-MM-DD for a real past date", () => {
    expect(parseDob("1", "5", "1990", NOW)).toEqual({ ok: true, iso: "1990-01-05" });
    expect(parseDob("12", "31", "1999", NOW)).toEqual({ ok: true, iso: "1999-12-31" });
  });

  it("asks for all three parts", () => {
    expect(parseDob("", "05", "1990", NOW)).toMatchObject({ ok: false, reason: "incomplete" });
    expect(parseDob("01", "05", "90", NOW)).toMatchObject({ ok: false, reason: "incomplete" });
    expect(parseDob("1a", "05", "1990", NOW)).toMatchObject({ ok: false, reason: "incomplete" });
  });

  it("refuses dates that don't exist", () => {
    expect(parseDob("02", "30", "1995", NOW)).toMatchObject({
      ok: false,
      reason: "not_a_date",
      message: "That date doesn’t exist. Check the month and day.",
    });
    expect(parseDob("13", "01", "1990", NOW)).toMatchObject({ reason: "not_a_date" });
    expect(parseDob("04", "31", "1990", NOW)).toMatchObject({ reason: "not_a_date" });
    expect(parseDob("00", "10", "1990", NOW)).toMatchObject({ reason: "not_a_date" });
    expect(parseDob("05", "00", "1990", NOW)).toMatchObject({ reason: "not_a_date" });
  });

  it("accepts Feb 29 only in leap years", () => {
    expect(parseDob("02", "29", "2004", NOW)).toEqual({ ok: true, iso: "2004-02-29" });
    expect(parseDob("02", "29", "2000", NOW)).toEqual({ ok: true, iso: "2000-02-29" });
    expect(parseDob("02", "29", "2003", NOW)).toMatchObject({ reason: "not_a_date" });
    expect(parseDob("02", "29", "1900", NOW)).toMatchObject({ reason: "not_a_date" });
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
  });

  it("uses the Guam calendar day for the future check", () => {
    expect(parseDob("12", "10", "2026", NOW)).toEqual({ ok: true, iso: "2026-12-10" });
    expect(parseDob("12", "11", "2026", NOW)).toMatchObject({ reason: "future" });
    expect(parseDob("01", "01", "2027", NOW)).toMatchObject({ reason: "future" });
  });

  it("refuses years before 1900", () => {
    expect(parseDob("01", "01", "1899", NOW)).toMatchObject({ reason: "too_old" });
  });

  it("leaves the 21+ decision to the server: an under-21 date is still a valid date", () => {
    expect(parseDob("06", "15", "2010", NOW)).toEqual({ ok: true, iso: "2010-06-15" });
  });
});

describe("DOB field helpers", () => {
  it("keeps digits only, clipped to MM / DD / YYYY lengths", () => {
    expect(cleanDobField("1a2b3", 0)).toBe("12");
    expect(cleanDobField("０7", 1)).toBe("7");
    expect(cleanDobField("199012", 2)).toBe("1990");
  });

  it("splits a pasted full date", () => {
    expect(splitPastedDob("01/15/1990")).toEqual(["01", "15", "1990"]);
    expect(splitPastedDob("1-5-1990")).toEqual(["1", "5", "1990"]);
    expect(splitPastedDob("01151990")).toEqual(["01", "15", "1990"]);
    expect(splitPastedDob("Jan 15 1990")).toBeNull();
  });
});
