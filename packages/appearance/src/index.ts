import type { AppearanceConfiguration, AppearanceMode, AppearanceSettingsInput, ArtworkStrength, HighlightColour, ThemeAccent, ThemeDefinition, ThemeHighlight, ThemeTokens } from "@leaflogue/contracts";

/** Platform-neutral built-in theme catalog and appearance validation. */

export const DEFAULT_THEME_ID = "leaflogue";
export const DEFAULT_APPEARANCE_MODE: AppearanceMode = "system";

interface Palette {
  readonly background: string;
  readonly surface: string;
  readonly elevated: string;
  readonly text: string;
  readonly subtle: string;
  readonly accent: string;
  readonly accentText: string;
  readonly bookCover?: string;
  readonly bookCoverText?: string;
  readonly highlight: string;
  readonly selection: string;
  readonly danger: string;
  readonly border: string;
  readonly shadow: string;
  readonly dot?: string;
  readonly highlighterWash?: string;
  readonly ruledLine?: string;
  readonly hairline?: string;
  readonly edge?: string;
  readonly controlBorder?: string;
  readonly chart?: string;
}

function tokens(palette: Palette): ThemeTokens {
  return {
    paper: palette.background,
    dot: palette.dot ?? palette.border,
    ink: palette.text,
    pencil: palette.subtle,
    pen: palette.accent,
    highlighter: palette.highlight,
    highlighterWash: palette.highlighterWash ?? palette.selection,
    ruled: palette.surface,
    ruledLine: palette.ruledLine ?? palette.border,
    kraft: palette.bookCover ?? palette.accent,
    kraftInk: palette.bookCoverText ?? palette.accentText,
    stamp: palette.danger,
    hairline: palette.hairline ?? palette.border,
    edge: palette.edge ?? palette.border,
    drop: palette.shadow,
    muted: palette.elevated,
    border: palette.border,
    controlBorder: palette.controlBorder ?? palette.subtle,
    ...(palette.chart ? { chart: palette.chart } : {}),
  };
}

/** An accent, optionally with the highlight slot it also fills and that highlight's light and dark fills. */
type AccentRow = readonly [id: string, name: string, light: string, dark: string, highlight?: readonly [slot: HighlightColour, light: string, dark: string]];

/**
 * A built-in theme. Its first accent is its pen; the rest are offered in
 * Settings. Each is tuned per mode to clear 3:1 on the page and its panels,
 * with paper or ink readable on it for primary buttons.
 */
function theme(id: string, name: string, light: Omit<Palette, "accent">, dark: Omit<Palette, "accent">, accents: readonly AccentRow[]): ThemeDefinition {
  const [first] = accents;
  // A theme whose accents carry all five highlight slots uses them as its own highlight colours.
  const slots = accents.flatMap(([, accentName, lightColor, darkColor, highlight]) => highlight
    ? [[highlight[0], Object.freeze({ name: accentName, light: Object.freeze({ ink: lightColor, fill: highlight[1] }), dark: Object.freeze({ ink: darkColor, fill: highlight[2] }) })] as const]
    : []);
  const highlights = slots.length === 5 ? Object.freeze(Object.fromEntries(slots) as Record<HighlightColour, ThemeHighlight>) : undefined;
  return Object.freeze({
    id, name,
    light: Object.freeze(tokens({ ...light, accent: first![2] })),
    dark: Object.freeze(tokens({ ...dark, accent: first![3] })),
    accents: Object.freeze(accents.map(([accentId, accentName, lightColor, darkColor]) => Object.freeze({ id: accentId, name: accentName, light: lightColor, dark: darkColor }))),
    ...(highlights ? { highlights } : {}),
  });
}

