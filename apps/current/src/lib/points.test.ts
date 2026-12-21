import { expect, it } from "vitest";
import { formatPoints } from "./points";

it("groups large point balances and keeps small balances unchanged", () => {
  expect(formatPoints(0)).toBe("0");
  expect(formatPoints(999)).toBe("999");
  expect(formatPoints(1_000)).toBe("1,000");
  expect(formatPoints(1_234_567)).toBe("1,234,567");
});
