import { describe, expect, it } from "vitest";
import { AGE_GATE_MIN_AGE, DEFAULT_AGE_GATE_CONFIG } from "./index";

describe("@ambros/age-gate", () => {
  it("exports the 21+ minimum age contract skeleton", () => {
    expect(AGE_GATE_MIN_AGE).toBe(21);
    expect(DEFAULT_AGE_GATE_CONFIG.minAge).toBe(21);
  });
});