export const BUILT_IN_THEMES: readonly ThemeDefinition[] = Object.freeze([
  // Paper and ink, tuned for long reading: body text at least 11.9:1 and secondary text 6.4:1 on every
  // surface, accents and danger at least 5.5:1, and panel edges firm enough to separate over a cover wash.
  theme("leaflogue", "Leaflogue", {
    chart: "#23518c", background: "#f8f4ec", surface: "#fffdf8", elevated: "#efe8da", text: "#1d1a16",
    subtle: "#5a5148", accentText: "#ffffff", bookCover: "#c4a77c",
    bookCoverText: "#3f321c", highlight: "#ffd84d", highlighterWash: "#ffd84d", dot: "#e2d9c7",
    selection: "#ffe58a", danger: "#a3362c", ruledLine: "#e6dece", hairline: "#1d1a1629",
    edge: "#1d1a1624", border: "#bfb29a", controlBorder: "#8a7f70", shadow: "#1d1a16a0",
  }, {
    chart: "#9fc0f0", background: "#1a1917", surface: "#211f1c", elevated: "#2a2824", text: "#ece7dd",
    subtle: "#b3aa99", accentText: "#10203a", bookCover: "#5e4c33",
    bookCoverText: "#efe4cf", highlight: "#ffd84d", highlighterWash: "#ffd84d38", dot: "#35322d",
    selection: "#6b5a24", danger: "#f08c7e", ruledLine: "#2c2a26", hairline: "#ece7dd29",
    edge: "#ece7dd1f", border: "#4a453c", controlBorder: "#7d7566", shadow: "#000000b8",
  }, [
    // One family: each hue's deep tone is an accent (and a highlight's mark), its pale tone the highlight behind the text.
    ["blue", "Blue", "#23518c", "#9fc0f0", ["blue", "#cfdff4", "#233a58"]],
    ["red", "Red", "#9c3d2a", "#ec8c70", ["pink", "#f6cbbf", "#55291f"]],
    ["gold", "Yellow", "#82590a", "#e6bb5a", ["yellow", "#ffe07a", "#574510"]],
    ["green", "Green", "#356c4e", "#90cba5", ["green", "#cfe6c8", "#29452f"]],
    ["purple", "Purple", "#634987", "#bea6e2", ["purple", "#e0d3f1", "#3b2e55"]],
  ]),
  // The original Leaflogue palette, kept for readers who prefer it.
  theme("leaflogue-legacy", "Leaflogue Legacy", {
    chart: "#27508c", background: "#fbf6ea", surface: "#fdfbf4", elevated: "#f1ead9", text: "#2a2521",
    subtle: "#6d6459", accentText: "#ffffff", bookCover: "#c9a97d",
    bookCoverText: "#46381f", highlight: "#ffd84d", highlighterWash: "#ffd84d", dot: "#e7dfcf",
    selection: "#ffd84d", danger: "#bf453a", ruledLine: "#e9e3d5", hairline: "#2a252126",
    edge: "#2a252121", border: "#d8cdb4", shadow: "#2a2521a8",
  }, {
    chart: "#8fb6ea", background: "#211d17", surface: "#241f19", elevated: "#2b251d", text: "#ece5d6",
    subtle: "#a79c88", accentText: "#172335", bookCover: "#6d5638",
    bookCoverText: "#f0e4cd", highlight: "#ffd84d", highlighterWash: "#ffd84d3d", dot: "#393229",
    selection: "#735f22", danger: "#d9695c", ruledLine: "#2e2922", hairline: "#ece5d626",
    edge: "#ece5d61c", border: "#3d3529", shadow: "#000000b8",
  }, [["blue", "Ink blue", "#27508c", "#8fb6ea"], ["red", "Oxblood", "#a5432f", "#e3876b"], ["gold", "Brass", "#91640f", "#e2b552"], ["green", "Fern", "#3f7a5a", "#8cc7a1"], ["purple", "Violet", "#6b4f8f", "#b9a0dd"]]),
  theme("everforest", "Everforest", {
    chart: "#b5539c", background: "#fdf6e3", surface: "#f4f0d9", elevated: "#efebd4", text: "#5c6a72",
    subtle: "#5f6b73", accentText: "#1e2326", bookCover: "#d8d3ba",
    bookCoverText: "#4d5960", highlight: "#dfa000",
    selection: "#f0ead4", danger: "#c23e3b", border: "#d3c6aa", shadow: "#5c6a7270",
  }, {
    chart: "#d699b6", background: "#2d353b", surface: "#343f44", elevated: "#3d484d", text: "#d3c6aa",
    subtle: "#aeb6aa", accentText: "#20282c", highlight: "#dbbc7f",
    bookCover: "#3a515d", bookCoverText: "#d3c6aa",
    selection: "#543a48", danger: "#e98f91", border: "#56635f", shadow: "#000000a8",
  }, [["red", "Red", "#df0a07", "#e67e80"], ["orange", "Orange", "#b75309", "#e69875"], ["gold", "Yellow", "#8f6800", "#dbbc7f"], ["green", "Green", "#606f01", "#a7c080"], ["blue", "Blue", "#30769d", "#7fbbb3"], ["purple", "Purple", "#c32b92", "#d699b6"]]),
  theme("catppuccin", "Catppuccin", {
    chart: "#8839ef", background: "#eff1f5", surface: "#e6e9ef", elevated: "#dce0e8", text: "#4c4f69",
    subtle: "#5c5f77", accentText: "#ffffff", highlight: "#df8e1d", bookCover: "#ccd0da", bookCoverText: "#4c4f69",
    selection: "#c3c7d3", danger: "#d00f38", border: "#9ca0b0", shadow: "#4c4f6966",
  }, {
    chart: "#cba6f7", background: "#1e1e2e", surface: "#181825", elevated: "#313244", text: "#cdd6f4",
    subtle: "#bac2de", accentText: "#11111b", highlight: "#f9e2af",
    bookCover: "#45475a", bookCoverText: "#cdd6f4",
    selection: "#45475a", danger: "#f38ba8", border: "#585b70", shadow: "#000000a8",
  }, [["red", "Red", "#d20f39", "#f38ba8"], ["orange", "Peach", "#b84201", "#fab387"], ["gold", "Yellow", "#975e15", "#f9e2af"], ["green", "Green", "#317821", "#a6e3a1"], ["blue", "Blue", "#145ff5", "#89b4fa"], ["purple", "Mauve", "#8839ef", "#cba6f7"], ["pink", "Pink", "#c21b97", "#f5c2e7"]]),
  theme("rose-pine", "Rosé Pine", {
    chart: "#907aa9", background: "#faf4ed", surface: "#fffaf3", elevated: "#f2e9e1", text: "#464261",
    subtle: "#625e7a", accentText: "#ffffff", highlight: "#ea9d34", bookCover: "#cecacd", bookCoverText: "#464261",
    selection: "#dfdad9", danger: "#9f4965", border: "#b8b3c2", shadow: "#46426166",
  }, {
    chart: "#c4a7e7", background: "#191724", surface: "#1f1d2e", elevated: "#26233a", text: "#e0def4",
    subtle: "#aaa6c2", accentText: "#191724", highlight: "#f6c177",
    bookCover: "#524f67", bookCoverText: "#e0def4", selection: "#403d52", danger: "#eb6f92",
    border: "#524f67", shadow: "#000000a8",
  }, [["red", "Love", "#a95069", "#eb6f92"], ["gold", "Gold", "#a06110", "#f6c177"], ["green", "Pine", "#286983", "#3d8caf"], ["blue", "Foam", "#42767c", "#9ccfd8"], ["purple", "Iris", "#7c6398", "#c4a7e7"]]),
  theme("tokyo-night", "Tokyo Night", {
    chart: "#7847bd", background: "#e6e7ed", surface: "#dfe0e7", elevated: "#d5d6df", text: "#343b58",
    subtle: "#515568", accentText: "#ffffff", highlight: "#8f5e15", bookCover: "#b7bbcf", bookCoverText: "#343b58",
    selection: "#c4c8da", danger: "#8c4351", border: "#a8aec4", shadow: "#343b5866",
  }, {
    chart: "#bb9af7", background: "#1a1b26", surface: "#24283b", elevated: "#292e42", text: "#c0caf5",
    subtle: "#a9b1d6", accentText: "#16161e", highlight: "#e0af68",
    bookCover: "#414868", bookCoverText: "#c0caf5",
    selection: "#414868", danger: "#f7768e", border: "#565f89", shadow: "#000000b0",
  }, [["red", "Red", "#cf0a43", "#f7768e"], ["orange", "Orange", "#9d5200", "#ff9e64"], ["gold", "Yellow", "#7e6238", "#e0af68"], ["green", "Green", "#536e36", "#9ece6a"], ["blue", "Blue", "#1664cf", "#7aa2f7"], ["purple", "Magenta", "#8030ed", "#bb9af7"]]),
  theme("nord", "Nord", {
    chart: "#8a5a82", background: "#eceff4", surface: "#e5e9f0", elevated: "#d8dee9", text: "#2e3440",
    subtle: "#4c566a", accentText: "#ffffff", highlight: "#b06f00", bookCover: "#c5cdd9", bookCoverText: "#2e3440",
    selection: "#c8d0dc", danger: "#a9444e", border: "#9aa6b8", shadow: "#2e344066",
  }, {
    chart: "#b48ead", background: "#2e3440", surface: "#3b4252", elevated: "#434c5e", text: "#eceff4",
    subtle: "#d8dee9", accentText: "#202631", highlight: "#ebcb8b",
    bookCover: "#4c566a", bookCoverText: "#eceff4",
    selection: "#4c566a", danger: "#ea98a0", border: "#5f6b7d", shadow: "#000000a8",
  }, [["red", "Aurora red", "#b04851", "#d18b94"], ["orange", "Aurora orange", "#a65737", "#d38d78"], ["gold", "Aurora yellow", "#8d6517", "#ebcb8b"], ["green", "Aurora green", "#5d7140", "#a3be8c"], ["blue", "Frost", "#4d6d95", "#88c0d0"], ["purple", "Aurora purple", "#8b5d84", "#b894b1"]]),
]);

