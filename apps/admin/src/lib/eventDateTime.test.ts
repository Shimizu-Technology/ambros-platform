import { describe, expect, it } from "vitest";
import { formatIsoForTimeZoneInput, parseTimeZoneInputToIso } from "./eventDateTime";

describe("eventDateTime timezone-aware round-trip helpers", () => {
  it("round-trips UTC timestamps stably in Pacific/Guam (+10:00)", () => {
    const originalIso = "2027-09-12T08:00:00.000Z";
    const formatted = formatIsoForTimeZoneInput(originalIso, "Pacific/Guam");
    expect(formatted).toBe("2027-09-12T18:00");

    const parsedBack = parseTimeZoneInputToIso(formatted, "Pacific/Guam");
    expect(parsedBack).toBe(originalIso);

    // Date-boundary crossing: 2027-07-18T20:00:00Z is 2027-07-19T06:00 in Pacific/Guam
    const crossDayIso = "2027-07-18T20:00:00.000Z";
    const crossDayInput = formatIsoForTimeZoneInput(crossDayIso, "Pacific/Guam");
    expect(crossDayInput).toBe("2027-07-19T06:00");
    expect(parseTimeZoneInputToIso(crossDayInput, "Pacific/Guam")).toBe(crossDayIso);
  });

  it("round-trips UTC timestamps stably in Pacific/Pago_Pago (-11:00)", () => {
    const originalIso = "2027-09-12T08:00:00.000Z";
    const formatted = formatIsoForTimeZoneInput(originalIso, "Pacific/Pago_Pago");
    expect(formatted).toBe("2027-09-11T21:00");

    const parsedBack = parseTimeZoneInputToIso(formatted, "Pacific/Pago_Pago");
    expect(parsedBack).toBe(originalIso);

    // Midnight boundary in Pago Pago (-11:00): 2027-10-10T11:00:00Z is 2027-10-10T00:00
    const midnightIso = "2027-10-10T11:00:00.000Z";
    const midnightInput = formatIsoForTimeZoneInput(midnightIso, "Pacific/Pago_Pago");
    expect(midnightInput).toBe("2027-10-10T00:00");
    expect(parseTimeZoneInputToIso(midnightInput, "Pacific/Pago_Pago")).toBe(midnightIso);
  });

  it("round-trips cleanly for Pacific/Saipan (+10:00) and Pacific/Palau (+09:00)", () => {
    const originalIso = "2027-11-05T14:30:00.000Z";

    const saipanInput = formatIsoForTimeZoneInput(originalIso, "Pacific/Saipan");
    expect(saipanInput).toBe("2027-11-06T00:30");
    expect(parseTimeZoneInputToIso(saipanInput, "Pacific/Saipan")).toBe(originalIso);

    const palauInput = formatIsoForTimeZoneInput(originalIso, "Pacific/Palau");
    expect(palauInput).toBe("2027-11-05T23:30");
    expect(parseTimeZoneInputToIso(palauInput, "Pacific/Palau")).toBe(originalIso);
  });

  it("handles null and empty strings safely", () => {
    expect(formatIsoForTimeZoneInput(null, "Pacific/Guam")).toBe("");
    expect(formatIsoForTimeZoneInput("", "Pacific/Guam")).toBe("");
    expect(parseTimeZoneInputToIso("", "Pacific/Guam")).toBeNull();
    expect(parseTimeZoneInputToIso("   ", "Pacific/Pago_Pago")).toBeNull();
  });
});
