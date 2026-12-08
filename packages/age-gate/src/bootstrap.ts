import {
  clearAgeGateCookie,
  readAgeGateCookie,
  refreshFromServerVerified,
  writeAgeGateCookie,
} from "./cookies.js";
import { evaluateDob, splitPastedDob, type CalendarDate } from "./dob.js";
import { renderAgeGateMarkup } from "./prerender.js";
import {
  AGE_GATE_LOCKED_EVENT,
  AGE_GATE_PASSED_EVENT,
  REMEMBER_ME_MAX_AGE_SECONDS,
  type AgeGateConfig,
  type AgeGateState,
} from "./types.js";

export interface AttachAgeGateOptions {
  doc?: Document;
  win?: Window;
  now?: () => Date | CalendarDate;
  timeZone?: string;
}

export interface AgeGateController {
  getState: () => AgeGateState;
  open: () => void;
  reset: () => void;
  syncServerVerified: (payload: { age_verified?: unknown } | null | undefined) => boolean;
  destroy: () => void;
}

function prefersReducedMotion(win?: Window): boolean {
  if (!win || typeof win.matchMedia !== "function") return true;
  return win.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function setInvalidState(inputs: HTMLInputElement[], isInvalid: boolean): void {
  for (const input of inputs) {
    if (isInvalid) {
      input.setAttribute("aria-invalid", "true");
    } else {
      input.removeAttribute("aria-invalid");
    }
  }
}

/**
 * Attaches the vanilla age-gate controller to `#age-gate`.
 * Idempotent and usable both before React hydrates and during SPA navigation.
 */
export function attachAgeGate(
  config: AgeGateConfig,
  options: AttachAgeGateOptions = {},
): AgeGateController {
  const doc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const win = options.win ?? (typeof window !== "undefined" ? window : undefined);
  const appRootId = config.appRootId ?? "app";
  const cleanups: Array<() => void> = [];

  const getAppRoot = () => doc?.getElementById(appRootId) ?? null;

  const getState = (): AgeGateState => {
    if (!doc) return "pending";
    const fromCookie = readAgeGateCookie(config.cookieName, config.copyVersion, doc);
    if (fromCookie !== "pending") return fromCookie;
    const fromDataset = doc.documentElement.dataset.age;
    if (fromDataset === "ok" || fromDataset === "restricted") return fromDataset;
    return "pending";
  };

  const applyVerified = (animateExit: boolean): void => {
    if (!doc) return;
    const gate = doc.getElementById("age-gate");
    const appRoot = getAppRoot();
    if (appRoot) appRoot.removeAttribute("inert");

    const finish = () => {
      doc.documentElement.dataset.age = "ok";
      if (gate) gate.removeAttribute("data-age-exiting");
    };

    if (animateExit && gate && !prefersReducedMotion(win)) {
      gate.setAttribute("data-age-exiting", "true");
      const timer = setTimeout(finish, 230);
      gate.addEventListener(
        "transitionend",
        () => {
          clearTimeout(timer);
          finish();
        },
        { once: true },
      );
    } else {
      finish();
    }

    if (win) {
      const EventCtor =
        (win as unknown as { CustomEvent?: typeof CustomEvent }).CustomEvent ?? CustomEvent;
      win.dispatchEvent(
        new EventCtor(AGE_GATE_PASSED_EVENT, {
          detail: { appId: config.appId, copyVersion: config.copyVersion },
        }),
      );
    }
  };

  const applyRestricted = (): void => {
    if (!doc) return;
    doc.documentElement.dataset.age = "restricted";
    const appRoot = getAppRoot();
    if (appRoot) appRoot.setAttribute("inert", "");
    const lockoutTitle = doc.getElementById("ag-lockout-title");
    if (lockoutTitle && typeof lockoutTitle.focus === "function") {
      lockoutTitle.focus();
    }
    if (win) {
      const EventCtor =
        (win as unknown as { CustomEvent?: typeof CustomEvent }).CustomEvent ?? CustomEvent;
      win.dispatchEvent(
        new EventCtor(AGE_GATE_LOCKED_EVENT, {
          detail: { appId: config.appId, copyVersion: config.copyVersion },
        }),
      );
    }
  };

  const bindDom = (): void => {
    if (!doc) return;
    const gate = doc.getElementById("age-gate");
    if (!gate || gate.dataset.agAttached === "true") return;
    gate.dataset.agAttached = "true";

    const form = gate.querySelector<HTMLFormElement>("#ag-form");
    const monthInput = gate.querySelector<HTMLInputElement>("#ag-month");
    const dayInput = gate.querySelector<HTMLInputElement>("#ag-day");
    const yearInput = gate.querySelector<HTMLInputElement>("#ag-year");
    const rememberInput = gate.querySelector<HTMLInputElement>("#ag-remember");
    const errorEl = gate.querySelector<HTMLElement>("#ag-error");

    if (!form || !monthInput || !dayInput || !yearInput) return;
    const inputs = [monthInput, dayInput, yearInput];

    const clearError = () => {
      if (errorEl) errorEl.textContent = "";
      setInvalidState(inputs, false);
    };

    const handleInput = (input: HTMLInputElement, next?: HTMLInputElement, maxLen = 2) => {
      const listener = () => {
        const digits = input.value.replace(/\D/g, "").slice(0, maxLen);
        if (input.value !== digits) {
          input.value = digits;
        }
        clearError();
        if (next && digits.length === maxLen) {
          next.focus();
        }
      };
      input.addEventListener("input", listener);
      cleanups.push(() => input.removeEventListener("input", listener));
    };

    handleInput(monthInput, dayInput, 2);
    handleInput(dayInput, yearInput, 2);
    handleInput(yearInput, undefined, 4);

    const handleBackspace = (input: HTMLInputElement, prev: HTMLInputElement) => {
      const listener = (event: KeyboardEvent) => {
        if (event.key === "Backspace" && input.value.length === 0) {
          prev.focus();
        }
      };
      input.addEventListener("keydown", listener);
      cleanups.push(() => input.removeEventListener("keydown", listener));
    };

    handleBackspace(dayInput, monthInput);
    handleBackspace(yearInput, dayInput);

    for (const input of inputs) {
      const onPaste = (event: ClipboardEvent) => {
        const text = event.clipboardData?.getData("text") ?? "";
        const parsed = splitPastedDob(text);
        if (!parsed) return;
        event.preventDefault();
        monthInput.value = parsed.month;
        dayInput.value = parsed.day;
        yearInput.value = parsed.year;
        clearError();
        yearInput.focus();
      };
      input.addEventListener("paste", onPaste);
      cleanups.push(() => input.removeEventListener("paste", onPaste));
    }

    const onSubmit = (event: Event) => {
      event.preventDefault();
      const result = evaluateDob(monthInput.value, dayInput.value, yearInput.value, {
        minAge: config.minAge,
        now: options.now ? options.now() : undefined,
        timeZone: options.timeZone,
      });

      if (result.kind === "invalid") {
        if (errorEl) errorEl.textContent = result.message;
        setInvalidState(inputs, true);
        return;
      }

      // Immediately clear DOB input values so no digits remain in the DOM
      monthInput.value = "";
      dayInput.value = "";
      yearInput.value = "";
      clearError();

      if (result.kind === "underage") {
        writeAgeGateCookie({
          cookieName: config.cookieName,
          copyVersion: config.copyVersion,
          state: "restricted",
          rememberMe: false,
          doc,
        });
        applyRestricted();
        return;
      }

      writeAgeGateCookie({
        cookieName: config.cookieName,
        copyVersion: config.copyVersion,
        state: "ok",
        rememberMe: Boolean(rememberInput?.checked),
        doc,
      });
      applyVerified(true);
    };

    form.addEventListener("submit", onSubmit, true);
    cleanups.push(() => form.removeEventListener("submit", onSubmit, true));
  };

  const reset = (): void => {
    if (!doc) return;
    clearAgeGateCookie({ cookieName: config.cookieName, doc });
    delete doc.documentElement.dataset.age;
    const appRoot = getAppRoot();
    if (appRoot) appRoot.setAttribute("inert", "");
    if (!doc.getElementById("age-gate") && doc.body) {
      doc.body.insertAdjacentHTML("afterbegin", renderAgeGateMarkup(config));
    }
    bindDom();
    const monthInput = doc.getElementById("ag-month") as HTMLInputElement | null;
    if (monthInput) monthInput.focus();
  };

  const open = (): void => {
    if (!doc) return;
    const current = getState();
    if (current === "ok") {
      applyVerified(false);
      return;
    }
    if (!doc.getElementById("age-gate") && doc.body) {
      doc.body.insertAdjacentHTML("afterbegin", renderAgeGateMarkup(config));
    }
    const appRoot = getAppRoot();
    if (appRoot) appRoot.setAttribute("inert", "");
    bindDom();
    if (current === "restricted") {
      applyRestricted();
      return;
    }
    const monthInput = doc.getElementById("ag-month") as HTMLInputElement | null;
    if (monthInput) monthInput.focus();
  };

  const syncServerVerified = (payload: { age_verified?: unknown } | null | undefined): boolean => {
    const refreshed = refreshFromServerVerified({
      cookieName: config.cookieName,
      copyVersion: config.copyVersion,
      payload,
      doc,
    });
    if (refreshed) {
      applyVerified(false);
    }
    return refreshed;
  };

  if (doc) {
    const initialState = getState();
    if (initialState === "ok") {
      applyVerified(false);
    } else if (initialState === "restricted") {
      bindDom();
      applyRestricted();
    } else {
      bindDom();
      const monthInput = doc.getElementById("ag-month") as HTMLInputElement | null;
      if (monthInput && typeof monthInput.focus === "function") {
        monthInput.focus();
      }
    }
  }

  return {
    getState,
    open,
    reset,
    syncServerVerified,
    destroy: () => {
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
      const gate = doc?.getElementById("age-gate");
      if (gate) delete gate.dataset.agAttached;
    },
  };
}

/**
 * Preview-only click delegation helper for `[data-ag-reset]`.
 * Kept as a separate export so production bundles tree-shake it completely
 * when guarded behind a compile-time preview flag.
 */
export function bindPreviewAgeGateReset(
  controller: Pick<AgeGateController, "reset">,
  doc: Document | undefined = typeof document !== "undefined" ? document : undefined,
): () => void {
  if (!doc) return () => {};
  const onDocClick = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-ag-reset]")) {
      event.preventDefault();
      controller.reset();
    }
  };
  doc.addEventListener("click", onDocClick);
  return () => doc.removeEventListener("click", onDocClick);
}