const THEME_IDS = new Set(BUILT_IN_THEMES.map(({ id }) => id));
const APPEARANCE_MODES = new Set<AppearanceMode>(["light", "dark", "system"]);
const ARTWORK_STRENGTHS = new Set<ArtworkStrength>(["subtle", "immersive"]);
/** Quiet enough for long sessions; Immersive is the reader's choice. */
export const DEFAULT_ARTWORK: ArtworkStrength = "subtle";
const THEME_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OPAQUE_COLOR = /^#[0-9a-f]{6}$/;
const ALPHA_COLOR = /^#[0-9a-f]{8}$/;
const ALPHA_ROLES = new Set<keyof ThemeTokens>(["highlighterWash", "hairline", "edge", "drop"]);
export const THEME_TOKEN_KEYS = Object.freeze([
  "paper", "dot", "ink", "pencil", "pen", "highlighter", "highlighterWash", "ruled", "ruledLine",
  "kraft", "kraftInk", "stamp", "hairline", "edge", "drop", "muted", "border", "controlBorder",
] as const satisfies readonly (keyof ThemeTokens)[]);
/** Roles a theme may leave out; each has a documented fallback. */
export const OPTIONAL_THEME_TOKEN_KEYS = Object.freeze(["chart"] as const satisfies readonly (keyof ThemeTokens)[]);
const TOKEN_KEY_SET: ReadonlySet<string> = new Set([...THEME_TOKEN_KEYS, ...OPTIONAL_THEME_TOKEN_KEYS]);

