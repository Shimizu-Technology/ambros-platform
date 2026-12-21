import { afterEach, describe, expect, it, vi } from "vitest";
import { getPlatformMode } from "./siteSettings";

// Vitest assigns vite.config.ts's `define` values to globalThis, so the build constant can be
// stubbed here the way a production build bakes it in.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getPlatformMode (one source of truth)", () => {
  it("follows the build's resolved mode over a leftover VITE_PLATFORM_MODE=preview", () => {
    vi.stubGlobal("__PLATFORM_MODE__", "production");
    vi.stubEnv("VITE_PLATFORM_MODE", "preview");
    expect(getPlatformMode()).toBe("production");
  });

  it("reads a preview build as preview", () => {
    vi.stubGlobal("__PLATFORM_MODE__", " Preview ");
    expect(getPlatformMode()).toBe("preview");
  });

  it("falls back to VITE_PLATFORM_MODE, then preview, outside a build", () => {
    vi.stubGlobal("__PLATFORM_MODE__", undefined);
    vi.stubEnv("VITE_PLATFORM_MODE", "production");
    expect(getPlatformMode()).toBe("production");
    vi.stubEnv("VITE_PLATFORM_MODE", "");
    expect(getPlatformMode()).toBe("preview");
  });
});
