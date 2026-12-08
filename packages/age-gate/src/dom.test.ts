import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import axe from "axe-core";
import {
  AGE_GATE_STYLES,
  AMBROS_AGE_GATE_CONFIG,
  CURRENT_AGE_GATE_CONFIG,
  attachAgeGate,
  getBodyInlineScript,
  getHeadInlineScript,
  onAgeGatePassed,
  renderAgeGateMarkup,
} from "./index.js";

function buildPrerenderedDom(
  config = CURRENT_AGE_GATE_CONFIG,
  cookieHeader = "",
  runScripts = false,
): JSDOM {
  const headScript = getHeadInlineScript({
    cookieName: config.cookieName,
    copyVersion: config.copyVersion,
    appRootId: config.appRootId,
  });
  const bodyScript = getBodyInlineScript(config);
  const markup = renderAgeGateMarkup(config);

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${config.brandName}</title>
    <style>${AGE_GATE_STYLES}</style>
    ${runScripts ? `<script>${headScript}</script>` : ""}
  </head>
  <body>
    ${markup}
    <div id="app" inert>
      <main>
        <h1>${config.brandName}</h1>
        <p>Underlying page content preserved for indexing.</p>
      </main>
    </div>
    ${runScripts ? `<script>${bodyScript}</script>` : ""}
  </body>
</html>`;

  const dom = new JSDOM(html, {
    url: "https://current.shimizu-technology.com/events",
    runScripts: runScripts ? "dangerously" : undefined,
    beforeParse(window) {
      if (cookieHeader) {
        window.document.cookie = cookieHeader;
      }
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("reduce"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    },
  });

  return dom;
}

describe("Prerendered overlay, pre-hydration submit, UX & accessibility (Tests #1-#4, #6, #7, #11)", () => {
  it("Test #1 & #4: JS-disabled prerendered HTML shows opaque #age-gate with data-nosnippet and inert #app", () => {
    const dom = buildPrerenderedDom(CURRENT_AGE_GATE_CONFIG, "", false);
    const { document } = dom.window;

    const firstBodyEl = document.body.firstElementChild;
    expect(firstBodyEl?.id).toBe("age-gate");
    expect(firstBodyEl?.getAttribute("role")).toBe("dialog");
    expect(firstBodyEl?.getAttribute("aria-modal")).toBe("true");
    expect(firstBodyEl?.getAttribute("aria-labelledby")).toBe("ag-title");
    expect(firstBodyEl?.hasAttribute("data-nosnippet")).toBe(true);

    const app = document.getElementById("app");
    expect(app?.hasAttribute("inert")).toBe(true);
    expect(app?.querySelector("h1")?.textContent).toBe("Current GUAM");

    // Plain-text Terms & Privacy accessible from Current Guam lockout panel (Phase Design Note #15)
    const lockoutLinks = Array.from(document.querySelectorAll(".ag-lockout-links a")).map((a) =>
      a.getAttribute("href"),
    );
    expect(lockoutLinks).toContain("https://www.responsibility.org/");
    expect(lockoutLinks).toContain("/terms");
    expect(lockoutLinks).toContain("/privacy");
  });

  it("Test #3: Returning verified visitor sets data-age=ok synchronously before paint and removes inert", () => {
    const dom = buildPrerenderedDom(CURRENT_AGE_GATE_CONFIG, "cg_age=v1.ok; Path=/", true);
    const { document } = dom.window;

    expect(document.documentElement.dataset.age).toBe("ok");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(false);
  });

  it("Test #6: Returning restricted visitor renders lockout state on first paint", () => {
    const dom = buildPrerenderedDom(CURRENT_AGE_GATE_CONFIG, "cg_age=v1.restricted; Path=/", true);
    const { document } = dom.window;

    expect(document.documentElement.dataset.age).toBe("restricted");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(true);
  });

  it("Test #2 & #11: Pre-hydration inline script passes valid 21+ DOB with zero URL/DOB leakage and gates analytics", () => {
    const dom = buildPrerenderedDom(CURRENT_AGE_GATE_CONFIG, "", true);
    const { document, window } = dom.window;

    const analyticsSpy = vi.fn();
    onAgeGatePassed(analyticsSpy, {
      cookieName: CURRENT_AGE_GATE_CONFIG.cookieName,
      copyVersion: CURRENT_AGE_GATE_CONFIG.copyVersion,
      doc: document,
      win: window as unknown as Window,
    });

    // Zero analytics before pass
    expect(analyticsSpy).not.toHaveBeenCalled();

    const month = document.getElementById("ag-month") as HTMLInputElement;
    const day = document.getElementById("ag-day") as HTMLInputElement;
    const year = document.getElementById("ag-year") as HTMLInputElement;
    const form = document.getElementById("ag-form") as HTMLFormElement;

    month.value = "05";
    day.value = "14";
    year.value = "1990";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));

    expect(document.documentElement.dataset.age).toBe("ok");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(false);
    expect(window.location.search).toBe("");
    expect(window.location.href).not.toContain("1990");
    expect(document.cookie).toContain("cg_age=v1.ok");
    expect(document.cookie).not.toContain("1990");
    expect(month.value).toBe("");
    expect(day.value).toBe("");
    expect(year.value).toBe("");
    expect(analyticsSpy).toHaveBeenCalledTimes(1);
  });

  it("Test #6 & #11: Under-21 submission locks out without firing analytics or storing DOB", () => {
    const dom = buildPrerenderedDom(AMBROS_AGE_GATE_CONFIG, "", false);
    const { document, window } = dom.window;

    const controller = attachAgeGate(AMBROS_AGE_GATE_CONFIG, {
      doc: document,
      win: window as unknown as Window,
      now: () => ({ year: 2026, month: 12, day: 8 }),
    });

    const analyticsSpy = vi.fn();
    onAgeGatePassed(analyticsSpy, {
      cookieName: AMBROS_AGE_GATE_CONFIG.cookieName,
      copyVersion: AMBROS_AGE_GATE_CONFIG.copyVersion,
      doc: document,
      win: window as unknown as Window,
    });

    const month = document.getElementById("ag-month") as HTMLInputElement;
    const day = document.getElementById("ag-day") as HTMLInputElement;
    const year = document.getElementById("ag-year") as HTMLInputElement;
    const form = document.getElementById("ag-form") as HTMLFormElement;

    month.value = "12";
    day.value = "09";
    year.value = "2005";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));

    expect(controller.getState()).toBe("restricted");
    expect(document.documentElement.dataset.age).toBe("restricted");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(true);
    expect(document.cookie).toContain("ambros_age=v1.restricted");
    expect(document.cookie).not.toContain("2005");
    expect(analyticsSpy).not.toHaveBeenCalled();

    // Ambros lockout panel links to open corporate routes
    const hrefs = Array.from(document.querySelectorAll(".ag-lockout-links a")).map((a) =>
      a.getAttribute("href"),
    );
    expect(hrefs).toContain("/");
    expect(hrefs).toContain("/careers");
    expect(hrefs).toContain("/brands");

    controller.destroy();
  });

  it("Test #7: Segmented inputs UX (no name, no bday autocomplete, paste, backspace, never auto-submit, >=16px, axe 0 violations)", async () => {
    const dom = buildPrerenderedDom(CURRENT_AGE_GATE_CONFIG, "", false);
    const { document, window } = dom.window;

    const controller = attachAgeGate(CURRENT_AGE_GATE_CONFIG, {
      doc: document,
      win: window as unknown as Window,
      now: () => ({ year: 2026, month: 12, day: 8 }),
    });

    const month = document.getElementById("ag-month") as HTMLInputElement;
    const day = document.getElementById("ag-day") as HTMLInputElement;
    const year = document.getElementById("ag-year") as HTMLInputElement;

    for (const input of [month, day, year]) {
      expect(input.type).toBe("text");
      expect(input.getAttribute("inputmode")).toBe("numeric");
      expect(input.getAttribute("pattern")).toBe("[0-9]*");
      expect(input.getAttribute("autocomplete")).toBe("off");
      expect(input.hasAttribute("name")).toBe(false);
    }

    // CSS font-size >= 16px to prevent iOS Safari focus zoom
    expect(AGE_GATE_STYLES).toContain("font-size:16px");

    // Auto-advance month -> day -> year, NEVER auto-submitting on 4th year digit
    month.focus();
    month.value = "07";
    month.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(document.activeElement).toBe(day);

    day.value = "04";
    day.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(document.activeElement).toBe(year);

    year.value = "1990";
    year.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(document.documentElement.dataset.age).toBeUndefined();

    // Backspace on empty year moves focus back to day
    year.value = "";
    year.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    expect(document.activeElement).toBe(day);

    // Smart paste splits 01/15/1995 across all three fields without auto-submitting
    const pasteEvent = new window.Event("paste", { bubbles: true, cancelable: true }) as Event & {
      clipboardData: { getData: (type: string) => string };
    };
    pasteEvent.clipboardData = { getData: () => "01/15/1995" };
    month.dispatchEvent(pasteEvent);

    expect(month.value).toBe("01");
    expect(day.value).toBe("15");
    expect(year.value).toBe("1995");
    expect(document.documentElement.dataset.age).toBeUndefined();

    // Axe accessibility audit: 0 serious or critical violations
    const axeResults = await axe.run(document.getElementById("age-gate")!, {
      rules: {
        // JSDOM does not compute layout/color-contrast accurately; verified in styles.css
        "color-contrast": { enabled: false },
      },
    });
    const seriousOrCritical = axeResults.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    );
    expect(seriousOrCritical).toEqual([]);

    controller.destroy();
  });
});
