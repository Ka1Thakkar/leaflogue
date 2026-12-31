import { nativeImage } from "electron";
import { ACCENT_SAMPLE_SIZE, accentFromBitmap } from "./cover-accent";
import type { InspectedCover } from "./cover-cache";
import { fitCover, isOpaque, isTurned, worthShrinking } from "./cover-size";

/** A cover's accent and, when it is larger than any page shows it, a smaller copy. */
export function inspectCover(bytes: Uint8Array): InspectedCover {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (image.isEmpty()) throw new Error("Cover image could not be decoded");
  const accent = accentFromBitmap(image.resize({ width: ACCENT_SAMPLE_SIZE, height: ACCENT_SAMPLE_SIZE, quality: "good" }).toBitmap());
  return { ...(accent ? { accent } : {}), ...smallerCopy(image, bytes) };
}

function smallerCopy(image: Electron.NativeImage, bytes: Uint8Array): InspectedCover {
  const size = image.getSize();
  // A page turns such a photo upright from a note in the file, which a copy would lose.
  if (!worthShrinking(size, bytes.byteLength) || isTurned(bytes)) return {};
  const fitted = image.resize({ ...fitCover(size), quality: "best" });
  // JPEG has no transparency, so a cover that uses it stays a PNG.
  const smaller = isOpaque(fitted.toBitmap()) ? { bytes: fitted.toJPEG(85), contentType: "image/jpeg" } : { bytes: fitted.toPNG(), contentType: "image/png" };
  return smaller.bytes.byteLength > 0 && smaller.bytes.byteLength < bytes.byteLength ? { smaller } : {};
}
