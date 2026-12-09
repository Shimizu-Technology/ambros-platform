import { describe, expect, it } from "vitest";
import {
  claimResultFromResponse,
  createFixtureScanClient,
  demoClaimCode,
  isClaimCodeShaped,
  normalizeClaimCode,
  TYPED_CODE_MAX_LENGTH,
} from "./claims";

// A synthetic 28-character Crockford base32 code, typed the way the card prints it.
const PRINTED = "7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A";

describe("claim codes (PR #54 contract)", () => {
  it("accepts the 28-character printed code with hyphens, spaces or line breaks", () => {
    expect(PRINTED.length).toBe(34);
    expect(TYPED_CODE_MAX_LENGTH).toBeGreaterThanOrEqual(34);
    expect(normalizeClaimCode(PRINTED)).toHaveLength(28);
    expect(isClaimCodeShaped(PRINTED)).toBe(true);
    expect(isClaimCodeShaped(PRINTED.toLowerCase().replace(/-/g, " "))).toBe(true);
    expect(isClaimCodeShaped(PRINTED.replace(/-/g, "\n"))).toBe(true);
  });

  it("accepts the 9-character demo code and refuses other lengths", () => {
    expect(isClaimCodeShaped(demoClaimCode())).toBe(true);
    expect(isClaimCodeShaped("ABC-123")).toBe(false);
    expect(isClaimCodeShaped("")).toBe(false);
  });
});

describe("claimResultFromResponse", () => {
  it("maps 200 claimed and 200 replayed", () => {
    expect(
      claimResultFromResponse(200, {
        status: "claimed",
        replayed: false,
        points_earned: 25,
        balance: 125,
      }),
    ).toEqual({ ok: true, points: 25, balance: 125, replayed: false });
    expect(
      claimResultFromResponse(200, { replayed: true, points_earned: 25, balance: 125 }),
    ).toMatchObject({ ok: true, replayed: true });
  });

  it.each([
    [401, "signed_out"],
    [404, "not_found"],
    [409, "claimed_by_other"],
    [410, "expired"],
    [429, "rate_limited"],
    [500, "network"],
    [503, "network"],
  ])("maps %i to %s", (status, reason) => {
    expect(claimResultFromResponse(status, { error: "x" })).toEqual({ ok: false, reason });
  });
});

describe("fixture scan client", () => {
  it("earns 10 once per code, replays the same code, and refuses a malformed one", async () => {
    const client = createFixtureScanClient();
    expect(await client.claim(PRINTED)).toEqual({
      ok: true,
      points: 10,
      balance: null,
      replayed: false,
    });
    expect(await client.claim(PRINTED.replace(/-/g, ""))).toMatchObject({
      ok: true,
      replayed: true,
      points: 0,
    });
    expect(await client.claim("nope")).toEqual({ ok: false, reason: "format" });
  });
});
