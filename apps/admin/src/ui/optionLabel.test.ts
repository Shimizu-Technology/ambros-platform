import { describe, expect, it } from "vitest";
import { optionLabel, OPTION_LABEL_MAX } from "./optionLabel";

describe("optionLabel", () => {
  it("keeps short text as it is", () => {
    expect(optionLabel("Harmon warehouse racks")).toBe("Harmon warehouse racks");
  });

  it("cuts a long photo description at a word, within the limit, and adds an ellipsis", () => {
    const long =
      "Group of about fourteen synthetic managers and family members in matching red logo shirts standing in front of the building";
    const out = optionLabel(long);
    expect(out.length).toBeLessThanOrEqual(OPTION_LABEL_MAX);
    expect(out.endsWith("…")).toBe(true);
    expect(long.startsWith(out.slice(0, -1))).toBe(true);
    expect(out.slice(0, -1).endsWith(" ")).toBe(false);
  });

  it("cuts a long word with no spaces too", () => {
    const out = optionLabel("poc-v1/ambros-mosaic/".repeat(6), 30);
    expect(out.length).toBeLessThanOrEqual(30);
    expect(out.endsWith("…")).toBe(true);
  });
});