/**
 * Generates the self-contained vanilla inline `<script>` injected into prerendered gated pages
 * right after `#app` so submit works synchronously BEFORE React hydrates on slow Guam LTE.
 * Production builds (`isPreview: false`) emit zero preview-reset code.
 */
export function getBodyInlineScript(config: AgeGateConfig): string {
  const cookieName = JSON.stringify(config.cookieName);
  const okVal = JSON.stringify(`v${config.copyVersion}.ok`);
  const restrictedVal = JSON.stringify(`v${config.copyVersion}.restricted`);
  const appId = JSON.stringify(config.appId);
  const copyVersion = String(config.copyVersion);
  const minAge = String(config.minAge);
  const maxAge = String(REMEMBER_ME_MAX_AGE_SECONDS);
  const appRootId = JSON.stringify(config.appRootId ?? "app");
  const passedEvent = JSON.stringify(AGE_GATE_PASSED_EVENT);
  const lockedEvent = JSON.stringify(AGE_GATE_LOCKED_EVENT);

  const previewResetBlock = config.isPreview
    ? `d.addEventListener("click",function(e){var t=e.target&&e.target.closest&&e.target.closest("[data-ag-reset]");if(!t)return;e.preventDefault();d.cookie=${cookieName}+"=; Path=/; Max-Age=0; SameSite=Lax"+(sec?"; Secure":"");delete d.documentElement.dataset.age;if(app)app.setAttribute("inert","");if(m)m.focus()});`
    : "";

  return [
    `(function(){`,
    `var d=document,w=window,app=d.getElementById(${appRootId});`,
    `if(d.documentElement.dataset.age==="ok"&&app){app.removeAttribute("inert")}`,
    `var g=d.getElementById("age-gate");if(!g||g.dataset.agAttached==="true")return;g.dataset.agAttached="true";`,
    `var f=g.querySelector("#ag-form"),m=g.querySelector("#ag-month"),dy=g.querySelector("#ag-day"),y=g.querySelector("#ag-year"),rm=g.querySelector("#ag-remember"),er=g.querySelector("#ag-error");`,
    `if(!f||!m||!dy||!y)return;`,
    `if(!d.documentElement.dataset.age&&m.focus){m.focus()}`,
    `var sec=w.location&&w.location.protocol==="https:";`,
    `var ins=[m,dy,y];`,
    `function clr(){if(er)er.textContent="";for(var i=0;i<ins.length;i++)ins[i].removeAttribute("aria-invalid")}`,
    `function err(msg){if(er)er.textContent=msg;for(var i=0;i<ins.length;i++)ins[i].setAttribute("aria-invalid","true")}`,
    `function lp(yr){return(yr%4===0&&yr%100!==0)||yr%400===0}`,
    `function dim(yr,mo){return mo===2?(lp(yr)?29:28):(mo===4||mo===6||mo===9||mo===11?30:31)}`,
    `function bind(el,nx,mx){el.addEventListener("input",function(){var v=el.value.replace(/\\D/g,"").slice(0,mx);if(el.value!==v)el.value=v;clr();if(nx&&v.length===mx)nx.focus()})}`,
    `bind(m,dy,2);bind(dy,y,2);bind(y,null,4);`,
    `dy.addEventListener("keydown",function(e){if(e.key==="Backspace"&&!dy.value.length)m.focus()});`,
    `y.addEventListener("keydown",function(e){if(e.key==="Backspace"&&!y.value.length)dy.focus()});`,
    `function onP(e){var t=e.clipboardData&&e.clipboardData.getData("text")||"";t=t.trim();var mt=t.match(/^(\\d{1,2})[\\s\\/.-]+(\\d{1,2})[\\s\\/.-]+(\\d{4})$/);var mm,dd,yy;if(mt){mm=mt[1].length===1?"0"+mt[1]:mt[1];dd=mt[2].length===1?"0"+mt[2]:mt[2];yy=mt[3]}else{var dg=t.replace(/\\D/g,"");if(dg.length!==8)return;mm=dg.slice(0,2);dd=dg.slice(2,4);yy=dg.slice(4,8)}e.preventDefault();m.value=mm;dy.value=dd;y.value=yy;clr();y.focus()}`,
    `for(var i=0;i<ins.length;i++)ins[i].addEventListener("paste",onP);`,
    `f.addEventListener("submit",function(e){`,
    `e.preventDefault();`,
    `var ms=m.value.trim(),ds=dy.value.trim(),ys=y.value.trim();`,
    `if(!ms&&!ds&&!ys){err("Enter your full date of birth (MM / DD / YYYY).");return}`,
    `if(!/^\\d{1,2}$/.test(ms)){err("Enter a valid 2-digit month (01\\u201312).");return}`,
    `var mn=Number(ms);if(mn<1||mn>12){err("Month must be between 01 and 12.");return}`,
    `if(!/^\\d{1,2}$/.test(ds)){err("Enter a valid 2-digit day (01\\u201331).");return}`,
    `var dn=Number(ds);if(dn<1||dn>31){err("Day must be between 01 and 31.");return}`,
    `if(!/^\\d{4}$/.test(ys)){err("Enter a full 4-digit birth year (YYYY).");return}`,
    `var yn=Number(ys);if(yn<1900){err("Birth year must be 1900 or later.");return}`,
    `if(dn>dim(yn,mn)){err("Enter a real calendar date.");return}`,
    `var now=new Date(),ty=now.getFullYear(),tm=now.getMonth()+1,td=now.getDate();`,
    `if(yn>ty||(yn===ty&&mn>tm)||(yn===ty&&mn===tm&&dn>td)){err("Date of birth cannot be in the future.");return}`,
    `m.value="";dy.value="";y.value="";clr();`,
    `var ey=yn+${minAge},em=mn,ed=dn;if(mn===2&&dn===29&&!lp(ey)){em=3;ed=1}`,
    `var ok=ty>ey||(ty===ey&&tm>em)||(ty===ey&&tm===em&&td>=ed);`,
    `if(!ok){`,
    `d.cookie=${cookieName}+"="+${restrictedVal}+"; Path=/; SameSite=Lax"+(sec?"; Secure":"");`,
    `d.documentElement.dataset.age="restricted";if(app)app.setAttribute("inert","");`,
    `var lt=d.getElementById("ag-lockout-title");if(lt&&lt.focus)lt.focus();`,
    `w.dispatchEvent(new CustomEvent(${lockedEvent},{detail:{appId:${appId},copyVersion:${copyVersion}}}));return`,
    `}`,
    `var ck=${cookieName}+"="+${okVal}+"; Path=/; SameSite=Lax"+(rm&&rm.checked?"; Max-Age=${maxAge}":"")+(sec?"; Secure":"");`,
    `d.cookie=ck;if(app)app.removeAttribute("inert");`,
    `var red=w.matchMedia&&w.matchMedia("(prefers-reduced-motion: reduce)").matches;`,
    `function fin(){d.documentElement.dataset.age="ok";g.removeAttribute("data-age-exiting")}`,
    `if(!red){g.setAttribute("data-age-exiting","true");var tm2=setTimeout(fin,230);g.addEventListener("transitionend",function(){clearTimeout(tm2);fin()},{once:true})}else{fin()}`,
    `w.dispatchEvent(new CustomEvent(${passedEvent},{detail:{appId:${appId},copyVersion:${copyVersion}}}));`,
    `},true);`,
    previewResetBlock,
    `})();`,
  ].join("");
}
