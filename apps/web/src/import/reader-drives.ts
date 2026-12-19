import type { ConnectedReader, ImportProvider } from "@leaflogue/contracts";
import { KOREADER_FOLDERS, MAX_KOREADER_SIDECARS, READER_FILES } from "@leaflogue/importers";

/**
 * E-reader drives the reader connected in this browser (Chrome and Edge can
 * keep access to a folder). Each is remembered with its folder handle, and
 * checked every few seconds while the page is visible: a drive whose
 * highlights file can be read is connected, one the browser wants asked about
 * again is offered with an "Allow" button, and an unplugged one is left out.
 * Only the reader's own highlights files are read; nothing is written to it.
 * A drive with KOReader on it as well is remembered once for each, as the
 * desktop lists both.
 */

/** The parts of the File System Access API this uses, so tests can stand in for a drive. */
export interface FileHandleLike {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<File>;
}

export interface DirectoryHandleLike {
  readonly kind: "directory";
  readonly name: string;
  getDirectoryHandle(name: string): Promise<DirectoryHandleLike>;
  getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>;
  /** The folder's entries, for finding KOReader's files beside each book. */
  values(): AsyncIterable<DirectoryHandleLike | FileHandleLike>;
  queryPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
  isSameEntry(other: DirectoryHandleLike): Promise<boolean>;
}

/** Readers whose highlights live in one file, and KOReader, whose files are beside each book. */
export type DriveKind = (typeof READER_FILES)[number]["kind"] | "koreader";

export interface DriveApproval {
  readonly provider: ImportProvider;
  readonly sourceId: string;
  readonly approvedAt: number;
  readonly fingerprint?: string;
  readonly lastImportedAt?: number;
}

export interface StoredDrive {
  readonly id: string;
  readonly kind: DriveKind;
  readonly label: string;
  readonly handle: DirectoryHandleLike;
  readonly approval?: DriveApproval;
}

export interface DriveStore {
  list(): Promise<StoredDrive[]>;
  put(drive: StoredDrive): Promise<void>;
  delete(id: string): Promise<void>;
}

const DATABASE = "leaflogue-reader-drives";
const STORE = "drives";
const MAX_DRIVES = 16;

/** Drives kept in IndexedDB; folder handles can be stored there and nowhere else. */
export function indexedDbDriveStore(): DriveStore {
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Reader drives are unavailable"));
  });
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const database = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const request = work(database.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Reader drives are unavailable"));
      });
    } finally {
      database.close();
    }
  };
  return {
    list: () => run<StoredDrive[]>("readonly", (store) => store.getAll() as IDBRequest<StoredDrive[]>),
    put: async (drive) => { await run("readwrite", (store) => store.put(drive)); },
    delete: async (id) => { await run("readwrite", (store) => store.delete(id)); },
  };
}

export function memoryDriveStore(initial: readonly StoredDrive[] = []): DriveStore {
  const drives = new Map(initial.map((drive) => [drive.id, drive]));
  return {
    list: async () => [...drives.values()],
    put: async (drive) => { drives.set(drive.id, drive); },
    delete: async (id) => { drives.delete(id); },
  };
}

/**
 * The reader's highlights file on a drive, or undefined when it has none (or
 * is unplugged). A database comes with its `-wal` log when the reader left
 * one, since its newest highlights may be there.
 */
export async function findReaderFile(handle: DirectoryHandleLike): Promise<{ readonly kind: DriveKind; readonly file: File; readonly log?: File } | undefined> {
  for (const { kind, parts } of READER_FILES) {
    let folder = handle;
    let file: File;
    const name = parts[parts.length - 1]!;
    try {
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
      file = await (await folder.getFileHandle(name)).getFile();
    } catch {
      // Not this reader, or the drive is gone.
      continue;
    }
    if (!name.endsWith(".txt")) {
      const log = await folder.getFileHandle(`${name}-wal`).then((found) => found.getFile(), () => undefined);
      if (log) return { kind, file, log };
    }
    return { kind, file };
  }
  return undefined;
}

/** Whether KOReader is installed on a drive, where the desktop looks for it too. */
async function hasKOReader(handle: DirectoryHandleLike): Promise<boolean> {
  for (const parts of KOREADER_FOLDERS) {
    try {
      let folder = handle;
      for (const part of parts) folder = await folder.getDirectoryHandle(part);
      return true;
    } catch {
      // Not here.
    }
  }
  return false;
}

/** The readers on a drive, the one with a highlights file first. */
async function readerKinds(handle: DirectoryHandleLike): Promise<DriveKind[]> {
  const found = await findReaderFile(handle);
  return [...(found ? [found.kind] : []), ...(await hasKOReader(handle) ? ["koreader" as const] : [])];
}

