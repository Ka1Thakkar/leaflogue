/**
 * How large a cover is worth keeping. The widest a page shows one is 300
 * points, an episode's still, so this is sharp at three pixels to a point.
 */
const MAX_COVER_EDGE = 900;
/** A cover that fits already is left alone unless its file is heavier than this. */
const HEAVY_COVER_BYTES = 256 * 1024;

interface Size { readonly width: number; readonly height: number }

export function worthShrinking({ width, height }: Size, byteLength: number): boolean {
  return Math.max(width, height) > MAX_COVER_EDGE || byteLength > HEAVY_COVER_BYTES;
}

/** The size to keep: the same shape with its longer edge at most `MAX_COVER_EDGE`, never enlarged. */
export function fitCover({ width, height }: Size): Size {
  const scale = Math.min(1, MAX_COVER_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Whether every pixel of a BGRA bitmap is solid. */
export function isOpaque(bitmap: Uint8Array): boolean {
  for (let index = 3; index < bitmap.length; index += 4) if (bitmap[index] !== 255) return false;
  return true;
}
