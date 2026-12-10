import { describe, expect, it } from "vitest";
import { optionLabel, OPTION_LABEL_MAX, uniqueOptionLabels } from "./optionLabel";

const LONG =
  "Group of about fourteen synthetic managers and family members in matching red logo shirts standing in front of the building";

describe("optionLabel", () => {
  it("keeps short text as it is", () => {
    expect(optionLabel("Harmon warehouse racks")).toBe("Harmon warehouse racks");
  });

  it("keeps the start and the end of a long description, within the limit", () => {
    const out = optionLabel(LONG);
    expect(Array.from(out).length).toBeLessThanOrEqual(OPTION_LABEL_MAX);
    expect(out.startsWith("Group of about fourteen")).toBe(true);
    expect(out.endsWith("of the building")).toBe(true);
    expect(out).toContain("… ");
  });

  it("never splits an emoji at either cut", () => {
    for (const text of [
      `${"A".repeat(37)}😀${"B".repeat(40)}`, // emoji astride the cut at the start
      `${"A".repeat(40)}👩‍👩‍👧${"B".repeat(20)}`, // family emoji (one grapheme) where the end begins
      `${"A".repeat(58)}😀tail`, // CodeRabbit's case
    ]) {
      const out = optionLabel(text);
      // A lone surrogate is malformed text; encodeURIComponent throws on it.
      expect(() => encodeURIComponent(out)).not.toThrow();
      expect(out.includes("‍") ? out.includes("👩‍👩‍👧") : true).toBe(true);
    }
  });
});

describe("uniqueOptionLabels", () => {
  it("never shows two options the same, even when names differ only in the middle", () => {
    const shared = "Synthetic Island Sparkling Water Extra Long Seasonal Name";
    const labels = uniqueOptionLabels([
      { id: 11, text: `${shared} Lime Edition — for the summer weekend promotion` },
      { id: 12, text: `${shared} Mango Edition — for the summer weekend promotion` },
      { id: 13, text: "Short brand" },
    ]);
    const shown = [...labels.values()];
    expect(new Set(shown).size).toBe(3);
    expect(labels.get(13)).toBe("Short brand");
    expect(labels.get(11)!.endsWith(" #11")).toBe(true);
    expect(labels.get(12)!.endsWith(" #12")).toBe(true);
    for (const label of shown) expect(Array.from(label).length).toBeLessThanOrEqual(60);
  });

  it("tells apart descriptions that differ only at the end without adding numbers", () => {
    const labels = uniqueOptionLabels([
      { id: 1, text: `${LONG} (1)` },
      { id: 2, text: `${LONG} (2)` },
    ]);
    expect(labels.get(1)).not.toBe(labels.get(2));
    expect(labels.get(1)!.endsWith("(1)")).toBe(true);
  });

  it("gives identical names their numbers", () => {
    const labels = uniqueOptionLabels([
      { id: 4, text: "Pickup staff" },
      { id: 5, text: "Pickup staff" },
    ]);
    expect([labels.get(4), labels.get(5)]).toEqual(["Pickup staff #4", "Pickup staff #5"]);
  });
});