/** Accent ids any built-in theme offers, plus "default" for the theme's own pen. */
const ACCENT_IDS: ReadonlySet<string> = new Set(["default", ...BUILT_IN_THEMES.flatMap((definition) => definition.accents?.map(({ id }) => id) ?? [])]);

export function validateAppearanceSettings(value: unknown, availableThemeIds: ReadonlySet<string> = THEME_IDS): AppearanceSettingsInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Appearance settings are invalid");
  const input = value as Record<string, unknown>;
  if (typeof input.themeId !== "string" || !availableThemeIds.has(input.themeId)) throw new Error("Theme is unavailable");
  if (typeof input.mode !== "string" || !APPEARANCE_MODES.has(input.mode as AppearanceMode)) throw new Error("Appearance mode is invalid");
  if (input.artwork !== undefined && !ARTWORK_STRENGTHS.has(input.artwork as ArtworkStrength)) throw new Error("Artwork setting is invalid");
  if (input.accent !== undefined && (typeof input.accent !== "string" || !ACCENT_IDS.has(input.accent))) throw new Error("Accent setting is invalid");
  if (input.frosted !== undefined && typeof input.frosted !== "boolean") throw new Error("Frosted setting is invalid");
  if (input.reduceMotion !== undefined && typeof input.reduceMotion !== "boolean") throw new Error("Reduce motion setting is invalid");
  if (Object.keys(input).some((key) => !["themeId", "mode", "artwork", "accent", "frosted", "reduceMotion"].includes(key))) throw new Error("Appearance settings contain unknown fields");
  return {
    themeId: input.themeId, mode: input.mode as AppearanceMode,
    ...(input.artwork !== undefined ? { artwork: input.artwork as ArtworkStrength } : {}),
    ...(input.accent !== undefined ? { accent: input.accent as string } : {}),
    ...(input.frosted !== undefined ? { frosted: input.frosted } : {}),
    ...(input.reduceMotion !== undefined ? { reduceMotion: input.reduceMotion } : {}),
  };
}

