import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { DetectedReader } from "./connected-readers";
import { BOOX_LIMITS } from "./reader-folders";

/**
 * Folders of Boox exports the reader asked Leaflogue to watch, such as one a
 * cloud service syncs NeoReader's exports into. Each shows up as a connected
 * Boox while the folder can be read, with a revision taken from its exports'
 * names, sizes and times, so a new or changed export is imported again once
 * approved. Only the folder's own `.txt` files are looked at; nothing is
 * written to it.
 */

export interface WatchedFolder {
  readonly id: string;
  /** The folder's real path. Kept in the main process. */
  readonly path: string;
  readonly label: string;
  readonly addedAt: number;
}

export const MAX_WATCHED_FOLDERS = 16;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_PATH_LENGTH = 4_096;

function isWatchedFolder(value: unknown): value is WatchedFolder {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && /^[0-9a-f]{32}$/u.test(item.id)
    && typeof item.path === "string" && item.path.length <= MAX_PATH_LENGTH && isAbsolute(item.path)
    && typeof item.label === "string" && item.label.length <= 200
    && typeof item.addedAt === "number" && Number.isFinite(item.addedAt);
}

/**
 * Watched folders, kept in a small file beside this computer's other settings.
 * A missing, replaced or malformed file means none are watched.
 */
export class WatchedFolders {
  readonly #file: string;
  constructor(file: string) { this.#file = file; }

  list(): WatchedFolder[] {
    try {
      const info = lstatSync(this.#file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) return [];
      const stored = JSON.parse(readFileSync(this.#file, "utf8")) as { folders?: unknown };
      return Array.isArray(stored.folders) ? stored.folders.filter(isWatchedFolder).slice(0, MAX_WATCHED_FOLDERS) : [];
    } catch {
      return [];
    }
  }

  /** Watch a folder; the same folder chosen again keeps its entry and ID. */
  add(folder: string, now = Date.now()): WatchedFolder {
    const path = realpathSync(folder);
    if (!lstatSync(path).isDirectory()) throw new Error("Choose a folder");
    const folders = this.list();
    const existing = folders.find((candidate) => candidate.path === path);
    if (existing) return existing;
    if (folders.length >= MAX_WATCHED_FOLDERS) throw new Error(`Leaflogue watches at most ${MAX_WATCHED_FOLDERS} folders. Forget one in Settings → Automatic import first.`);
    const added: WatchedFolder = { id: randomBytes(16).toString("hex"), path, label: basename(path) || path, addedAt: now };
    this.#write([...folders, added]);
    return added;
  }

  remove(id: string): void {
    this.#write(this.list().filter((folder) => folder.id !== id));
  }

  #write(folders: readonly WatchedFolder[]): void {
    if (existsSync(this.#file) && lstatSync(this.#file).isSymbolicLink()) throw new Error("Watched folders file must not be a symbolic link");
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify({ version: 1, folders })}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temporary, this.#file);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/**
 * What a folder of Boox exports holds, from each text file's name, size and
 * time, so a new or changed export is noticed without reading it. Undefined
 * when the folder can't be read. Linked files and subfolders are left out, as
 * the import leaves them out.
 */
export function booxFolderRevision(folder: string, limits = BOOX_LIMITS): string | undefined {
  try {
    if (!lstatSync(folder).isDirectory()) return undefined;
    const texts = readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && /\.txt$/iu.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    // Too many to import: still listed, and reading it explains why.
    if (texts.length > limits.files) return `too-many\0${texts.length}`;
    return texts.map((name) => {
      try {
        const info = lstatSync(join(folder, name));
        return `${name}\0${info.size}\0${info.mtimeMs}`;
      } catch {
        return `${name}\0gone`;
      }
    }).join("\n");
  } catch {
    return undefined;
  }
}

/** A watched folder as a connected reader, while it can be read. */
export interface WatchedReader extends DetectedReader {
  readonly revision: string;
}

export function watchedReaders(folders: readonly WatchedFolder[], revisionOf = booxFolderRevision): WatchedReader[] {
  const readers: WatchedReader[] = [];
  for (const folder of folders) {
    const revision = revisionOf(folder.path);
    if (revision === undefined) continue;
    readers.push({ id: folder.id, kind: "boox", label: folder.label, path: folder.path, device: `folder:${folder.id}`, revision });
  }
  return readers;
}
