/**
 * Keyboard shortcuts: every action that has keys, its default, and the rules
 * for changing them. The desktop app's renderer dispatches from this list,
 * Settings and the help sheet show it, and the main process validates saved
 * changes against it, so the keys are written down once.
 *
 * Keys are stored as a chord string such as `Mod+Shift+N`. `Mod` is ⌘ on a
 * Mac and Ctrl on Windows and Linux; `Alt` is ⌥ on a Mac. Modifiers always
 * appear in the order Mod, Alt, Shift, then one key.
 */

export const SHORTCUT_GROUPS = ["Panels", "Going places", "Adding things", "In the reader", "Help", "Closing"] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

export interface ShortcutDefinition {
  readonly id: string;
  readonly label: string;
  readonly group: ShortcutGroup;
  /** The keys it starts with. */
  readonly keys: string;
  /** Also works while typing in a field: opening search, the help sheet, closing. */
  readonly whileTyping?: boolean;
  /** Only the desktop app can do it. Absent: both apps can. */
  readonly host?: "desktop";
}

export const SHORTCUTS = [
  { id: "sidebar.toggle", label: "Show or hide the sidebar", group: "Panels", keys: "Mod+B" },
  { id: "panel.toggle", label: "Open or close the side panel", group: "Panels", keys: "Mod+Alt+B" },
  { id: "panel.first", label: "Side panel: the work's own tab, or Reader", group: "Panels", keys: "Mod+Alt+1" },
  { id: "panel.assistant", label: "Side panel: Assistant", group: "Panels", keys: "Mod+Alt+2" },
  { id: "panel.dictionary", label: "Side panel: Dictionary", group: "Panels", keys: "Mod+Alt+3" },
  { id: "panel.expand", label: "Side panel full width, or back", group: "Panels", keys: "Mod+Shift+Enter" },
  { id: "go.library", label: "Go to Library", group: "Going places", keys: "Mod+1" },
  { id: "go.writing", label: "Go to Writing", group: "Going places", keys: "Mod+2" },
  { id: "go.threads", label: "Go to Threads", group: "Going places", keys: "Mod+3" },
  { id: "go.statistics", label: "Go to Statistics", group: "Going places", keys: "Mod+4" },
  { id: "go.settings", label: "Go to Settings", group: "Going places", keys: "Mod+," },
  { id: "history.back", label: "Back", group: "Going places", keys: "Mod+[" },
  { id: "history.forward", label: "Forward", group: "Going places", keys: "Mod+]" },
  { id: "search.page", label: "Search this page, or find in the book you're reading", group: "Going places", keys: "Mod+F" },
  { id: "palette.toggle", label: "Search and commands", group: "Going places", keys: "Mod+K", whileTyping: true },
  { id: "add.library", label: "Add to library", group: "Adding things", keys: "Mod+Alt+A" },
  { id: "capture.quote", label: "Capture a quote", group: "Adding things", keys: "Mod+Shift+N" },
  { id: "capture.reflection", label: "Write a reflection on this work", group: "Adding things", keys: "Mod+Alt+N" },
  { id: "import.file", label: "Import a file", group: "Adding things", keys: "Mod+O" },
  { id: "sync.now", label: "Sync now", group: "Adding things", keys: "Mod+Alt+S", host: "desktop" },
  { id: "reader.bookmark", label: "Bookmark this page", group: "In the reader", keys: "Mod+D" },
  { id: "reader.keep", label: "Keep the selected text as a quote", group: "In the reader", keys: "Mod+E" },
  { id: "help.shortcuts", label: "Show keyboard shortcuts", group: "Help", keys: "Mod+/", whileTyping: true },
  { id: "close", label: "Close what's on top: a dialog, then the side panel, then the window", group: "Closing", keys: "Mod+W", whileTyping: true, host: "desktop" },
] as const satisfies readonly ShortcutDefinition[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

const BY_ID: ReadonlyMap<string, ShortcutDefinition> = new Map(SHORTCUTS.map((shortcut) => [shortcut.id, shortcut]));

export function isShortcutId(value: unknown): value is ShortcutId {
  return typeof value === "string" && BY_ID.has(value);
}

export function shortcutDefinition(id: ShortcutId): ShortcutDefinition {
  return BY_ID.get(id)!;
}

/** Changes from the defaults, as saved: new keys, or `null` for none. */
export type ShortcutOverrides = Readonly<Partial<Record<ShortcutId, string | null>>>;
/** The keys each action answers to now; `null` when it has none. */
export type ShortcutBindings = Readonly<Record<ShortcutId, string | null>>;

const MODIFIERS = ["Mod", "Alt", "Shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

const NAMED_KEYS = [
  "Enter", "Backspace", "Delete", "Space", "Up", "Down", "Left", "Right", "Home", "End", "PageUp", "PageDown", "Escape", "Tab",
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
] as const;
const SYMBOL_KEYS = ["[", "]", "/", "\\", ",", ".", ";", "'", "`", "-", "="] as const;
const KEYS: ReadonlySet<string> = new Set<string>([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ...SYMBOL_KEYS,
  ...NAMED_KEYS,
]);
const FUNCTION_KEY = /^F([1-9]|1[0-2])$/u;

interface Chord {
  readonly modifiers: ReadonlySet<Modifier>;
  readonly key: string;
}

/** Read a chord string, or undefined when it is not one. Modifier order and letter case are forgiven. */
function parseChord(value: string): Chord | undefined {
  if (value.length === 0 || value.length > 40) return undefined;
  // "+" is never a key here, so it always separates.
  const parts = value.split("+");
  const key = parts.pop()!;
  const modifiers = new Set<Modifier>();
  for (const part of parts) {
    const modifier = MODIFIERS.find((name) => name.toLowerCase() === part.toLowerCase());
    if (!modifier || modifiers.has(modifier)) return undefined;
    modifiers.add(modifier);
  }
  const named = key.length === 1 ? key.toUpperCase() : NAMED_KEYS.find((name) => name.toLowerCase() === key.toLowerCase());
  if (!named || !KEYS.has(named)) return undefined;
  return { modifiers, key: named };
}

function chordString({ modifiers, key }: Chord): string {
  return [...MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join("+");
}

/** The canonical spelling of a chord (`shift+mod+n` → `Mod+Shift+N`), or undefined when it is not one. */
export function normalizeChord(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const chord = parseChord(value);
  return chord ? chordString(chord) : undefined;
}

/** The parts of a key event that decide which chord it is. */
export interface KeyPress {
  readonly key: string;
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

const CODE_KEYS: Readonly<Record<string, string>> = {
  BracketLeft: "[", BracketRight: "]", Slash: "/", Backslash: "\\", Comma: ",", Period: ".", Semicolon: ";", Quote: "'",
  Backquote: "`", Minus: "-", Equal: "=", Enter: "Enter", NumpadEnter: "Enter", Backspace: "Backspace", Delete: "Delete",
  Space: "Space", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Home: "Home", End: "End",
  PageUp: "PageUp", PageDown: "PageDown", Escape: "Escape", Tab: "Tab",
};

/**
 * The chord a key press makes, or undefined for a lone modifier or a key
 * Leaflogue does not bind. Letters follow the keyboard layout; everything
 * else follows the physical key, because ⌥ and ⇧ change the character a key
 * types (⌥⌘B types "∫") without changing which key it is.
 */
export function chordFromKeyPress(press: KeyPress, mac: boolean): string | undefined {
  // The Windows key, and Control on a Mac, belong to the system.
  if (mac ? press.ctrlKey : press.metaKey) return undefined;
  let key: string | undefined;
  if (/^[a-z]$/iu.test(press.key)) key = press.key.toUpperCase();
  else if (/^Key[A-Z]$/u.test(press.code)) key = press.code.slice(3);
  else if (/^Digit[0-9]$/u.test(press.code)) key = press.code.slice(5);
  else if (FUNCTION_KEY.test(press.code)) key = press.code;
  else key = CODE_KEYS[press.code];
  if (!key) return undefined;
  const modifiers = new Set<Modifier>();
  if (mac ? press.metaKey : press.ctrlKey) modifiers.add("Mod");
  if (press.altKey) modifiers.add("Alt");
  if (press.shiftKey) modifiers.add("Shift");
  return chordString({ modifiers, key });
}

const MAC_KEYS: Readonly<Record<string, string>> = {
  Enter: "↩", Backspace: "⌫", Delete: "⌦", Up: "↑", Down: "↓", Left: "←", Right: "→", Escape: "⎋", Tab: "⇥",
  PageUp: "⇞", PageDown: "⇟", Home: "↖", End: "↘", Space: "Space",
};
const OTHER_KEYS: Readonly<Record<string, string>> = { Escape: "Esc", PageUp: "Page Up", PageDown: "Page Down" };

/** How a chord reads: `⌥⌘B` on a Mac, `Ctrl+Alt+B` elsewhere. */
export function formatChord(value: string, mac: boolean): string {
  const chord = parseChord(value);
  if (!chord) return value;
  if (mac) {
    // Apple's order: Option, Shift, Command.
    const symbols = (["Alt", "Shift", "Mod"] as const).filter((modifier) => chord.modifiers.has(modifier))
      .map((modifier) => ({ Alt: "⌥", Shift: "⇧", Mod: "⌘" })[modifier]).join("");
    return `${symbols}${MAC_KEYS[chord.key] ?? chord.key}`;
  }
  const words = MODIFIERS.filter((modifier) => chord.modifiers.has(modifier)).map((modifier) => (modifier === "Mod" ? "Ctrl" : modifier));
  return [...words, OTHER_KEYS[chord.key] ?? chord.key].join("+");
}

/** The chord as `aria-keyshortcuts` spells it, e.g. `Meta+Alt+B`. */
export function ariaKeyShortcut(value: string, mac: boolean): string {
  const chord = parseChord(value);
  if (!chord) return "";
  const aria: Readonly<Record<string, string>> = { Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" };
  const modifiers = MODIFIERS.filter((modifier) => chord.modifiers.has(modifier)).map((modifier) => (modifier === "Mod" ? (mac ? "Meta" : "Control") : modifier));
  return [...modifiers, aria[chord.key] ?? chord.key].join("+");
}

/** Keys the system or text editing owns, with what they do there. */
const RESERVED: Readonly<Record<string, string>> = {
  "Mod+Q": "quits Leaflogue",
  "Mod+H": "hides Leaflogue on a Mac",
  "Mod+Alt+H": "hides other apps on a Mac",
  "Mod+M": "minimises the window",
  "Mod+C": "copies text",
  "Mod+V": "pastes text",
  "Mod+X": "cuts text",
  "Mod+A": "selects all the text",
  "Mod+Z": "undoes typing",
  "Mod+Shift+Z": "redoes typing",
  "Mod+Y": "redoes typing on Windows",
  "Mod+Tab": "switches apps or tabs",
  "Mod+`": "switches between windows on a Mac",
  // The desktop's File menu and the browser both use these for windows and tabs.
  "Mod+N": "opens a new window",
  "Mod+Shift+T": "reopens a closed window",
  "Mod+T": "opens a new tab in a browser",
};

/**
 * Why these keys cannot be a shortcut, in plain words, or undefined when they
 * can. `chord` must be canonical.
 */
export function reservedShortcutReason(chord: string, mac: boolean): string | undefined {
  const parsed = parseChord(chord);
  if (!parsed) return "Those keys can't be used for a shortcut.";
  const shown = formatChord(chord, mac);
  if (parsed.key === "Escape") return "Esc closes things and stops recording, so it can't be a shortcut.";
  if (parsed.key === "Tab") return "Tab moves between controls, so it can't be a shortcut.";
  const reserved = RESERVED[chord];
  if (reserved) return `${shown} ${reserved}, so Leaflogue leaves it alone.`;
  if (!parsed.modifiers.has("Mod") && !FUNCTION_KEY.test(parsed.key)) {
    return `Add ${mac ? "⌘" : "Ctrl"} to ${shown}, so typing never sets it off.`;
  }
  return undefined;
}

/**
 * The keys each action answers to, given saved overrides. Overrides apply
 * first, in list order; then defaults. Keys already taken leave the later
 * action with none, so two actions never share keys even if the file was
 * edited by hand.
 */
export function resolveShortcuts(overrides: ShortcutOverrides = {}): ShortcutBindings {
  const result = {} as Record<ShortcutId, string | null>;
  const taken = new Set<string>();
  const assign = (id: ShortcutId, chord: string | null) => {
    if (chord !== null && taken.has(chord)) chord = null;
    if (chord !== null) taken.add(chord);
    result[id] = chord;
  };
  for (const { id } of SHORTCUTS) if (id in overrides) assign(id, overrides[id] ?? null);
  for (const { id, keys } of SHORTCUTS) if (!(id in overrides)) assign(id, keys);
  return result;
}

/** The other action already using these keys, if any. */
export function shortcutConflict(bindings: ShortcutBindings, id: ShortcutId, chord: string): ShortcutId | undefined {
  return SHORTCUTS.find((shortcut) => shortcut.id !== id && bindings[shortcut.id] === chord)?.id;
}

/** Only what differs from the defaults: what a reader's config file keeps. */
export function shortcutOverridesFrom(bindings: ShortcutBindings): ShortcutOverrides {
  const overrides: Partial<Record<ShortcutId, string | null>> = {};
  for (const { id, keys } of SHORTCUTS) if (bindings[id] !== keys) overrides[id] = bindings[id];
  return overrides;
}

/** One saved entry, or undefined when it is not a usable one. */
function overrideEntry(id: string, value: unknown): [ShortcutId, string | null] | undefined {
  if (!isShortcutId(id)) return undefined;
  if (value === null) return [id, null];
  const chord = normalizeChord(value);
  // Reserved keys are refused on both platforms: a config file can move between computers.
  if (!chord || reservedShortcutReason(chord, true) || reservedShortcutReason(chord, false)) return undefined;
  return [id, chord];
}

/**
 * Saved overrides as read from a config file: unknown actions and invalid or
 * reserved keys are left out rather than failing, so a hand edit or a newer
 * version's file never stops the app.
 */
export function readShortcutOverrides(value: unknown): ShortcutOverrides {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const overrides: Partial<Record<ShortcutId, string | null>> = {};
  for (const [id, entry] of Object.entries(value)) {
    const parsed = overrideEntry(id, entry);
    if (parsed) overrides[parsed[0]] = parsed[1];
  }
  return shortcutOverridesFrom(resolveShortcuts(overrides));
}

/**
 * Overrides sent to be saved. Unlike reading, anything wrong is an error:
 * Settings only ever sends a complete, valid set without shared keys.
 */
export function validateShortcutOverrides(value: unknown): ShortcutOverrides {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Keyboard shortcuts are invalid");
  const overrides: Partial<Record<ShortcutId, string | null>> = {};
  for (const [id, entry] of Object.entries(value)) {
    const parsed = overrideEntry(id, entry);
    if (!parsed) throw new Error("Keyboard shortcuts are invalid");
    overrides[parsed[0]] = parsed[1];
  }
  const bindings = resolveShortcuts(overrides);
  const used = SHORTCUTS.flatMap(({ id }) => {
    const wanted = id in overrides ? overrides[id] ?? null : shortcutDefinition(id).keys;
    return wanted === null ? [] : [wanted];
  });
  if (new Set(used).size !== used.length) throw new Error("Two keyboard shortcuts can't share the same keys");
  return shortcutOverridesFrom(bindings);
}
