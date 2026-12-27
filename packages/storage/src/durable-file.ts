import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, linkSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Creates a private file that is either complete and on disk, or not there at
 * all: a power cut or a full disk never leaves it empty. Fails if the file
 * already exists.
 *
 * The text goes in as bytes because `writeFileSync` ignores `flush` for a
 * string with an explicit UTF-8 encoding.
 */
export function createDurableFile(path: string, text: string): void {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporaryPath, Buffer.from(text, "utf8"), { flag: "wx", mode: 0o600, flush: true });
    moveWithoutReplacing(temporaryPath, path);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
  syncDirectory(dirname(path));
}

/** Unlike a rename, a hard link fails when another process created the file first. */
function moveWithoutReplacing(from: string, to: string): void {
  try {
    linkSync(from, to);
  } catch (error) {
    // Some filesystems, such as exFAT, have no hard links. `existsSync` alone
    // would miss a broken symbolic link, which a rename would replace.
    if ((error as NodeJS.ErrnoException).code === "EEXIST" || existsSync(to)) throw error;
    renameSync(from, to);
  }
}

/** Makes a file's contents survive a power cut, however they were written. */
export function syncFile(path: string): void {
  // Windows requires a writable handle for FlushFileBuffers/fsync.
  const descriptor = openSync(path, "r+");
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/** Makes files created, renamed or removed in a folder survive a power cut. */
export function syncDirectory(path: string): void {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(path, "r");
    fsyncSync(descriptor);
  } catch {
    // Directory fsync is unavailable on some supported filesystems/platforms.
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}
