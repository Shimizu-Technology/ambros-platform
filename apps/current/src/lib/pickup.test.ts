import { describe, expect, it } from "vitest";
import { pickupWhereLine } from "./pickup";

describe("pickupWhereLine (B-17)", () => {
  it("counts the stores staff list instead of a fixed number", () => {
    expect(pickupWhereLine(7)).toBe("Pick it up at one of 7 stores.");
    expect(pickupWhereLine(3)).toBe("Pick it up at one of 3 stores.");
    expect(pickupWhereLine(1)).toBe("Pick it up at a store.");
    expect(pickupWhereLine(0)).toBe("Pick it up at a store.");
  });
});
