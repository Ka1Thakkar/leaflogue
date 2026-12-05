import { useEffect } from "react";
import { isMac } from "./keys";

/** Long enough that a quick ⌘K never flashes the hints, short enough to feel immediate when held. */
const HOLD_MS = 350;

/**
 * While the shortcut modifier (⌘ on a Mac, Ctrl elsewhere) is held on its
 * own, mark the root with `data-key-hints` so every control's shortcut shows
 * beside it. Pressing any other key, releasing the modifier, or leaving the
 * window hides them again.
 */
export function useKeyHints(): void {
  useEffect(() => {
    const modifier = isMac() ? "Meta" : "Control";
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      timer = undefined;
      delete root.dataset.keyHints;
    };
    const down = (event: KeyboardEvent) => {
      if (event.key !== modifier || event.repeat) {
        if (event.key !== modifier) hide();
        return;
      }
      hide();
      timer = setTimeout(() => { root.dataset.keyHints = ""; }, HOLD_MS);
    };
    const up = (event: KeyboardEvent) => { if (event.key === modifier) hide(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", hide);
    window.addEventListener("pointerdown", hide, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      hide();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", hide);
      window.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
}
