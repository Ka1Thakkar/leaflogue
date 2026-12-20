import { describe, expect, it } from "vitest";
import { accentFromBitmap } from "./cover-accent";

/** BGRA pixels, as Electron's bitmaps store them. */
const bitmap = (...pixels: readonly (readonly [number, number, number, number])[]) =>
  Uint8Array.from(pixels.flatMap(([r, g, b, a]) => [b, g, r, a]));

describe("accentFromBitmap", () => {
  it("takes the colour of the colourful pixels and ignores grey, dark, light and transparent ones", () => {
    expect(accentFromBitmap(bitmap(
      [40, 80, 200, 255],
      [128, 128, 128, 255],
      [5, 5, 10, 255],
      [250, 250, 245, 255],
      [255, 0, 0, 0],
    ))).toBe("rgb(40 80 200)");
  });

  it("leaves a cover with nothing colourful to the theme", () => {
    expect(accentFromBitmap(bitmap([128, 128, 128, 255], [20, 20, 20, 255]))).toBeUndefined();
  });
});
