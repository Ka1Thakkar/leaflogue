import { useEffect } from "react";
import { isMac } from "./keys";

/** Long enough that a quick ⌘K never flashes the hints, short enough to feel immediate when held. */
const HOLD_MS = 350;

/**
 * While the shortcut modifier (⌘ on a Mac, Ctrl elsewhere) is held, mark the
 * root with `data-key-hints` so every control's shortcut shows beside it:
 * "" for the shortcuts of the modifier alone, "shift" while Shift is held
 * too (pressed before or after), for those with ⇧. Pressing any other key,
 * releasing the modifier, or leaving the window hides them again.
 */
export function useKeyHints(): void {
  useEffect(() => {
    const modifier = isMac() ? "Meta" : "Control";
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let held = false;
    let shift = false;
    const hide = () => {
      clearTimeout(timer);
      timer = undefined;
      held = false;
      delete root.dataset.keyHints;
    };
    // Shown already: follow Shift at once. Still waiting: the timer shows the right set.
    const mode = () => { if (root.dataset.keyHints !== undefined) root.dataset.keyHints = shift ? "shift" : ""; };
    const down = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === "Shift") { shift = true; mode(); return; }
      if (event.key !== modifier) { hide(); return; }
      hide();
      held = true;
      timer = setTimeout(() => { if (held) root.dataset.keyHints = shift ? "shift" : ""; }, HOLD_MS);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "Shift") { shift = false; mode(); return; }
      if (event.key === modifier) hide();
    };
    const reset = () => { shift = false; hide(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", reset);
    window.addEventListener("pointerdown", hide, true);
    document.addEventListener("visibilitychange", reset);
    return () => {
      reset();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", reset);
      window.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("visibilitychange", reset);
    };
  }, []);
}
