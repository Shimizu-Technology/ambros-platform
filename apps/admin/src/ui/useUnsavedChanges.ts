import { useEffect } from "react";
import { useShellUnsaved } from "./unsavedRegistry";

/**
 * While `dirty`, the browser asks before the tab closes or reloads, and the admin shell asks
 * before a sidebar section or Back/Forward replaces the screen (useShellUnsaved). Switches inside
 * a screen (another role, another tab) ask with a ConfirmDialog in the screen itself.
 */
export function useUnsavedChangesWarning(dirty: boolean): void {
  useShellUnsaved(dirty);
  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Older browsers need a return value to show the prompt.
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
}
