import { describe, expect, it } from "vitest";
import {
  formatIsoForDisplayInTimeZone,
  formatIsoForTimeZoneInput,
  parseTimeZoneInputToIso,
} from "./timezone";

describe("timezone-aware announcement datetime conversion", () => {
  it("preserves exact UTC instants for Pacific/Pago_Pago (-11:00) across date boundaries", () => {
    const utcInstant = "2026-12-09T02:30:00.000Z";
    const inputVal = formatIsoForTimeZoneInput(utcInstant, "Pacific/Pago_Pago");
    expect(inputVal).toBe("2026-12-08T15:30");

    const roundTripped = parseTimeZoneInputToIso(inputVal, "Pacific/Pago_Pago");
    expect(roundTripped).toBe(utcInstant);
  });

  it("preserves exact UTC instants for Pacific/Guam (+10:00) and Pacific/Saipan (+10:00)", () => {
    const utcInstant = "2026-12-09T02:30:00.000Z";
    const guamInput = formatIsoForTimeZoneInput(utcInstant, "Pacific/Guam");
    expect(guamInput).toBe("2026-12-09T12:30");
    expect(parseTimeZoneInputToIso(guamInput, "Pacific/Guam")).toBe(utcInstant);

    const saipanInput = formatIsoForTimeZoneInput(utcInstant, "Pacific/Saipan");
    expect(saipanInput).toBe("2026-12-09T12:30");
    expect(parseTimeZoneInputToIso(saipanInput, "Pacific/Saipan")).toBe(utcInstant);
  });

  it("preserves exact UTC instants for Pacific/Palau (+09:00) across midnight", () => {
    const utcInstant = "2026-12-08T16:15:00.000Z";
    const palauInput = formatIsoForTimeZoneInput(utcInstant, "Pacific/Palau");
    expect(palauInput).toBe("2026-12-09T01:15");
    expect(parseTimeZoneInputToIso(palauInput, "Pacific/Palau")).toBe(utcInstant);
  });

  it("returns empty/null cleanly for blank inputs and formats display in target timezone", () => {
    expect(formatIsoForTimeZoneInput(null, "Pacific/Guam")).toBe("");
    expect(parseTimeZoneInputToIso("", "Pacific/Pago_Pago")).toBeNull();
    expect(formatIsoForDisplayInTimeZone("2026-12-09T02:30:00.000Z", "Pacific/Pago_Pago")).toMatch(
      /Dec 8, 2026.*3:30\s*PM/i,
    );
  });
});
