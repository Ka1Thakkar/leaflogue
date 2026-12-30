import { describe, expect, it } from "vitest";
import { fitCover, isOpaque, isTurned, worthShrinking } from "./cover-size";

describe("cover size", () => {
  it("keeps a cover's shape and never enlarges it", () => {
    expect(fitCover({ width: 2000, height: 3000 })).toEqual({ width: 600, height: 900 });
    expect(fitCover({ width: 1920, height: 1080 })).toEqual({ width: 900, height: 506 });
    expect(fitCover({ width: 300, height: 450 })).toEqual({ width: 300, height: 450 });
    expect(fitCover({ width: 4000, height: 1 })).toEqual({ width: 900, height: 1 });
  });

  it("leaves a cover alone when it is already small enough", () => {
    expect(worthShrinking({ width: 600, height: 900 }, 90_000)).toBe(false);
    expect(worthShrinking({ width: 600, height: 901 }, 90_000)).toBe(true);
    expect(worthShrinking({ width: 600, height: 900 }, 900_000)).toBe(true);
  });

  it("notices a photo that has to be turned upright", () => {
    const photo = (orientation: number, little: boolean) => {
      const number = (value: number, size: 2 | 4) => {
        const bytes = Array.from({ length: size }, (_, index) => (value >>> (8 * (size - 1 - index))) & 0xff);
        return little ? bytes.reverse() : bytes;
      };
      const tiff = [
        ...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...number(42, 2), ...number(8, 4),
        // Two tags: the picture's width, then its orientation.
        ...number(2, 2),
        ...number(0x0100, 2), ...number(3, 2), ...number(1, 4), ...number(640, 2), 0, 0,
        ...number(0x0112, 2), ...number(3, 2), ...number(1, 4), ...number(orientation, 2), 0, 0,
      ];
      const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
      return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xe1, 0, exif.length + 2, ...exif, 0xff, 0xda]);
    };
    for (const little of [true, false]) {
      expect(isTurned(photo(6, little))).toBe(true);
      expect(isTurned(photo(1, little))).toBe(false);
      // Cut off anywhere, it is still only read as far as it goes.
      const whole = photo(6, little);
      for (let length = 0; length < whole.length; length += 1) expect(() => isTurned(whole.slice(0, length))).not.toThrow();
    }
    expect(isTurned(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 1, 0xff, 0xda]))).toBe(false);
    expect(isTurned(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(false);
  });

  it("tells a solid image from one with transparency", () => {
    expect(isOpaque(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]))).toBe(true);
    expect(isOpaque(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 254]))).toBe(false);
  });
});