export function appearanceConfiguration(
  settings?: Partial<AppearanceSettingsInput>,
  problem?: string,
  customThemes: readonly ThemeDefinition[] = [],
  overrides: ThemeOverrides = {},
): AppearanceConfiguration {
  const themes = applyThemeOverrides([...BUILT_IN_THEMES, ...customThemes], overrides);
  const availableThemeIds = new Set(themes.map(({ id }) => id));
  const themeId = typeof settings?.themeId === "string" && availableThemeIds.has(settings.themeId) ? settings.themeId : DEFAULT_THEME_ID;
  const mode = typeof settings?.mode === "string" && APPEARANCE_MODES.has(settings.mode) ? settings.mode : DEFAULT_APPEARANCE_MODE;
  const artwork = settings?.artwork !== undefined && ARTWORK_STRENGTHS.has(settings.artwork) ? settings.artwork : DEFAULT_ARTWORK;
  const accent = typeof settings?.accent === "string" && settings.accent !== "default" && ACCENT_IDS.has(settings.accent) ? settings.accent : undefined;
  const frosted = settings?.frosted !== false;
  const reduceMotion = settings?.reduceMotion === true;
  return { themeId, mode, artwork, ...(accent ? { accent } : {}), frosted, reduceMotion, themes, ...(problem ? { problem } : {}) };
}

/**
 * The theme's tokens in one mode with the chosen accent as its pen. A theme
 * that does not offer that accent (a custom theme, or one without it) keeps
 * its own.
 */
export function accentedTokens(definition: ThemeDefinition, mode: "light" | "dark", accent?: string): ThemeTokens {
  const choice = accent ? definition.accents?.find(({ id }) => id === accent) : undefined;
  if (!choice) return definition[mode];
  const tokens = definition[mode];
  // A theme whose marks are its pen (Leaflogue) keeps them in the chosen accent too.
  return { ...tokens, pen: choice[mode], ...(tokens.chart === tokens.pen ? { chart: choice[mode] } : {}) };
}

/** The accents a theme offers, its own first. Custom themes offer none. */
export function themeAccents(definition: ThemeDefinition | undefined): readonly ThemeAccent[] {
  return definition?.accents ?? [];
}

export function parseThemeManifest(value: unknown): ThemeDefinition {
  const manifest = record(value, "Theme manifest");
  exactKeys(manifest, ["version", "id", "name", "light", "dark"], "Theme manifest");
  if (manifest.version !== 1) throw new Error("Theme manifest version is not supported");
  if (typeof manifest.id !== "string" || !THEME_ID.test(manifest.id) || THEME_IDS.has(manifest.id)) {
    throw new Error("Custom theme ID is invalid or reserved");
  }
  if (typeof manifest.name !== "string" || !manifest.name.trim() || manifest.name.length > 80 || hasControlCharacter(manifest.name)) {
    throw new Error("Custom theme name is invalid");
  }
  const definition = Object.freeze({
    id: manifest.id,
    name: manifest.name.trim(),
    light: Object.freeze(parseTokens(manifest.light, "light")),
    dark: Object.freeze(parseTokens(manifest.dark, "dark")),
  });
  validateThemeContrast(definition);
  return definition;
}