/** The desktop's KOReader limits, with fewer entries: a browser walks a drive more slowly. */
export const KOREADER_WALK: Readonly<Record<"depth" | "entries" | "sidecars" | "fileBytes" | "totalBytes", number>> = Object.freeze({
  depth: 12, entries: 50_000, sidecars: MAX_KOREADER_SIDECARS, fileBytes: 8 * 1024 * 1024, totalBytes: 64 * 1024 * 1024,
});
const SIDECAR_NAME = /^metadata\.[A-Za-z0-9]{1,12}\.lua$/u;
/** Hidden folders are skipped except where KOReader lives on a Kobo. */
const HIDDEN_ALLOWED = new Set([".adds"]);

/**
 * KOReader's highlights on a drive: each book's `<book>.sdr/metadata.<ext>.lua`,
 * beside the book or under KOReader's `docsettings` folders, as the desktop
 * finds them. Each file keeps its path on the drive, which names the book when
 * the file doesn't.
 */
export async function collectKOReaderFiles(root: DirectoryHandleLike, limits = KOREADER_WALK): Promise<File[]> {
  const found: File[] = [];
  let entries = 0;
  let bytes = 0;
  const pending: { readonly folder: DirectoryHandleLike; readonly path: string; readonly depth: number }[] = [{ folder: root, path: "", depth: 0 }];
  while (pending.length) {
    const { folder, path, depth } = pending.pop()!;
    for await (const child of folder.values()) {
      if (++entries > limits.entries) throw new Error("That drive has too many files to search for KOReader highlights.");
      const childPath = path ? `${path}/${child.name}` : child.name;
      if (child.kind === "directory") {
        if (depth + 1 >= limits.depth || (child.name.startsWith(".") && !HIDDEN_ALLOWED.has(child.name))) continue;
        pending.push({ folder: child, path: childPath, depth: depth + 1 });
      } else if (SIDECAR_NAME.test(child.name) && /\.sdr$/iu.test(path)) {
        const file = await child.getFile();
        if (file.size === 0 || file.size > limits.fileBytes) continue;
        bytes += file.size;
        if (bytes > limits.totalBytes) throw new Error("KOReader's highlights on that drive are larger than Leaflogue reads at once.");
        // The importer names a book from its folder, so the file keeps its path.
        found.push(Object.defineProperty(file, "webkitRelativePath", { value: childPath }));
        if (found.length > limits.sidecars) throw new Error("That drive has too many KOReader books to import at once.");
      }
    }
  }
  return found.sort((a, b) => a.webkitRelativePath.localeCompare(b.webkitRelativePath));
}

function newDriveId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameReaders(a: readonly ConnectedReader[], b: readonly ConnectedReader[]): boolean {
  return a.length === b.length && a.every((reader, index) => reader.id === b[index]!.id && reader.access === b[index]!.access && reader.label === b[index]!.label);
}

export interface ReaderDrives {
  /** Ask for a drive with the browser's folder picker and remember it. Undefined when the picker is closed. */
  connect(): Promise<ConnectedReader | undefined>;
  /** Connected drives, and remembered ones the browser wants asked about again. */
  list(): readonly ConnectedReader[];
  onChange(listener: (readers: readonly ConnectedReader[]) => void): () => void;
  /** Ask the browser to let Leaflogue read a remembered drive again; call from a click. */
  allow(id: string): Promise<void>;
  /** The reader's highlights file, and its database's `-wal` log when there is one. */
  read(id: string): Promise<readonly File[]>;
  approval(id: string): Promise<(DriveApproval & { readonly kind: DriveKind; readonly label: string }) | undefined>;
  approvals(): Promise<readonly StoredDrive[]>;
  approve(id: string, approval: DriveApproval): Promise<void>;
  recordImport(id: string, label: string, fingerprint: string, at: number): Promise<void>;
  removeApproval(id: string): Promise<void>;
  /** Every remembered drive, plugged in or not. */
  remembered(): Promise<readonly ConnectedReader[]>;
  /** Forget a drive and its approval; it can be connected again. */
  forget(id: string): Promise<void>;
  refresh(): Promise<void>;
  stop(): void;
}

