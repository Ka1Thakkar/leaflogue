import { useSyncExternalStore } from "react";

/**
 * Where a show's episodes and an album's songs appear: only on their show's
 * or album's page ("with-parent"), or also as their own entries in the
 * library ("separate"). Songs on no album always have their own entry. A
 * per-device choice, like the library's layout.
 */
export type ContainedDisplay = "with-parent" | "separate";

const KEY = "leaflogue.library.contained";
const listeners = new Set<() => void>();

export function containedDisplay(): ContainedDisplay {
  try { return localStorage.getItem(KEY) === "separate" ? "separate" : "with-parent"; } catch { return "with-parent"; }
}

export function setContainedDisplay(value: ContainedDisplay): void {
  try { localStorage.setItem(KEY, value); } catch { /* session-only preference */ }
  for (const listener of listeners) listener();
}

export function useContainedDisplay(): ContainedDisplay {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, containedDisplay);
}