export interface ThemeManifest {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly light: ThemeTokens;
  readonly dark: ThemeTokens;
}

/**
 * A portable manifest for a theme as it is currently rendered, overrides
 * included. Built-in IDs are reserved, so a built-in is exported as an
 * editable copy with its own ID that can be imported again.
 */
export function exportableThemeManifest(theme: ThemeDefinition): ThemeManifest {
  const builtIn = THEME_IDS.has(theme.id);
  const manifest: ThemeManifest = {
    version: 1,
    id: builtIn ? `${theme.id}-custom` : theme.id,
    name: builtIn ? `${theme.name} custom`.slice(0, 80) : theme.name,
    light: { ...theme.light },
    dark: { ...theme.dark },
  };
  parseThemeManifest(manifest);
  return manifest;
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.codePointAt(0)!;
    return code <= 31 || code === 127;
  });
}

function parseTokens(value: unknown, variant: string): ThemeTokens {
  const input = record(value, `Theme ${variant} tokens`);
  const optional = OPTIONAL_THEME_TOKEN_KEYS.filter((key) => key in input);
  exactKeys(input, [...THEME_TOKEN_KEYS, ...optional], `Theme ${variant} tokens`);
  return parseTokenSubset(input, variant) as ThemeTokens;
}

/** The one role allowlist and colour grammar shared by manifests and overrides. */
function parseTokenSubset(input: Record<string, unknown>, variant: string): Partial<ThemeTokens> {
  const result: Partial<Record<keyof ThemeTokens, string>> = {};
  for (const [key, color] of Object.entries(input)) {
    if (!TOKEN_KEY_SET.has(key)) throw new Error(`Theme ${variant} token ${key} is not a semantic role`);
    const role = key as keyof ThemeTokens;
    if (typeof color !== "string" || (!OPAQUE_COLOR.test(color) && !(ALPHA_ROLES.has(role) && ALPHA_COLOR.test(color)))) {
      throw new Error(`Theme ${variant} token ${key} must be a lowercase hex color`);
    }
    result[role] = color;
  }
  return result;
}

export interface ThemeOverride {
  readonly light?: Partial<ThemeTokens>;
  readonly dark?: Partial<ThemeTokens>;
}

/** Config-only token overrides, keyed by the theme they adjust. */
export type ThemeOverrides = Readonly<Record<string, ThemeOverride>>;

const MAX_OVERRIDDEN_THEMES = 16;

export function parseThemeOverrides(value: unknown): ThemeOverrides {
  const input = record(value, "Theme overrides");
  const entries = Object.entries(input);
  if (entries.length > MAX_OVERRIDDEN_THEMES) throw new Error("Theme overrides name too many themes");
  const result: Record<string, ThemeOverride> = {};
  for (const [themeId, override] of entries) {
    if (!THEME_ID.test(themeId)) throw new Error("Theme override ID is invalid");
    const variants = record(override, `Theme ${themeId} overrides`);
    if (Object.keys(variants).some((key) => key !== "light" && key !== "dark")) {
      throw new Error(`Theme ${themeId} overrides have unknown fields`);
    }
    result[themeId] = Object.freeze({
      ...(variants.light !== undefined ? { light: Object.freeze(parseTokenSubset(record(variants.light, `Theme ${themeId} light overrides`), `${themeId} light`)) } : {}),
      ...(variants.dark !== undefined ? { dark: Object.freeze(parseTokenSubset(record(variants.dark, `Theme ${themeId} dark overrides`), `${themeId} dark`)) } : {}),
    });
  }
  return Object.freeze(result);
}

