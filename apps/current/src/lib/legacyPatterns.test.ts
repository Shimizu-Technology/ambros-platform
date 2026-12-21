import { describe, expect, it } from "vitest";
import { compileLegacyPattern } from "./legacyPatterns";

const origin = "https://rewards.example.invalid";
const shape = { origins: [origin], path: "/c/:code", code: "TEST-[A-Z0-9]{6}" };

describe("compileLegacyPattern", () => {
  it("requires a static segment before the code", () => {
    expect(() => compileLegacyPattern({ ...shape, path: "/:code" })).toThrow(/landing path/);
    expect(compileLegacyPattern(shape).path).toBe("/c/:code");
  });

  it("allows a root query with multiple exact HTTPS origins", () => {
    const origins = [origin, "https://preview.example.invalid:8443"];
    expect(compileLegacyPattern({ ...shape, origins, path: "/", query: "qr" }).origins).toEqual(
      origins,
    );
  });

  it.each([
    { origins: [] },
    { origins: [origin, "http://rewards.example.invalid"] },
    { origins: [origin + "/"] },
    { origins: [origin + "/c"] },
    { origins: [origin + "?qr=abc"] },
    { origins: ["invalid"] },
  ])("rejects invalid origins $origins", ({ origins }) => {
    expect(() => compileLegacyPattern({ ...shape, origins })).toThrow(/origin/);
  });

  it("rejects a single string in place of the origin list", () => {
    // @ts-expect-error Simulate malformed JSON at build time.
    expect(() => compileLegacyPattern({ ...shape, origins: origin })).toThrow(/origin/);
  });
});
