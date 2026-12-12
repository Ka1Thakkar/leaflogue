import { describe, expect, it } from "vitest";
import {
  ariaKeyShortcut, chordFromKeyPress, formatChord, normalizeChord, readShortcutOverrides, reservedShortcutReason, resolveShortcuts,
  SHORTCUT_GROUPS, SHORTCUTS, shortcutConflict, shortcutOverridesFrom, validateShortcutOverrides, type KeyPress,
} from "./shortcuts";

const press = (overrides: Partial<KeyPress>): KeyPress => ({ key: "", code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...overrides });

describe("shortcut registry", () => {
  it("gives every action its own id, a known group, and valid default keys nobody else uses", () => {
    expect(new Set(SHORTCUTS.map(({ id }) => id)).size).toBe(SHORTCUTS.length);
    for (const shortcut of SHORTCUTS) {
      expect(SHORTCUT_GROUPS).toContain(shortcut.group);
      expect(normalizeChord(shortcut.keys)).toBe(shortcut.keys);
      expect(reservedShortcutReason(shortcut.keys, true)).toBeUndefined();
      expect(reservedShortcutReason(shortcut.keys, false)).toBeUndefined();
    }
    expect(new Set(SHORTCUTS.map(({ keys }) => keys)).size).toBe(SHORTCUTS.length);
  });

  it("leaves the window and tab keys to the File menu and the browser", () => {
    for (const chord of ["Mod+N", "Mod+Shift+T", "Mod+T"]) {
      expect(SHORTCUTS.map(({ keys }) => keys)).not.toContain(chord);
      expect(reservedShortcutReason(chord, true)).toBeDefined();
      expect(readShortcutOverrides({ "capture.quote": chord })).toEqual({});
    }
  });

  it("keeps the approved defaults", () => {
    const keys = Object.fromEntries(SHORTCUTS.map(({ id, keys }) => [id, keys]));
    expect(keys).toMatchObject({
      "sidebar.toggle": "Mod+B", "panel.toggle": "Mod+Alt+B", "panel.expand": "Mod+Shift+Enter",
      "go.library": "Mod+1", "go.settings": "Mod+,", "history.back": "Mod+[", "palette.toggle": "Mod+K",
      "add.library": "Mod+Alt+A", "capture.quote": "Mod+Shift+N", "capture.reflection": "Mod+Alt+N", "sync.now": "Mod+Alt+S",
      "reader.bookmark": "Mod+D", "reader.keep": "Mod+E", "help.shortcuts": "Mod+/", close: "Mod+W",
    });
  });
});

describe("chords", () => {
  it("normalises modifier order and letter case, and rejects what isn't a chord", () => {
    expect(normalizeChord("shift+mod+n")).toBe("Mod+Shift+N");
    expect(normalizeChord("alt+MOD+enter")).toBe("Mod+Alt+Enter");
    expect(normalizeChord("Mod+Mod+N")).toBeUndefined();
    expect(normalizeChord("Ctrl+N")).toBeUndefined();
    expect(normalizeChord("Mod+")).toBeUndefined();
    expect(normalizeChord("Mod+Ü")).toBeUndefined();
    expect(normalizeChord(42)).toBeUndefined();
  });

  it("reads ⌘ as Mod on a Mac and Ctrl as Mod elsewhere", () => {
    expect(chordFromKeyPress(press({ key: "k", code: "KeyK", metaKey: true }), true)).toBe("Mod+K");
    expect(chordFromKeyPress(press({ key: "k", code: "KeyK", ctrlKey: true }), false)).toBe("Mod+K");
    // Control on a Mac and the Windows key elsewhere are the system's.
    expect(chordFromKeyPress(press({ key: "k", code: "KeyK", ctrlKey: true }), true)).toBeUndefined();
    expect(chordFromKeyPress(press({ key: "k", code: "KeyK", metaKey: true }), false)).toBeUndefined();
  });

  it("follows the physical key when ⌥ or ⇧ changes the character", () => {
    expect(chordFromKeyPress(press({ key: "∫", code: "KeyB", metaKey: true, altKey: true }), true)).toBe("Mod+Alt+B");
    expect(chordFromKeyPress(press({ key: "Dead", code: "KeyN", metaKey: true, altKey: true }), true)).toBe("Mod+Alt+N");
    expect(chordFromKeyPress(press({ key: "¡", code: "Digit1", metaKey: true, altKey: true }), true)).toBe("Mod+Alt+1");
    expect(chordFromKeyPress(press({ key: "?", code: "Slash", ctrlKey: true, shiftKey: true }), false)).toBe("Mod+Shift+/");
    expect(chordFromKeyPress(press({ key: "Enter", code: "Enter", metaKey: true, shiftKey: true }), true)).toBe("Mod+Shift+Enter");
    // A letter follows the layout: Dvorak's "k" is wherever the layout puts it.
    expect(chordFromKeyPress(press({ key: "k", code: "KeyV", metaKey: true }), true)).toBe("Mod+K");
  });

  it("ignores a modifier pressed on its own", () => {
    expect(chordFromKeyPress(press({ key: "Meta", code: "MetaLeft", metaKey: true }), true)).toBeUndefined();
    expect(chordFromKeyPress(press({ key: "Shift", code: "ShiftLeft", shiftKey: true }), false)).toBeUndefined();
  });

  it("shows symbols on a Mac and words elsewhere", () => {
    expect(formatChord("Mod+Alt+B", true)).toBe("⌥⌘B");
    expect(formatChord("Mod+Shift+N", true)).toBe("⇧⌘N");
    expect(formatChord("Mod+Shift+Enter", true)).toBe("⇧⌘↩");
    expect(formatChord("Mod+Alt+Shift+K", true)).toBe("⌥⇧⌘K");
    expect(formatChord("Mod+Alt+B", false)).toBe("Ctrl+Alt+B");
    expect(formatChord("Mod+Shift+Enter", false)).toBe("Ctrl+Shift+Enter");
    expect(ariaKeyShortcut("Mod+Alt+B", true)).toBe("Meta+Alt+B");
    expect(ariaKeyShortcut("Mod+K", false)).toBe("Control+K");
  });
});

