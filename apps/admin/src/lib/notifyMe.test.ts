import { describe, expect, it } from "vitest";
import { notifyMeWords } from "./notifyMe";

describe("notifyMeWords", () => {
  it("says nothing when nobody asked", () => {
    expect(notifyMeWords(undefined)).toBeNull();
    expect(notifyMeWords({ waiting: 0, told: 0, emailed: 0 })).toBeNull();
  });

  it("counts who's waiting, then who was told and emailed", () => {
    expect(notifyMeWords({ waiting: 1, told: 0, emailed: 0 })).toBe("1 person waiting to be told");
    expect(notifyMeWords({ waiting: 0, told: 1, emailed: 0 })).toBe("Told 1 person");
    expect(notifyMeWords({ waiting: 2, told: 1200, emailed: 3 })).toBe(
      "2 people waiting to be told · Told 1,200 people (3 by email)",
    );
  });
});
