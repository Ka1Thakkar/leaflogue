import { describe, expect, it } from "vitest";
import { fitCover, isOpaque, worthShrinking } from "./cover-size";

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

  it("tells a solid image from one with transparency", () => {
    expect(isOpaque(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]))).toBe(true);
    expect(isOpaque(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 254]))).toBe(false);
  });
});
