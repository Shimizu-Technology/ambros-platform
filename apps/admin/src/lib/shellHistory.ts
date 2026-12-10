/**
 * The admin's history entries carry a position, `{ shellIdx }`, that only grows as entries are
 * pushed. When a Back or Forward has to be undone (unsaved changes, and staff choose to stay) or
 * done again (they leave), the shell moves by the difference with history.go, so the history list
 * itself is never rewritten. Screens that rewrite their own address keep the entry's state
 * (`replaceState(window.history.state, …)`), and those that add entries use pushShellEntry.
 */
type ShellState = { shellIdx?: unknown } | null | undefined;

export function shellIndex(state: unknown = window.history.state): number | null {
  const idx = (state as ShellState)?.shellIdx;
  return typeof idx === "number" && Number.isInteger(idx) ? idx : null;
}

/** Gives the entry on view a position if it has none (the first page load); returns it. */
export function ensureShellIndex(): number {
  const known = shellIndex();
  if (known !== null) return known;
  const state = window.history.state;
  window.history.replaceState(
    { ...(state && typeof state === "object" ? state : {}), shellIdx: 0 },
    "",
    window.location.href,
  );
  return 0;
}

/** Adds a history entry one after the one on view; returns its position. */
export function pushShellEntry(url: string): number {
  const idx = (shellIndex() ?? ensureShellIndex()) + 1;
  window.history.pushState({ shellIdx: idx }, "", url);
  return idx;
}
