import { HIGHLIGHT_COLOURS, type AppearanceConfiguration, type ThemeTokens } from "@leaflogue/contracts";
import { accentedTokens } from "@leaflogue/appearance";
import { contrastRatio, toneProperties } from "@leaflogue/ui";

type RequiredToken = Exclude<keyof ThemeTokens, "chart">;

const TOKEN_PROPERTIES: Readonly<Record<RequiredToken, string>> = {
  paper: "--paper",
  dot: "--dot",
  ink: "--ink",
  pencil: "--pencil",
  pen: "--pen",
  highlighter: "--highlighter",
  highlighterWash: "--highlighter-wash",
  ruled: "--ruled",
  ruledLine: "--ruled-line",
  kraft: "--kraft",
  kraftInk: "--kraft-ink",
  stamp: "--stamp",
  hairline: "--hairline",
  edge: "--edge",
  drop: "--drop",
  muted: "--muted",
  border: "--border",
  controlBorder: "--control-border",
};

let stopSystemListener: (() => void) | undefined;

export function applyAppearance(configuration: AppearanceConfiguration, systemDark: boolean): "light" | "dark" {
  const definition = configuration.themes.find(({ id }) => id === configuration.themeId) ?? configuration.themes[0];
  if (!definition) throw new Error("Leaflogue has no usable theme");
  const mode = configuration.mode === "system" ? (systemDark ? "dark" : "light") : configuration.mode;
  const root = document.documentElement;
  const values = accentedTokens(definition, mode, configuration.accent);
  for (const [token, property] of Object.entries(TOKEN_PROPERTIES) as [RequiredToken, string][]) {
    root.style.setProperty(property, values[token]);
  }
  // The chart colour (or pen) and each accent's readable text colour.
  for (const [property, value] of Object.entries(toneProperties(values))) root.style.setProperty(property, value);
  root.style.setProperty("--background", values.paper);
  root.style.setProperty("--foreground", values.ink);
  // Primary actions wear the accent, labelled in whichever of paper or ink reads better on it.
  root.style.setProperty("--primary", values.pen);
  root.style.setProperty("--primary-foreground", contrastRatio(values.paper, values.pen) >= contrastRatio(values.ink, values.pen) ? values.paper : values.ink);
  root.style.setProperty("--muted-foreground", values.pencil);
  root.style.setProperty("--accent", values.pen);
  root.style.setProperty("--destructive", values.stamp);
  // The theme's own highlight colours; themes without them derive theirs from the page.
  for (const colour of HIGHLIGHT_COLOURS) {
    const own = definition.highlights?.[colour];
    for (const [suffix, value] of [["ink", own?.[mode].ink], ["fill", own?.[mode].fill], ["name", own?.name]] as const) {
      if (value) root.style.setProperty(`--highlight-${colour}-${suffix}`, value);
      else root.style.removeProperty(`--highlight-${colour}-${suffix}`);
    }
  }
  root.style.colorScheme = mode;
  root.dataset.theme = definition.id;
  root.dataset.appearance = mode;
  // How strongly a work's artwork colours the page (styles key off this).
  root.dataset.artwork = configuration.artwork;
  // Solid bars instead of frosted ones (styles key off this).
  if (configuration.frosted === false) root.dataset.frost = "off";
  else delete root.dataset.frost;
  // Leaflogue's own Reduce motion, on top of the system's (styles key off this).
  if (configuration.reduceMotion) root.dataset.motion = "reduced";
  else delete root.dataset.motion;
  return mode;
}

export function activateAppearance(configuration: AppearanceConfiguration): void {
  stopSystemListener?.();
  stopSystemListener = undefined;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  applyAppearance(configuration, media.matches);
  if (configuration.mode !== "system") return;
  const update = (event: MediaQueryListEvent) => applyAppearance(configuration, event.matches);
  media.addEventListener("change", update);
  stopSystemListener = () => media.removeEventListener("change", update);
}

/**
 * Apply the stored choice before the first paint, so a restart reopens in the
 * theme the reader left. A damaged or unreadable configuration is not worth a
 * blank window: the stylesheet's system-theme fallback is already in place.
 */
export async function activateStoredAppearance(read: () => Promise<AppearanceConfiguration>): Promise<void> {
  try {
    activateAppearance(await read());
  } catch {
    // CSS contains the Leaflogue system-theme fallback for damaged configuration.
  }
}
