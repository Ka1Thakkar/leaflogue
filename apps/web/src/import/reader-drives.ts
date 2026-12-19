import type { ConnectedReader, ImportProvider } from "@leaflogue/contracts";
import { READER_FILES } from "@leaflogue/importers";

/**
 * E-reader drives the reader connected in this browser (Chrome and Edge can
 * keep access to a folder). Each is remembered with its folder handle, and
 * checked every few seconds while the page is visible: a drive whose
 * highlights file can be read is connected, one the browser wants asked about
 * again is offered with an "Allow" button, and an unplugged one is left out.
 * Only the reader's own highlights file is read; nothing is written to it.
 */

/** The parts of the File System Access API this uses, so tests can stand in for a drive. */
export interface DirectoryHandleLike {
  readonly kind: "directory";
  readonly name: string;
  getDirectoryHandle(name: string): Promise<DirectoryHandleLike>;
  getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>;
  queryPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
  isSameEntry(other: DirectoryHandleLike): Promise<boolean>;
}

/** Only readers whose highlights live in one file; KOReader and Boox need a folder walk, which the desktop does. */
export type DriveKind = (typeof READER_FILES)[number]["kind"];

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
      const found = await findReaderFile(drive.handle);
      if (found?.kind === drive.kind) next.push({ id: drive.id, kind: drive.kind, label: drive.label });
    }
    next.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    if (sameReaders(current, next)) return;
    current = next;
    for (const listener of listeners) listener(current);
  }

  function refresh(): Promise<void> {
    refreshing ??= check().catch(() => undefined).finally(() => { refreshing = undefined; });
    return refreshing;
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
      const found = await findReaderFile(handle);
      if (!found) throw new Error("Leaflogue found no Kobo, Kindle, PocketBook or Tolino highlights on that drive.");
      const drives = await options.store.list();
      let existing: StoredDrive | undefined;
      for (const drive of drives) if (await drive.handle.isSameEntry(handle).catch(() => false)) existing = drive;
      if (!existing && drives.length >= MAX_DRIVES) {
        // Make room by forgetting a drive that doesn't import automatically; it can be connected again.
        const spare = drives.find((drive) => !drive.approval);
        if (!spare) throw new Error(`Leaflogue imports automatically from at most ${MAX_DRIVES} drives. Stop one in Settings → Automatic import first.`);
        await options.store.delete(spare.id);
      }
      const drive: StoredDrive = { ...existing, id: existing?.id ?? newDriveId(), kind: found.kind, label: handle.name, handle };
      await options.store.put(drive);
      await refresh();
      return { id: drive.id, kind: drive.kind, label: drive.label };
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
    refresh,
    stop: () => clearInterval(timer),
  };
}
