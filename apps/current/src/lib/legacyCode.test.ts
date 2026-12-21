// @vitest-environment jsdom
import patterns from "../../../../api/config/legacy_reward_patterns.json";
import { compileLegacyPattern } from "./legacyPatterns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureScanCodeFromUrl, takePendingScanCode } from "./scanCode";
import { legacyPayload, legacyScan } from "./legacyCode";
import { acceptScannedValue } from "./qrScan";
import { claimResultFromResponse } from "../data/claims";

const code = "SYN-aBc123456789";
const host = "https://rewards.example.invalid";
afterEach(() => {
  takePendingScanCode();
});

describe("legacy Rewards landings", () => {
  it.each([host, "https://current.shimizu-technology.com"])(
    "captures %s exactly once",
    (origin) => {
      const url = new URL(`${origin}/?qr=${code}`);
      const history = { replaceState: vi.fn() };
      const captured = captureScanCodeFromUrl(url, history);
      expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
      expect(legacyPayload(captured!)).toBe(code);
      expect(acceptScannedValue(url.href)).toBe(captured);
      expect(takePendingScanCode()).toBe(captured);
      expect(takePendingScanCode()).toBeNull();
    },
  );

  it.each([
    `http://rewards.example.invalid/?qr=${code}`,
    `${host}.invalid/?qr=${code}`,
    `${host}/wrong?qr=${code}`,
    `${host}/?code=${code}`,
  ])("ignores other shapes: %s", (href) => {
    expect(legacyScan(new URL(href))).toBeNull();
    expect(acceptScannedValue(href)).toBeNull();
  });

  it.each([
    "short",
    code + "#extra",
    code + "0",
    code.slice(0, -1) + "!",
    code + "&qr=" + code,
    code + "&other=1",
  ])("scrubs but never submits %s", (query) => {
    const url = new URL(`${host}/?qr=${query}`);
    const history = { replaceState: vi.fn() };
    expect(legacyPayload(captureScanCodeFromUrl(url, history)!)).toBe("");
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
    expect(acceptScannedValue(url.href)).toBeNull();
  });

  it("validates every pattern in the API config before use", () => {
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns)
      expect(compileLegacyPattern(pattern).regex).toBeInstanceOf(RegExp);
  });

  it.each([
    "(a+)+",
    "[a-z]{2}{3}",
    "(a)\\1",
    "(?=a)a",
    "(?<!b)a",
    "a".repeat(129),
    "a{129}",
    "a{99}b{99}",
  ])("rejects unsafe or oversized patterns %s", (code) =>
    expect(() => compileLegacyPattern({ ...patterns[0]!, code })).toThrow(),
  );

  it("accepts configured path segments and bare scans without changing case", () => {
    const short = "test-AbC123";
    expect(legacyPayload(acceptScannedValue(code)!)).toBe(code);
    expect(legacyPayload(acceptScannedValue(short)!)).toBe(short);
    expect(acceptScannedValue(host + "/c/" + short)).toBe(acceptScannedValue(short));
    expect(acceptScannedValue(host + "/c/" + short + "/extra")).toBeNull();
    expect(acceptScannedValue(host + "/c/" + short + "?other=1")).toBeNull();
    expect(acceptScannedValue(host + "/c/%ZZ")).toBeNull();
    expect(acceptScannedValue("https://other.example.invalid/c/" + short)).toBeNull();
  });

  it("offers migration help only for the expected refusal", () => {
    expect(claimResultFromResponse(404, { code: "legacy_unavailable" })).toEqual({
      ok: false,
      reason: "legacy_unavailable",
    });
    expect(claimResultFromResponse(404, {})).toEqual({ ok: false, reason: "not_found" });
  });
});
