import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import {
  AGE_GATE_STYLES,
  AMBROS_AGE_GATE_CONFIG,
  CURRENT_AGE_GATE_CONFIG,
  REMEMBER_ME_MAX_AGE_SECONDS,
  evaluateDob,
  getBodyInlineScript,
  getHeadInlineScript,
  renderAgeGateMarkup,
  type AgeGateConfig,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

interface FixedDate {
  year: number;
  month: number;
  day: number;
}

interface InlineHarness {
  dom: JSDOM;
  cookieWrites: string[];
  submit: (month: string, day: string, year: string, rememberMe?: boolean) => void;
}

function createInlineHarness(options: {
  config?: AgeGateConfig;
  today?: FixedDate;
  initialCookie?: string;
}): InlineHarness {
  const config = options.config ?? CURRENT_AGE_GATE_CONFIG;
  const today = options.today ?? { year: 2026, month: 12, day: 8 };
  const cookieWrites: string[] = [];

  const headScript = getHeadInlineScript({
    cookieName: config.cookieName,
    copyVersion: config.copyVersion,
    appRootId: config.appRootId,
  });
  const bodyScript = getBodyInlineScript(config);
  const markup = renderAgeGateMarkup(config);

  // Mirror Vite production build layout where <script type="module"> is hoisted into <head>
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${config.brandName}</title>
    <script type="module" crossorigin src="/assets/index-fake.js"></script>
    <style data-age-gate>${AGE_GATE_STYLES}</style>
    <script>${headScript}</script>
  </head>
  <body>
    ${markup}
    <div id="app" inert>
      <main><h1>${config.brandName}</h1></main>
    </div>
    <script>${bodyScript}</script>
  </body>
</html>`;

  const dom = new JSDOM(html, {
    url: "https://current.shimizu-technology.com/",
    runScripts: "dangerously",
    beforeParse(win) {
      if (options.initialCookie) {
        win.document.cookie = options.initialCookie;
      }

      // Intercept document.cookie writes to assert exact attributes (Max-Age, SameSite, Secure, no Domain)
      const docProto = win.Document.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(docProto, "cookie");
      if (descriptor?.get && descriptor.set) {
        Object.defineProperty(win.document, "cookie", {
          configurable: true,
          get() {
            return descriptor.get!.call(this);
          },
          set(val: string) {
            cookieWrites.push(val);
            descriptor.set!.call(this, val);
          },
        });
      }

      // Deterministic Date mock inside the jsdom realm so inline script `new Date()` uses `today`
      const RealDate = win.Date;
      const fixedTimestamp = new RealDate(
        today.year,
        today.month - 1,
        today.day,
        12,
        0,
        0,
      ).getTime();

      class MockDate extends RealDate {
        constructor(...args: [value?: string | number | Date]) {
          if (args.length === 0) {
            super(fixedTimestamp);
          } else {
            super(args[0]!);
          }
        }

        static override now(): number {
          return fixedTimestamp;
        }
      }

      win.Date = MockDate as unknown as typeof win.Date;

      win.matchMedia = vi.fn().mockImplementation((query: string) => ({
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

  const submit = (month: string, day: string, year: string, rememberMe = false) => {
    const { document, window } = dom.window;
    const m = document.getElementById("ag-month") as HTMLInputElement;
    const d = document.getElementById("ag-day") as HTMLInputElement;
    const y = document.getElementById("ag-year") as HTMLInputElement;
    const rm = document.getElementById("ag-remember") as HTMLInputElement;
    const form = document.getElementById("ag-form") as HTMLFormElement;

    m.value = month;
    d.value = day;
    y.value = year;
    rm.checked = rememberMe;
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  };

  return { dom, cookieWrites, submit };
}

describe("Inline body bootstrap script — full Test #5 boundary matrix & parity (S2)", () => {
  const guamToday: FixedDate = { year: 2026, month: 12, day: 8 };

  it("focuses Month input on cold load (N2), sets aria-live polite/atomic without role=alert (N1), and uses accurate Ambros /brands label (N4)", () => {
    const cold = createInlineHarness({ config: AMBROS_AGE_GATE_CONFIG, today: guamToday });
    const { document } = cold.dom.window;

    expect(document.getElementById("age-gate")?.dataset.agAttached).toBe("true");
    expect(document.activeElement?.id).toBe("ag-month");

    const errorEl = document.getElementById("ag-error");
    expect(errorEl?.getAttribute("role")).toBeNull();
    expect(errorEl?.getAttribute("aria-live")).toBe("polite");
    expect(errorEl?.getAttribute("aria-atomic")).toBe("true");

    const brandsLink = document.querySelector('.ag-lockout-links a[href="/brands"]');
    expect(brandsLink?.textContent).toBe("Ambros Brand Directory");
    cold.dom.window.close();

    // Returning verified visitor does NOT focus #ag-month
    const returningOk = createInlineHarness({
      config: CURRENT_AGE_GATE_CONFIG,
      today: guamToday,
      initialCookie: "cg_age=v1.ok; Path=/",
    });
    expect(returningOk.dom.window.document.documentElement.dataset.age).toBe("ok");
    expect(returningOk.dom.window.document.activeElement?.id).not.toBe("ag-month");
    returningOk.dom.window.close();
  });

  it("passes when DOB is exactly today minus 21 years (100% parity with evaluateDob)", () => {
    expect(evaluateDob("12", "08", "2005", { now: guamToday })).toEqual({
      kind: "eligible",
      minAge: 21,
    });

    const { dom, cookieWrites, submit } = createInlineHarness({ today: guamToday });
    submit("12", "08", "2005", false);

    const { document } = dom.window;
    expect(document.documentElement.dataset.age).toBe("ok");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(false);
    expect(cookieWrites).toHaveLength(1);
    expect(cookieWrites[0]).toBe("cg_age=v1.ok; Path=/; SameSite=Lax; Secure");
    expect(cookieWrites[0]).not.toMatch(/Max-Age=/i);
    expect(cookieWrites[0]).not.toMatch(/Domain=/i);
    dom.window.close();
  });

  it("locks out when DOB is today minus 21 years plus 1 day (100% parity with evaluateDob)", () => {
    expect(evaluateDob("12", "09", "2005", { now: guamToday })).toEqual({
      kind: "underage",
      minAge: 21,
    });

    const { dom, cookieWrites, submit } = createInlineHarness({ today: guamToday });
    submit("12", "09", "2005", true);

    const { document } = dom.window;
    expect(document.documentElement.dataset.age).toBe("restricted");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(true);
    expect(cookieWrites).toHaveLength(1);
    expect(cookieWrites[0]).toBe("cg_age=v1.restricted; Path=/; SameSite=Lax; Secure");
    expect(cookieWrites[0]).not.toMatch(/Max-Age=/i);
    expect(cookieWrites[0]).not.toMatch(/Domain=/i);
    expect(cookieWrites[0]).not.toContain("2005");
    dom.window.close();
  });

  it("handles Feb 29 leap-day birth date in non-leap year: Feb 28 fails, Mar 1 passes", () => {
    const feb28: FixedDate = { year: 2025, month: 2, day: 28 };
    const mar1: FixedDate = { year: 2025, month: 3, day: 1 };

    expect(evaluateDob("02", "29", "2004", { now: feb28 })).toEqual({
      kind: "underage",
      minAge: 21,
    });
    expect(evaluateDob("02", "29", "2004", { now: mar1 })).toEqual({
      kind: "eligible",
      minAge: 21,
    });

    const onFeb28 = createInlineHarness({ today: feb28 });
    onFeb28.submit("02", "29", "2004");
    expect(onFeb28.dom.window.document.documentElement.dataset.age).toBe("restricted");
    expect(onFeb28.dom.window.document.getElementById("app")?.hasAttribute("inert")).toBe(true);
    onFeb28.dom.window.close();

    const onMar1 = createInlineHarness({ today: mar1 });
    onMar1.submit("02", "29", "2004");
    expect(onMar1.dom.window.document.documentElement.dataset.age).toBe("ok");
    expect(onMar1.dom.window.document.getElementById("app")?.hasAttribute("inert")).toBe(false);
    onMar1.dom.window.close();
  });

  it("shows validation error WITHOUT lockout for invalid dates, future dates, 2-digit years, and years < 1900", () => {
    const invalidCases: Array<[string, string, string]> = [
      ["02", "30", "1995"],
      ["04", "31", "1995"],
      ["02", "29", "2001"],
      ["02", "29", "1900"],
      ["12", "09", "2026"], // future date relative to 2026-12-08
      ["05", "15", "95"], // 2-digit year
      ["05", "15", "1899"], // year < 1900
      ["", "", ""], // empty
      ["13", "10", "1990"], // invalid month
      ["05", "32", "1990"], // invalid day
    ];

    for (const [mm, dd, yyyy] of invalidCases) {
      const expected = evaluateDob(mm, dd, yyyy, { now: guamToday });
      expect(expected.kind).toBe("invalid");

      const { dom, cookieWrites, submit } = createInlineHarness({ today: guamToday });
      submit(mm, dd, yyyy);

      const { document } = dom.window;
      expect(document.documentElement.dataset.age).toBeUndefined();
      expect(cookieWrites).toHaveLength(0);
      expect(document.getElementById("app")?.hasAttribute("inert")).toBe(true);

      const errorText = document.getElementById("ag-error")?.textContent ?? "";
      expect(errorText.length).toBeGreaterThan(0);
      if (expected.kind === "invalid") {
        expect(errorText).toBe(expected.message);
      }
      expect(document.getElementById("ag-month")?.getAttribute("aria-invalid")).toBe("true");
      dom.window.close();
    }
  });

  it("sets Max-Age=2592000 when Remember Me is checked vs session-only by default", () => {
    const withRemember = createInlineHarness({ today: guamToday });
    withRemember.submit("01", "15", "1980", true);
    expect(withRemember.cookieWrites).toEqual([
      `cg_age=v1.ok; Path=/; SameSite=Lax; Max-Age=${REMEMBER_ME_MAX_AGE_SECONDS}; Secure`,
    ]);
    withRemember.dom.window.close();

    const sessionOnly = createInlineHarness({ today: guamToday });
    sessionOnly.submit("01", "15", "1980", false);
    expect(sessionOnly.cookieWrites).toEqual(["cg_age=v1.ok; Path=/; SameSite=Lax; Secure"]);
    sessionOnly.dom.window.close();
  });

  it("handles paste splitting, auto-advance, and backspace-to-previous without auto-submitting", () => {
    const { dom, cookieWrites } = createInlineHarness({ today: guamToday });
    const { document, window } = dom.window;

    const month = document.getElementById("ag-month") as HTMLInputElement;
    const day = document.getElementById("ag-day") as HTMLInputElement;
    const year = document.getElementById("ag-year") as HTMLInputElement;

    // Auto-advance month -> day -> year without auto-submit
    month.value = "07";
    month.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(document.activeElement).toBe(day);

    day.value = "04";
    day.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(document.activeElement).toBe(year);

    year.value = "1990";
    year.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(document.documentElement.dataset.age).toBeUndefined();
    expect(cookieWrites).toHaveLength(0);

    // Backspace on empty year -> day -> month
    year.value = "";
    year.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    expect(document.activeElement).toBe(day);

    day.value = "";
    day.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    expect(document.activeElement).toBe(month);

    // Paste delimited and 8-digit formats
    for (const [pasted, expected] of [
      ["01/15/1995", ["01", "15", "1995"]],
      ["1-5-1995", ["01", "05", "1995"]],
      ["01151995", ["01", "15", "1995"]],
    ] as const) {
      const pasteEvent = new window.Event("paste", { bubbles: true, cancelable: true }) as Event & {
        clipboardData: { getData: (type: string) => string };
      };
      pasteEvent.clipboardData = { getData: () => pasted };
      month.dispatchEvent(pasteEvent);

      expect([month.value, day.value, year.value]).toEqual(expected);
      expect(document.activeElement).toBe(year);
      expect(document.documentElement.dataset.age).toBeUndefined();
    }

    dom.window.close();
  });

  it("S1: when apps/current/dist/index.html is built, loads actual built HTML in jsdom with zero React bundle and passes submit", () => {
    const builtHtmlPath = path.join(repoRoot, "apps/current/dist/index.html");
    if (!fs.existsSync(builtHtmlPath)) {
      return;
    }

    const builtHtml = fs.readFileSync(builtHtmlPath, "utf8");
    const dom = new JSDOM(builtHtml, {
      url: "https://current.shimizu-technology.com/",
      runScripts: "dangerously",
      beforeParse(win) {
        win.matchMedia = vi.fn().mockImplementation((query: string) => ({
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

    const { document, window } = dom.window;
    expect(document.getElementById("age-gate")?.dataset.agAttached).toBe("true");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(true);
    expect(document.activeElement?.id).toBe("ag-month");

    (document.getElementById("ag-month") as HTMLInputElement).value = "01";
    (document.getElementById("ag-day") as HTMLInputElement).value = "15";
    (document.getElementById("ag-year") as HTMLInputElement).value = "1980";
    document
      .getElementById("ag-form")!
      .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));

    expect(document.cookie).toContain("cg_age=v1.ok");
    expect(document.documentElement.dataset.age).toBe("ok");
    expect(document.getElementById("app")?.hasAttribute("inert")).toBe(false);
    dom.window.close();
  });
});
