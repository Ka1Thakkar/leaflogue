import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ariaKeyShortcut, chordFromKeyPress, formatChord, resolveShortcuts, SHORTCUTS, shortcutDefinition, shortcutOverridesFrom,
  type ShortcutBindings, type ShortcutId,
} from "@leaflogue/contracts";
import { isMac, isTypingTarget } from "./keys";

/**
 * Who answers a shortcut when several parts of the window could: the
 * highest layer first, and within a layer the part that registered last.
 * A handler returns `false` to pass the keys on, as the reader does with ⌘F
 * unless it has focus.
 */
export const LAYER = { app: 0, page: 10, panel: 20, overlay: 30 } as const;
export type Layer = (typeof LAYER)[keyof typeof LAYER];
export type ShortcutHandler = () => boolean | void;

interface Registration {
  readonly id: ShortcutId;
  readonly layer: Layer;
  readonly order: number;
  readonly run: ShortcutHandler;
}

interface ShortcutContext {
  readonly mac: boolean;
  readonly bindings: ShortcutBindings;
  /** Whether the keys can be changed here: the desktop app keeps them in its config file. */
  readonly customisable: boolean;
  /** Save a whole new set of keys; resolves once it is kept. */
  readonly save: (bindings: ShortcutBindings) => Promise<void>;
  readonly register: (registration: Omit<Registration, "order">) => () => void;
  /** Run the shortcut a key press makes, if any; for key presses from inside the reader's pages. */
  readonly dispatch: (event: KeyboardEvent) => void;
}

/** Outside the app shell (a component on its own in a test), shortcuts show their defaults and do nothing. */
const STANDALONE: ShortcutContext = {
  mac: isMac(),
  bindings: resolveShortcuts(),
  customisable: false,
  save: () => Promise.reject(new Error("Keyboard shortcuts can't be changed here")),
  register: () => () => undefined,
  dispatch: () => undefined,
};

const Context = createContext<ShortcutContext>(STANDALONE);

/** The shortcut a key press makes, given who is listening; undefined when nothing should happen. */
export function shortcutForEvent(event: KeyboardEvent, bindings: ShortcutBindings, mac: boolean): ShortcutId | undefined {
  // IME composition and keys another control already used are never shortcuts.
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return undefined;
  const chord = chordFromKeyPress(event, mac);
  if (!chord) return undefined;
  const id = SHORTCUTS.find((shortcut) => bindings[shortcut.id] === chord)?.id;
  if (!id) return undefined;
  if (!shortcutDefinition(id).whileTyping && isTypingTarget(event.target)) return undefined;
  return id;
}

export function ShortcutProvider({ children }: { readonly children: ReactNode }) {
  const mac = isMac();
  const customisable = Boolean(window.leaflogue?.system.describeShortcuts && window.leaflogue.system.saveShortcuts);
  const [bindings, setShown] = useState<ShortcutBindings>(() => resolveShortcuts());
  const registrations = useRef<Registration[]>([]);
  const counter = useRef(0);
  // The dispatcher reads this, so new keys work from the moment they are shown.
  const latestBindings = useRef(bindings);
  const setBindings = useCallback((next: ShortcutBindings) => { latestBindings.current = next; setShown(next); }, []);

  useEffect(() => {
    const describe = window.leaflogue?.system.describeShortcuts;
    if (!describe) return;
    let active = true;
    // Unreadable keys leave the defaults in place.
    describe().then((overrides) => { if (active) setBindings(resolveShortcuts(overrides)); }, () => undefined);
    return () => { active = false; };
  }, [setBindings]);

  const register = useCallback((registration: Omit<Registration, "order">) => {
    const entry = { ...registration, order: ++counter.current };
    registrations.current = [...registrations.current, entry];
    return () => { registrations.current = registrations.current.filter((item) => item !== entry); };
  }, []);

  const dispatch = useCallback((event: KeyboardEvent) => {
    const id = shortcutForEvent(event, latestBindings.current, mac);
    if (!id) return;
    const handlers = registrations.current
      .filter((entry) => entry.id === id)
      .sort((left, right) => right.layer - left.layer || right.order - left.order);
    for (const handler of handlers) {
      if (handler.run() === false) continue;
      event.preventDefault();
      return;
    }
  }, [mac]);

  useEffect(() => {
    window.addEventListener("keydown", dispatch);
    return () => window.removeEventListener("keydown", dispatch);
  }, [dispatch]);

  const save = useCallback(async (next: ShortcutBindings) => {
    const store = window.leaflogue?.system.saveShortcuts;
    if (!store) throw new Error("Keyboard shortcuts can only be changed in the desktop app");
    const saved = await store(shortcutOverridesFrom(next));
    setBindings(resolveShortcuts(saved));
  }, [setBindings]);

  const value = useMemo(() => ({ mac, bindings, customisable, save, register, dispatch }), [mac, bindings, customisable, save, register, dispatch]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useShortcuts(): ShortcutContext {
  return useContext(Context);
}

/**
 * Answer a shortcut while the calling component is mounted. Pass `undefined`
 * where the action makes no sense right now (⌥⌘N with no work open); the
 * latest handler always runs, so callers can pass a fresh function each render.
 */
export function useShortcut(id: ShortcutId, handler: ShortcutHandler | undefined, layer: Layer = LAYER.app): void {
  const { register } = useShortcuts();
  const latest = useRef(handler);
  const present = handler !== undefined;
  // Layout effects run before the next key press can arrive, so a panel that
  // has just opened already answers ⌘W.
  useLayoutEffect(() => { latest.current = handler; });
  useLayoutEffect(() => {
    if (!present) return;
    return register({ id, layer, run: () => latest.current?.() });
  }, [register, id, layer, present]);
}

/** The keys an action has now, as this computer writes them, plus how `aria-keyshortcuts` spells them. */
export function useShortcutKeys(id: ShortcutId): { readonly label: string; readonly aria: string } | undefined {
  const { bindings, mac } = useShortcuts();
  const chord = bindings[id];
  return chord ? { label: formatChord(chord, mac), aria: ariaKeyShortcut(chord, mac) } : undefined;
}
