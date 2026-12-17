const RELOADED_PREFIX = "ambros:reloaded:";
const NOTICE_ID = "load-retry";

/** True the first time this address fails in this tab; false when that can't be remembered. */
function claimReload(): boolean {
  const key = RELOADED_PREFIX + window.location.pathname;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/** How long after a link or a reload a failed load is put down to the visitor leaving. */
const LEAVING_MS = 5000;
let leavingUntil = 0;
let laterNotice: ReturnType<typeof setTimeout> | undefined;

/**
 * Following a link cancels what the page was still loading, and that looks like a failed load.
 * iOS Safari has no beforeunload, so a click the browser itself will follow counts too. Either can
 * turn out not to leave the page (the server may answer with a download), so it wears off.
 */
export function watchForLeaving() {
  const leave = () => (leavingUntil = Date.now() + LEAVING_MS);
  window.addEventListener("beforeunload", leave);
  window.addEventListener("pageshow", () => (leavingUntil = 0));
  window.addEventListener("popstate", dismissRetryNotice);
  window.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (!link || event.defaultPrevented) return;
    const newTab = event.metaKey || event.ctrlKey || event.shiftKey || link.target === "_blank";
    const samePage = link.getAttribute("href")?.startsWith("#");
    const opensPage = /^https?:$/.test(link.protocol) && !link.hasAttribute("download");
    if (opensPage && !newTab && !samePage) leave();
  });
}

/**
 * Part of the site didn't load: usually a page from before a deploy asking for files that deploy
 * replaced. Reloading fetches the current page, so do that, at most once per address in a tab.
 * If it fails again, or the phone is offline, keep what is on screen and offer to try again.
 */
export function recoverFromFailedLoad(error: unknown) {
  if (Date.now() < leavingUntil) {
    // Never interrupt the visitor's own navigation; if it didn't happen after all, say so.
    clearTimeout(laterNotice);
    laterNotice = setTimeout(showRetryNotice, LEAVING_MS);
    return;
  }
  console.error(error);
  if (navigator.onLine !== false && claimReload()) window.location.reload();
  else showRetryNotice();
}

/** Plain DOM, because the app may be the part that didn't load. */
function showRetryNotice() {
  if (document.getElementById(NOTICE_ID)) return;
  const notice = document.createElement("div");
  notice.id = NOTICE_ID;
  notice.className = "load-retry";
  notice.setAttribute("role", "status");
  const text = document.createElement("p");
  text.textContent = "This page didn’t finish loading.";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-secondary";
  button.textContent = "Try again";
  button.addEventListener("click", () => window.location.reload());
  notice.append(text, button);
  document.body.append(notice);
}

/** Another page opened fine, or the visitor went Back to one that had. */
export function dismissRetryNotice() {
  clearTimeout(laterNotice);
  document.getElementById(NOTICE_ID)?.remove();
}
