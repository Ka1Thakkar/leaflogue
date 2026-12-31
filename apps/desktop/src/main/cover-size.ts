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

/**
 * Whether a JPEG says it must be turned or mirrored to be seen upright, as a
 * phone's photos do: the orientation tag (0x0112) in its Exif header is set to
 * something other than 1.
 */
export function isTurned(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return false;
  // Each header segment is a marker, then a length that counts itself.
  for (let at = 2; at + 4 <= bytes.length;) {
    const marker = view.getUint16(at);
    if (marker < 0xffe0 && marker !== 0xffdb && marker !== 0xffc4) return false;
    const end = at + 2 + view.getUint16(at + 2);
    const tiff = at + 10;
    if (marker === 0xffe1 && end <= bytes.length && tiff + 8 <= end && view.getUint32(at + 4) === 0x45786966) {
      const little = view.getUint16(tiff) === 0x4949;
      const directory = tiff + view.getUint32(tiff + 4, little);
      if (directory + 2 > end) return false;
      const entries = view.getUint16(directory, little);
      for (let entry = directory + 2; entry + 12 <= Math.min(end, directory + 2 + entries * 12); entry += 12) {
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) !== 1;
      }
      return false;
    }
    at = end;
  }
  return false;
}

/** Whether every pixel of a BGRA bitmap is solid. */
export function isOpaque(bitmap: Uint8Array): boolean {
  for (let index = 3; index < bitmap.length; index += 4) if (bitmap[index] !== 255) return false;
  return true;
}
