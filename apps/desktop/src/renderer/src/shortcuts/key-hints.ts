import { useEffect } from "react";

/** Long enough that a quick ⌘K never flashes the hints, short enough to feel immediate when held. */
const HOLD_MS = 350;

/** The modifiers a shortcut may use, by the key that holds them. */
const MODIFIERS: Readonly<Record<string, string>> = { Meta: "meta", Control: "ctrl", Shift: "shift", Alt: "alt" };

/**
 * While any modifier is held on its own, mark the root with `data-key-hints`
 * listing the held ones ("meta", "meta shift", "alt"…), and every shortcut
 * that uses at least those keys shows its hint: ⌘ shows ⌘K and ⇧⌘N alike,
 * ⇧ alone shows every shortcut with ⇧, and holding more narrows the list.
 * Keys count whichever order they are pressed in. Pressing any other key,
 * releasing every modifier, or leaving the window hides them again.
 */
export function useKeyHints(): void {
  useEffect(() => {
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const held = new Set<string>();
    const value = () => [...held].sort().join(" ");
    const hide = () => {
      clearTimeout(timer);
      timer = undefined;
      delete root.dataset.keyHints;
    };
    const follow = () => {
      if (held.size === 0) { hide(); return; }
      // Shown already: follow the held keys at once. Not yet: wait, so a quick shortcut never flashes them.
      if (root.dataset.keyHints !== undefined) { root.dataset.keyHints = value(); return; }
      clearTimeout(timer);
      timer = setTimeout(() => { if (held.size) root.dataset.keyHints = value(); }, HOLD_MS);
    };
    const down = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const name = MODIFIERS[event.key];
      if (!name) { held.clear(); hide(); return; }
      held.add(name);
      follow();
    };
    const up = (event: KeyboardEvent) => {
      const name = MODIFIERS[event.key];
      if (!name) return;
      held.delete(name);
      follow();
    };
    const reset = () => { held.clear(); hide(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", reset);
    window.addEventListener("pointerdown", reset, true);
    document.addEventListener("visibilitychange", reset);
    return () => {
      reset();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", reset);
      window.removeEventListener("pointerdown", reset, true);
      document.removeEventListener("visibilitychange", reset);
    };
  }, []);
}
