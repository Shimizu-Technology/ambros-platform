import { describe, expect, it } from "vitest";
import { containsRawHtml } from "./rawHtml";
import cases from "./raw-html-cases.json";

// The same JSON runs through the API's rule in api/spec/models/rich_text_fields_spec.rb, so the
// two languages can't drift apart.
describe("containsRawHtml (shared cases with the API)", () => {
  it.each(cases.rejected)("refuses %j", (value) => {
    expect(containsRawHtml(value)).toBe(true);
  });

  it.each(cases.accepted)("accepts %j", (value) => {
    expect(containsRawHtml(value)).toBe(false);
  });

  it("stays fast on long runs of unclosed tags", () => {
    for (const value of [
      "<a ".repeat(10_000),
      `${"<a ".repeat(10_000)}>`,
      `>${"<a ".repeat(10_000)}`,
      `${"<a".repeat(10_000)}>`,
      `${"< a ".repeat(10_000)}>`,
    ]) {
      const started = performance.now();
      containsRawHtml(value);
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});
