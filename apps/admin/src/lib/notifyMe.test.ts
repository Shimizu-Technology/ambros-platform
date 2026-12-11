import { describe, expect, it } from "vitest";
import { notifyMeWords } from "./notifyMe";

describe("notifyMeWords", () => {
  it("says nothing when nobody asked", () => {
    expect(notifyMeWords(undefined, "promotion")).toBeNull();
    expect(notifyMeWords({ waiting: 0, told: 0, emailed: 0 }, "item")).toBeNull();
  });

  it("says what people are waiting for, then the running total told and emailed", () => {
    expect(notifyMeWords({ waiting: 1, told: 0, emailed: 0 }, "promotion")).toBe(
      "1 person asked to be told when it starts",
    );
    expect(notifyMeWords({ waiting: 0, told: 1, emailed: 0 }, "item")).toBe("Told 1 person so far");
    expect(notifyMeWords({ waiting: 2, told: 1200, emailed: 3 }, "item")).toBe(
      "2 people asked to be told when it's back in stock · Told 1,200 people so far (3 also by email)",
    );
  });
});
