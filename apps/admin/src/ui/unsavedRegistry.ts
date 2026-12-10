import { createContext, useContext, useId, useLayoutEffect } from "react";

/**
 * The admin shell's list of screens holding unsaved changes. Before a sidebar section switch or a
 * browser Back/Forward replaces the screen (and drops what was typed), the shell asks first.
 * Screens join through useUnsavedChangesWarning; outside the shell (unit tests) this does nothing.
 */
export interface UnsavedRegistry {
  setDirty: (key: string, dirty: boolean) => void;
}

export const UnsavedRegistryContext = createContext<UnsavedRegistry | null>(null);

/** Tells the shell whether this screen holds unsaved changes; cleared when it unmounts. */
export function useShellUnsaved(dirty: boolean): void {
  const registry = useContext(UnsavedRegistryContext);
  const key = useId();
  // A layout effect, so the shell knows before the next click.
  useLayoutEffect(() => {
    if (!registry) return undefined;
    registry.setDirty(key, dirty);
    return () => registry.setDirty(key, false);
  }, [registry, key, dirty]);
}