/**
 * Apply validated overrides to their themes. Every overridden theme must still
 * pass the full contrast list; otherwise nothing is applied, so a theme is
 * never partially adjusted.
 */
export function applyThemeOverrides(themes: readonly ThemeDefinition[], overrides: ThemeOverrides): readonly ThemeDefinition[] {
  const known = new Set(themes.map(({ id }) => id));
  const unknown = Object.keys(overrides).find((id) => !known.has(id));
  if (unknown) throw new Error(`Theme overrides refer to unavailable theme ${unknown}`);
  return themes.map((theme) => {
    const override = overrides[theme.id];
    if (!override) return theme;
    const adjusted: ThemeDefinition = Object.freeze({
      ...theme,
      light: Object.freeze({ ...theme.light, ...override.light }),
      dark: Object.freeze({ ...theme.dark, ...override.dark }),
    });
    const [problem] = themeContrastProblems(adjusted);
    if (problem) throw new Error(`${problem} after overrides for ${theme.id}`);
    return adjusted;
  });
}

function validateThemeContrast(theme: ThemeDefinition): void {
  const [problem] = themeContrastProblems(theme);
  if (problem) throw new Error(problem);
}

/**
 * WCAG 2.2 AA pairs for every surface the desktop renders: 4.5:1 for text and
 * 3:1 for focus indicators, control boundaries, and meaningful icons. Built-in
 * and custom themes are held to the same list.
 */
export function themeContrastProblems(theme: ThemeDefinition): readonly string[] {
  const problems: string[] = [];
  for (const [mode, variant] of [["light", theme.light], ["dark", theme.dark]] as const) {
    const selection = opaqueOver(variant.highlighterWash, variant.paper);
    const requirements = [
      [variant.ink, variant.paper, 4.5, "body text"],
      [variant.pencil, variant.paper, 4.5, "muted text"],
      [variant.kraftInk, variant.kraft, 4.5, "placeholder-cover text"],
      [variant.stamp, variant.paper, 4.5, "danger text"],
      [variant.controlBorder, variant.paper, 3, "control boundary"],
      [variant.controlBorder, variant.ruled, 3, "control boundary on fields"],
      [variant.pen, variant.paper, 3, "focus indicator"],
      [variant.pen, variant.ruled, 3, "focus indicator on fields"],
      [variant.ink, selection, 4.5, "selected text"],
      [variant.paper, variant.ink, 4.5, "primary button text"],
      [variant.ink, variant.ruled, 4.5, "text on ruled paper"],
      [variant.pencil, variant.ruled, 4.5, "muted text on ruled paper"],
      [variant.stamp, variant.ruled, 4.5, "danger text on ruled paper"],
      [variant.ink, variant.muted, 4.5, "navigation text"],
      [variant.pencil, variant.muted, 4.5, "muted navigation text"],
      [variant.pen, variant.muted, 3, "focus indicator on navigation"],
      [variant.stamp, variant.muted, 3, "danger icon on hover"],
      ...(variant.chart ? [
        [variant.chart, variant.paper, 3, "chart marks"],
        [variant.chart, variant.ruled, 3, "chart marks on panels"],
      ] as const : []),
    ] as const;
    for (const [foreground, background, minimum, label] of requirements) {
      if (contrast(foreground, background) < minimum) {
        problems.push(`Theme ${mode} ${label} contrast is too low`);
      }
    }
  }
  return problems;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const expected = new Set(keys);
  if (Object.keys(value).length !== keys.length || Object.keys(value).some((key) => !expected.has(key))) {
    throw new Error(`${label} has missing or unknown fields`);
  }
}

function contrast(first: string, second: string): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function opaqueOver(foreground: string, background: string): string {
  if (foreground.length !== 9) return foreground;
  const alpha = Number.parseInt(foreground.slice(7, 9), 16) / 255;
  const channels = [1, 3, 5].map((offset) => Math.round(
    Number.parseInt(foreground.slice(offset, offset + 2), 16) * alpha
    + Number.parseInt(background.slice(offset, offset + 2), 16) * (1 - alpha),
  ));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}
