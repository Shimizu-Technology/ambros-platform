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

  it("keeps a script that did load", () => {
    void loadTurnstileScript();
    window.turnstile = api;
    forgetTurnstileScript();
    expect(scripts()).toHaveLength(1);
  });
});
