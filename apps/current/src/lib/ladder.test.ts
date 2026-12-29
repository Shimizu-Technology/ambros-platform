import { describe, expect, it } from "vitest";
import { buildDemoFixtures, DEMO_MEMBER_POINTS } from "../data/fixtures";
import { guamTime } from "./time";
import { crossedRung, goalCopy, ladderRungs, nextRung, packsTo, progressTo } from "./ladder";

const { catalog } = buildDemoFixtures(guamTime(2026, 12, 9, 12));
const DROP_LEAD = "fokai-umbrella";

describe("the points ladder", () => {
  it("is 20 / 40 / 80 / 100 (the drop umbrella) / 120 / 160 while the drop is on", () => {
    expect(ladderRungs(catalog, DROP_LEAD).map((i) => i.points)).toEqual([
      20, 40, 80, 100, 120, 160,
    ]);
  });

  it("drops the umbrella rung once the drop is over", () => {
    expect(ladderRungs(catalog, null).map((i) => i.points)).toEqual([20, 40, 80, 120, 160]);
  });

  it("starts the demo member at 85 points", () => {
    expect(DEMO_MEMBER_POINTS).toBe(85);
  });
});

describe("N to next", () => {
  const rungs = ladderRungs(catalog, DROP_LEAD);

  it("85 points is 15 to the umbrella (Rewards) and 15 away from the drop (Drop tab)", () => {
    expect(goalCopy(85, rungs).say).toBe("15 to the Fōkai umbrella");
    expect(goalCopy(85, rungs, { dropLeadId: DROP_LEAD, dropVoice: true }).say).toBe(
      "15 away from the drop",
    );
  });

  it("groups the remaining points in both voices without changing the amount", () => {
    const goal = { ...rungs.find((item) => item.id === DROP_LEAD)!, points: 1_500 };
    expect(goalCopy(300, [goal])).toMatchObject({
      remaining: 1_200,
      say: "1,200 to the Fōkai umbrella",
    });
    expect(goalCopy(300, [goal], { dropLeadId: DROP_LEAD, dropVoice: true }).say).toBe(
      "1,200 away from the drop",
    );
  });

  it("never counts the raffle entry as a goal", () => {
    expect(nextRung(0, rungs)?.id).toBe("fokai-towel");
    expect(goalCopy(0, rungs).say).toBe("40 to the Fōkai towel");
  });

  it("moves past a rung once it is reached", () => {
    expect(goalCopy(100, rungs).say).toBe("20 to the holiday stein");
    expect(goalCopy(120, ladderRungs(catalog, null)).say).toBe("40 to the corduroy hat");
  });

  it("reserves coming soon for an empty catalog", () => {
    expect(goalCopy(0, [])).toEqual({ goal: null, remaining: 0, say: "Rewards coming soon" });
    expect(goalCopy(85, [], { catalogEmpty: false }).say).toBe("Top of the ladder");
  });

  it("reads top of the ladder above the last rung", () => {
    expect(goalCopy(160, rungs)).toMatchObject({ goal: null, say: "Top of the ladder" });
  });

  it("reports the rung a scan just crossed", () => {
    expect(crossedRung(95, 105, rungs)?.id).toBe(DROP_LEAD);
    expect(crossedRung(85, 95, rungs)).toBeNull();
    expect(crossedRung(70, 130, rungs)?.id).toBe("bud-stein");
  });

  it("works out progress and packs to go", () => {
    expect(progressTo(85, nextRung(85, rungs))).toBeCloseTo(0.85);
    expect(packsTo(15, 10)).toBe(2);
    expect(packsTo(10, 10)).toBe(1);
    expect(packsTo(0, 10)).toBe(0);
  });
});