describe("reserved keys", () => {
  it("refuses system and editing keys with a plain reason", () => {
    expect(reservedShortcutReason("Mod+Q", true)).toBe("⌘Q quits Leaflogue, so Leaflogue leaves it alone.");
    expect(reservedShortcutReason("Mod+C", false)).toBe("Ctrl+C copies text, so Leaflogue leaves it alone.");
    for (const chord of ["Mod+H", "Mod+M", "Mod+V", "Mod+X", "Mod+A", "Mod+Z", "Mod+Shift+Z"]) expect(reservedShortcutReason(chord, true)).toBeDefined();
    expect(reservedShortcutReason("Tab", true)).toMatch(/Tab moves between controls/u);
    expect(reservedShortcutReason("Mod+Escape", true)).toMatch(/Esc closes things/u);
  });

  it("refuses plain keys without ⌘ or Ctrl, except function keys", () => {
    expect(reservedShortcutReason("N", true)).toBe("Add ⌘ to N, so typing never sets it off.");
    expect(reservedShortcutReason("Shift+N", false)).toBe("Add Ctrl to Shift+N, so typing never sets it off.");
    expect(reservedShortcutReason("Alt+N", true)).toBeDefined();
    expect(reservedShortcutReason("F6", true)).toBeUndefined();
    expect(reservedShortcutReason("Mod+Shift+K", true)).toBeUndefined();
  });
});

describe("bindings", () => {
  it("applies overrides over the defaults, and removing keys leaves none", () => {
    const bindings = resolveShortcuts({ "panel.toggle": "Mod+Alt+P", "reader.keep": null });
    expect(bindings["panel.toggle"]).toBe("Mod+Alt+P");
    expect(bindings["reader.keep"]).toBeNull();
    expect(bindings["sidebar.toggle"]).toBe("Mod+B");
  });

  it("never lets two actions share keys, even from a hand-edited file", () => {
    // ⌥⌘A for Capture, while Add to library keeps its default ⌥⌘A: the override wins and Add loses its keys.
    const bindings = resolveShortcuts({ "capture.quote": "Mod+Alt+A" });
    expect(bindings["capture.quote"]).toBe("Mod+Alt+A");
    expect(bindings["add.library"]).toBeNull();
    const chords = Object.values(bindings).filter((chord) => chord !== null);
    expect(new Set(chords).size).toBe(chords.length);
  });

  it("finds the action already using some keys", () => {
    const bindings = resolveShortcuts();
    expect(shortcutConflict(bindings, "capture.quote", "Mod+Alt+A")).toBe("add.library");
    expect(shortcutConflict(bindings, "add.library", "Mod+Alt+A")).toBeUndefined();
    expect(shortcutConflict(bindings, "add.library", "Mod+Alt+J")).toBeUndefined();
  });

  it("keeps only what differs from the defaults", () => {
    const swapped = { ...resolveShortcuts(), "add.library": "Mod+Shift+N", "capture.quote": "Mod+Alt+A" };
    expect(shortcutOverridesFrom(swapped)).toEqual({ "add.library": "Mod+Shift+N", "capture.quote": "Mod+Alt+A" });
    expect(shortcutOverridesFrom(resolveShortcuts())).toEqual({});
  });
});

describe("saved overrides", () => {
  it("reads leniently: unknown actions and bad or reserved keys are dropped", () => {
    expect(readShortcutOverrides({
      "panel.toggle": "alt+mod+p",
      "reader.keep": null,
      "no.such.action": "Mod+J",
      "go.library": "Mod+C",
      "go.writing": "banana",
      "go.threads": 7,
      "go.statistics": "Mod+4",
    })).toEqual({ "panel.toggle": "Mod+Alt+P", "reader.keep": null });
    expect(readShortcutOverrides("nonsense")).toEqual({});
    expect(readShortcutOverrides(undefined)).toEqual({});
  });

  it("validates strictly before saving", () => {
    expect(validateShortcutOverrides({ "add.library": "Mod+Shift+N", "capture.quote": "Mod+Alt+A" })).toEqual({ "add.library": "Mod+Shift+N", "capture.quote": "Mod+Alt+A" });
    expect(validateShortcutOverrides({ "go.library": "Mod+1" })).toEqual({});
    expect(() => validateShortcutOverrides({ "capture.quote": "Mod+Alt+A" })).toThrow(/share/u);
    expect(() => validateShortcutOverrides({ "no.such.action": "Mod+J" })).toThrow(/invalid/u);
    expect(() => validateShortcutOverrides({ "go.library": "Mod+Q" })).toThrow(/invalid/u);
    expect(() => validateShortcutOverrides([])).toThrow(/invalid/u);
  });
});
