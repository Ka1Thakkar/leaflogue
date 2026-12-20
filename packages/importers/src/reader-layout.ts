import type { ConnectedReader } from "@leaflogue/contracts";

/**
 * Where each e-reader keeps its highlights when it is mounted as a drive, and
 * what on the drive tells one reader apart from another. Shared by the desktop,
 * which looks at mounted volumes, and the web app, which looks inside a folder
 * the reader chose; neither ever writes to the device.
 */

export type ReaderKind = ConnectedReader["kind"];

/** The annotations file each reader writes, relative to the drive. */
export const READER_FILES: readonly { readonly kind: Exclude<ReaderKind, "koreader" | "boox">; readonly parts: readonly string[] }[] = [
  { kind: "kobo", parts: [".kobo", "KoboReader.sqlite"] },
  { kind: "kindle", parts: ["documents", "My Clippings.txt"] },
  { kind: "pocketbook", parts: ["system", "config", "books.db"] },
  { kind: "pocketbook", parts: ["system", "profiles", "default", "config", "books.db"] },
  { kind: "tolino", parts: ["notes.txt"] },
];

/** Folders where NeoReader on a Boox saves exported highlights. */
export const BOOX_FOLDERS: readonly (readonly string[])[] = [["note"], ["Note"], ["Notes"]];

/** Where KOReader installs itself on Kobo, Kindle, and PocketBook. */
export const KOREADER_FOLDERS: readonly (readonly string[])[] = [[".adds", "koreader"], ["koreader"], ["applications", "koreader"]];

/** A Kobo's own record of itself; KOReader on a Kobo shares it. */
export const KOBO_VERSION_FILE: readonly string[] = [".kobo", "version"];

/** The most of the version file worth reading; the real one is one short line. */
export const KOBO_VERSION_MAX_BYTES = 4 * 1024;

/**
 * The serial number at the start of a Kobo's `.kobo/version`, e.g.
 * "N418xxxxxxxxx,4.1.15,4.38.21908,…". Anything that does not look like one
 * is ignored, so a stray file cannot pose as a device.
 */
export function koboSerial(version: string): string | undefined {
  const serial = version.split(",", 1)[0]?.trim() ?? "";
  return /^[A-Za-z0-9]{6,32}$/u.test(serial) ? serial.toLocaleUpperCase("en") : undefined;
}
