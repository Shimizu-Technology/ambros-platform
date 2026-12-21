// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetTurnstileScript, loadTurnstileScript, type TurnstileApi } from "./turnstile";

const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[src*="turnstile"]');

afterEach(() => {
  forgetTurnstileScript();
  scripts().forEach((s) => s.remove());
  delete window.turnstile;
});

const api: TurnstileApi = { render: vi.fn(() => "w1") };

describe("loading the Turnstile script again after it didn't load", () => {
  it("asks for it again after an error", async () => {
    const first = loadTurnstileScript();
    const failed = scripts()[0]!;
    failed.dispatchEvent(new Event("error"));
    expect(await first).toBeNull();

    const second = loadTurnstileScript();
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]).not.toBe(failed);
    window.turnstile = api;
    scripts()[0]!.dispatchEvent(new Event("load"));
    expect(await second).toBe(api);
  });

  it("asks for it again when the first request hangs", async () => {
    void loadTurnstileScript();
    const hung = scripts()[0]!;
    forgetTurnstileScript();
    const second = loadTurnstileScript();
    expect(scripts()[0]).not.toBe(hung);
    // The old request ending late doesn't end the new one.
    hung.dispatchEvent(new Event("error"));
    expect(loadTurnstileScript()).toBe(second);
  });

  it("a new request differs only by Cloudflare's own onload setting", () => {
    void loadTurnstileScript();
    const first = scripts()[0]!.src;
    forgetTurnstileScript();
    void loadTurnstileScript();
    const again = new URL(scripts()[0]!.src);
    // The same address would join the request that hung (Chromium) instead of making a new one.
    expect(again.href).not.toBe(first);
    expect(again.origin + again.pathname).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
    );
    expect([...again.searchParams.keys()]).toEqual(["render", "onload"]);
    expect(again.searchParams.get("render")).toBe("explicit");
    const named = again.searchParams.get("onload")!;
    expect(typeof (window as unknown as Record<string, unknown>)[named]).toBe("function");
  });

  it("keeps a script that did load", () => {
    void loadTurnstileScript();
    window.turnstile = api;
    forgetTurnstileScript();
    expect(scripts()).toHaveLength(1);
  });

  it("leaves no onload function behind on window", async () => {
    const callbacks = window as unknown as Record<string, unknown>;
    const onloadOf = () => new URL(scripts()[0]!.src).searchParams.get("onload");
    void loadTurnstileScript();
    scripts()[0]!.dispatchEvent(new Event("error"));

    // A failed request's function is never called, so it goes when the request fails.
    const failing = loadTurnstileScript();
    const failed = onloadOf()!;
    expect(typeof callbacks[failed]).toBe("function");
    scripts()[0]!.dispatchEvent(new Event("error"));
    await failing;
    expect(failed in callbacks).toBe(false);

    // A loaded one goes once api.js calls it, whenever that is.
    const loading = loadTurnstileScript();
    const loaded = onloadOf()!;
    window.turnstile = api;
    scripts()[0]!.dispatchEvent(new Event("load"));
    expect(await loading).toBe(api);
    (callbacks[loaded] as () => void)();
    expect(loaded in callbacks).toBe(false);
  });
});
