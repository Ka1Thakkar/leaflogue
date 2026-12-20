/**
 * Accent colours as text, only where the theme makes them readable. Themes
 * guarantee ink, pencil, and stamp as text; their accents (pen, highlighter,
 * chart) are only guaranteed as marks. So each accent is offered as a text
 * colour when it clears WCAG on both the page and a panel (3:1 for large
 * figures, 4.5:1 for small labels). An accent that does not is shaded, a step
 * at a time, until it does: bright gold on cream paper becomes dark amber
 * rather than disappearing into plain text.
 */
export interface ToneInputs {
  readonly paper: string;
  readonly ruled: string;
  readonly ink: string;
  readonly pen: string;
  readonly highlighter: string;
  readonly stamp: string;
  readonly chart?: string;
  /** The placeholder cover's colour; games take theirs from it. */
  readonly kraft?: string;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

export function contrastRatio(first: string, second: string): number {
  const a = luminance(first.slice(0, 7));
  const b = luminance(second.slice(0, 7));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness];
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  const hue = max === r ? ((g - b) / delta + (g < b ? 6 : 0)) : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [hue * 60, saturation, lightness];
}

function fromHsl(hue: number, saturation: number, lightness: number): string {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - chroma / 2;
  const [r, g, b] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x]
    : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return `#${[r, g, b].map((channel) => Math.round((channel + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The same colour, darker on a light page or lighter on a dark one, keeping
 * its hue and saturation. Yellows lean toward amber as they darken, the way
 * printed gold does, instead of turning olive.
 */
function shade(color: string, step: number, darken: boolean): string {
  const [hue, saturation, lightness] = toHsl(color);
  const amberHue = darken && hue > 38 && hue < 70 ? hue - Math.min(hue - 38, step * 40) : hue;
  return fromHsl(amberHue, saturation, Math.min(1, Math.max(0, lightness + (darken ? -step : step))));
}

/** An accent shaded, a step at a time, until it clears `minimum` on both the page and a panel; ink if none does. */
function readableOn(tokens: ToneInputs): (color: string, minimum: number) => string {
  const passes = (color: string, minimum: number) =>
    contrastRatio(color, tokens.paper) >= minimum && contrastRatio(color, tokens.ruled) >= minimum;
  const darken = contrastRatio(tokens.paper, "#000000") > contrastRatio(tokens.paper, "#ffffff");
  return (color, minimum) => {
    for (let step = 0; step <= 0.6; step += 0.02) {
      const candidate = shade(color.slice(0, 7), step, darken);
      if (passes(candidate, minimum)) return candidate;
    }
    return tokens.ink;
  };
}

/** CSS custom properties for `ui.css`'s accent tones, from the active theme variant. */
export function toneProperties(tokens: ToneInputs): Record<string, string> {
  const chart = tokens.chart ?? tokens.pen;
  const readable = readableOn(tokens);
  const properties: Record<string, string> = { "--chart": chart };
  for (const [name, color] of [["chart", chart], ["mark", tokens.highlighter], ["good", tokens.pen], ["danger", tokens.stamp]] as const) {
    properties[`--ui-tone-${name}`] = readable(color, 3);
    properties[`--ui-tone-${name}-text`] = readable(color, 4.5);
  }
  for (const [medium, color] of Object.entries(mediumTones(tokens))) properties[`--medium-${medium}`] = color;
  return properties;
}

/** The media Statistics colours, in the order their colours are chosen. */
export const MEDIUM_TONES = ["book", "film", "show", "music", "game"] as const;
export type MediumTone = (typeof MEDIUM_TONES)[number];

/** CIE L*a*b* under D65, for telling colours apart the way eyes do. */
function lab(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) as [number, number, number];
  const xyz = [
    (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883,
  ].map((value) => value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116) as [number, number, number];
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}

/** How far apart two colours look (CIE76); about 2 is barely noticeable, 20 is plainly different. */
export function colourDistance(first: string, second: string): number {
  const [a, b] = [lab(first.slice(0, 7)), lab(second.slice(0, 7))];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Medium colours this far apart stay apart in a stacked bar and a legend. */
export const MEDIUM_DISTANCE = 20;

/* Machado, Oliveira and Fernandes (2009), full severity, on linear RGB. */
const PROTAN = [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]] as const;
const DEUTAN = [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]] as const;

/** A colour as a reader with red-blind or green-blind sight sees it. */
function simulate(hex: string, matrix: typeof PROTAN | typeof DEUTAN): string {
  const linear = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return `#${matrix.map((row) => {
    const value = Math.min(1, Math.max(0, row[0] * linear[0]! + row[1] * linear[1]! + row[2] * linear[2]!));
    const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(encoded * 255).toString(16).padStart(2, "0");
  }).join("")}`;
}

/** How far apart two colours look to a red-blind or green-blind reader: the nearer of the two. */
export function colourBlindDistance(first: string, second: string): number {
  return Math.min(...[PROTAN, DEUTAN].map((matrix) => colourDistance(simulate(first.slice(0, 7), matrix), simulate(second.slice(0, 7), matrix))));
}

/** Medium colours this far apart still part for red- and green-blind readers; legends name them too. */
export const MEDIUM_COLOUR_BLIND_DISTANCE = 10;

/**
 * One mark colour per medium, drawn from the theme's own materials so every
 * theme drives them: books in its pen, films in its stamp, games in its kraft,
 * and shows and music a turn of the pen's hue either way (towards violet and
 * green). Each is shaded until it clears 3:1 on the page and a panel, then
 * turned around the colour wheel, and lightened or darkened, until it stands
 * apart from the ones before it for every reader, red- and green-blind ones
 * included. Where nothing clears both, the one that stands furthest apart wins.
 * They mark bars, dots and meters; text stays in ink.
 */
export function mediumTones(tokens: ToneInputs): Record<MediumTone, string> {
  const readable = readableOn(tokens);
  const pen = tokens.pen.slice(0, 7);
  const [hue, saturation, lightness] = toHsl(pen);
  // A greyish pen still gives shows and music a colour of their own.
  const turned = (degrees: number) => fromHsl((hue + degrees + 360) % 360, Math.max(saturation, 0.45), lightness);
  const seeds: Record<MediumTone, string> = {
    book: pen,
    film: tokens.stamp.slice(0, 7),
    show: turned(60),
    music: turned(-60),
    game: (tokens.kraft ?? tokens.highlighter).slice(0, 7),
  };
  const chosen: Partial<Record<MediumTone, string>> = {};
  // How far short of both distances a colour falls; 0 means it clears them.
  const shortfall = (colour: string) => Object.values(chosen).reduce((worst, other) => Math.max(worst,
    MEDIUM_DISTANCE - colourDistance(colour, other), MEDIUM_COLOUR_BLIND_DISTANCE - colourBlindDistance(colour, other)), 0);
  for (const medium of MEDIUM_TONES) {
    const [seedHue, seedSaturation, seedLightness] = toHsl(seeds[medium]);
    let best = readable(seeds[medium], 3);
    // The seed first, then a turn of the wheel at a time; lighter or darker only when no turn will do.
    search: for (const lift of [0, 0.12, -0.12, 0.24, -0.24]) {
      for (let turn = 0; turn < 12; turn += 1) {
        if (shortfall(best) === 0) break search;
        const candidate = readable(fromHsl((seedHue + turn * 30) % 360, turn === 0 ? seedSaturation : Math.max(seedSaturation, 0.45), Math.min(0.95, Math.max(0.05, seedLightness + lift))), 3);
        if (shortfall(candidate) < shortfall(best)) best = candidate;
      }
    }
    chosen[medium] = best;
  }
  return chosen as Record<MediumTone, string>;
}