export function createReaderDrives(options: {
  readonly store: DriveStore;
  readonly pick: () => Promise<DirectoryHandleLike>;
  readonly intervalMs?: number;
  readonly visible?: () => boolean;
}): ReaderDrives {
  const visible = options.visible ?? (() => document.visibilityState === "visible");
  const listeners = new Set<(readers: readonly ConnectedReader[]) => void>();
  let current: readonly ConnectedReader[] = [];
  let refreshing: Promise<void> | undefined;

  const find = async (id: string) => {
    const drive = (await options.store.list()).find((candidate) => candidate.id === id);
    if (!drive) throw new Error("That reader is no longer connected");
    return drive;
  };

  async function check(): Promise<void> {
    const next: ConnectedReader[] = [];
    for (const drive of await options.store.list()) {
      let permission: PermissionState;
      try { permission = await drive.handle.queryPermission({ mode: "read" }); } catch { continue; }
      if (permission === "prompt") { next.push({ id: drive.id, kind: drive.kind, label: drive.label, access: "needs-permission" }); continue; }
      if (permission !== "granted") continue;
      const present = drive.kind === "koreader" ? await hasKOReader(drive.handle) : (await findReaderFile(drive.handle))?.kind === drive.kind;
      if (present) next.push({ id: drive.id, kind: drive.kind, label: drive.label });
    }
    // As the desktop lists them: by name, then the reader on the drive before KOReader beside it.
    next.sort((a, b) => a.label.localeCompare(b.label) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    if (sameReaders(current, next)) return;
    current = next;
    for (const listener of listeners) listener(current);
  }

  let queued: Promise<void> | undefined;
  /** Check the drives; a check already running may have read them before a change, so one more follows it. */
  function refresh(): Promise<void> {
    if (!refreshing) {
      refreshing = check().catch(() => undefined).finally(() => { refreshing = undefined; });
      return refreshing;
    }
    queued ??= refreshing.then(() => { queued = undefined; return refresh(); });
    return queued;
  }

  const timer = setInterval(() => { if (visible()) void refresh(); }, options.intervalMs ?? 4_000);
  void refresh();

  return {
    async connect() {
      let handle: DirectoryHandleLike;
      try {
        handle = await options.pick();
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return undefined;
        throw error;
      }
      const kinds = await readerKinds(handle);
      if (!kinds.length) throw new Error("Leaflogue found no Kobo, Kindle, PocketBook, Tolino or KOReader highlights on that drive.");
      const connected: StoredDrive[] = [];
      for (const kind of kinds) {
        const drives = await options.store.list();
        let existing: StoredDrive | undefined;
        for (const drive of drives) if (drive.kind === kind && await drive.handle.isSameEntry(handle).catch(() => false)) existing = drive;
        if (!existing && drives.length >= MAX_DRIVES) {
          // Make room by forgetting a drive that doesn't import automatically; it can be connected again.
          const spare = drives.find((drive) => !drive.approval);
          if (!spare) throw new Error(`Leaflogue imports automatically from at most ${MAX_DRIVES} drives. Stop one in Settings → Automatic import first.`);
          await options.store.delete(spare.id);
        }
        const drive: StoredDrive = { ...existing, id: existing?.id ?? newDriveId(), kind, label: handle.name, handle };
        await options.store.put(drive);
        connected.push(drive);
      }
      await refresh();
      const [first] = connected;
      return first && { id: first.id, kind: first.kind, label: first.label };
    },
    list: () => current,
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async allow(id) {
      await (await find(id)).handle.requestPermission({ mode: "read" });
      await refresh();
    },
    async read(id) {
      const drive = await find(id);
      if (drive.kind === "koreader") {
        const files = await collectKOReaderFiles(drive.handle);
        if (!files.length) throw new Error("KOReader has no highlights on that drive yet.");
        return files;
      }
      const found = await findReaderFile(drive.handle);
      if (!found || found.kind !== drive.kind) throw new Error("That reader is no longer connected");
      return found.log ? [found.file, found.log] : [found.file];
    },
    async approval(id) {
      const drive = (await options.store.list()).find((candidate) => candidate.id === id);
      return drive?.approval && { ...drive.approval, kind: drive.kind, label: drive.label };
    },
    async approvals() {
      return (await options.store.list()).filter((drive) => drive.approval);
    },
    async approve(id, approval) {
      await options.store.put({ ...await find(id), approval });
    },
    async recordImport(id, label, fingerprint, at) {
      const drive = await find(id);
      if (drive.approval) await options.store.put({ ...drive, label, approval: { ...drive.approval, fingerprint, lastImportedAt: at } });
    },
    async removeApproval(id) {
      const drive = await find(id);
      await options.store.put({ id: drive.id, kind: drive.kind, label: drive.label, handle: drive.handle });
    },
    async remembered() {
      return (await options.store.list())
        .map(({ id, kind, label }) => ({ id, kind, label }))
        .sort((a, b) => a.label.localeCompare(b.label) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    },
    async forget(id) {
      await options.store.delete(id);
      await refresh();
    },
    refresh,
    stop: () => clearInterval(timer),
  };
}
