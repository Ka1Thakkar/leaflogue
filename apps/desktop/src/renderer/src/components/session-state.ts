import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

/**
 * State that outlives a page for the rest of the session: a shelf's tab,
 * search and sort are where the reader left them on coming back from a work.
 * Session storage only, so a new window starts fresh; when storage is
 * unavailable it behaves as ordinary state. `accept` guards what is read
 * back, so a stale or edited value never reaches the page.
 */
export function useSessionState<T>(key: string | undefined, initial: T | (() => T), accept: (value: unknown) => value is T): readonly [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const start = typeof initial === "function" ? (initial as () => T)() : initial;
    // Without a key it is ordinary state, for a component that only sometimes remembers.
    if (key === undefined) return start;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved !== null) {
        const parsed: unknown = JSON.parse(saved);
        if (accept(parsed)) return parsed;
      }
    } catch { /* unavailable or unreadable: start from the initial value */ }
    return start;
  });
  useEffect(() => {
    if (key === undefined) return;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* this session only */ }
  }, [key, value]);
  return [value, setValue];
}

/** Guards for the common shapes. */
export const isString = (value: unknown): value is string => typeof value === "string" && value.length <= 500;
export const oneOf = <T extends string>(choices: readonly T[]) => (value: unknown): value is T => typeof value === "string" && (choices as readonly string[]).includes(value);

/**
 * Puts the window back where the reader left this page, once its content is
 * there to scroll (`ready`). The position is kept as the page unmounts.
 */
export function useRestoredScroll(key: string | undefined, ready: boolean): void {
  // Which key was put back: a page whose key changes (Library's two shelves) restores each in turn.
  const restored = useRef<string | undefined>(undefined);
  const remember = useCallback(() => {
    if (key === undefined) return;
    try { sessionStorage.setItem(`${key}:scroll`, String(Math.round(window.scrollY))); } catch { /* this session only */ }
  }, [key]);
  useEffect(() => remember, [remember]);
  useEffect(() => {
    if (key === undefined || !ready || restored.current === key) return;
    restored.current = key;
    let saved: number | undefined;
    try { saved = Number(sessionStorage.getItem(`${key}:scroll`) ?? "0"); } catch { return; }
    if (saved && Number.isFinite(saved)) requestAnimationFrame(() => window.scrollTo?.({ top: saved }));
  }, [key, ready]);
}
