/**
 * The colour a cover lends the page around it: a weighted average of its
 * colourful pixels, from a small BGRA bitmap (what Electron's
 * `nativeImage.toBitmap()` gives). Grey, very dark, very light and
 * transparent pixels are left out, so a cover with nothing colourful enough
 * returns undefined and the theme's placeholder-cover colour stays in charge.
 */
export function accentFromBitmap(bitmap: Uint8Array): string | undefined {
  let red = 0;
  let green = 0;
  let blue = 0;
  let weight = 0;
  for (let index = 0; index + 3 < bitmap.length; index += 4) {
    const b = bitmap[index] ?? 0;
    const g = bitmap[index + 1] ?? 0;
    const r = bitmap[index + 2] ?? 0;
    const alpha = bitmap[index + 3] ?? 0;
    const maximum = Math.max(r, g, b);
    const minimum = Math.min(r, g, b);
    const lightness = (maximum + minimum) / 510;
    const saturation = maximum === 0 ? 0 : (maximum - minimum) / maximum;
    if (alpha < 128 || saturation < 0.16 || lightness < 0.12 || lightness > 0.88) continue;
    const pixelWeight = saturation * (0.8 + Math.abs(lightness - 0.5));
    red += r * pixelWeight;
    green += g * pixelWeight;
    blue += b * pixelWeight;
    weight += pixelWeight;
  }
  if (weight === 0) return undefined;
  return `rgb(${Math.round(red / weight)} ${Math.round(green / weight)} ${Math.round(blue / weight)})`;
}

/** The bitmap size an accent is measured at: enough to find the colour, cheap to scan. */
export const ACCENT_SAMPLE_SIZE = 32;
