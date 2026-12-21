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
    `${host}/?qr=${code}#extra`,
  ])("ignores other shapes: %s", (href) => {
    expect(legacyScan(new URL(href))).toBeNull();
    expect(acceptScannedValue(href)).toBeNull();
  });

  it.each(["short", code + "0", code.slice(0, -1) + "!", code + "&qr=" + code, code + "&other=1"])(
    "scrubs but never submits %s",
    (query) => {
      const url = new URL(`${host}/?qr=${query}`);
      const history = { replaceState: vi.fn() };
      expect(legacyPayload(captureScanCodeFromUrl(url, history)!)).toBe("");
      expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
      expect(acceptScannedValue(url.href)).toBeNull();
    },
  );

  it("offers migration help only for the expected refusal", () => {
    expect(claimResultFromResponse(404, { code: "legacy_unavailable" })).toEqual({
      ok: false,
      reason: "legacy_unavailable",
    });
    expect(claimResultFromResponse(404, {})).toEqual({ ok: false, reason: "not_found" });
  });
});
