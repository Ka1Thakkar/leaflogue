import type { AutomaticImport, CommitImport, ConnectedReader, ImportProvider, ImportReceipt, LeaflogueBridge, PendingImport, ReaderApproval } from "@leaflogue/contracts";
import { createAutoImporter } from "@leaflogue/domain";
import { createReaderDrives, indexedDbDriveStore, type DirectoryHandleLike, type ReaderDrives } from "../import/reader-drives";
import { desktopOnly, type LibraryClient } from "./client";
import { createFileImports } from "./imports";

type Imports = LeaflogueBridge["imports"];
type ReaderMethods = Pick<Imports, "chooseFile" | "commit" | "chooseFolder" | "listReaders" | "chooseReader" | "onReadersChanged"
  | "listApprovals" | "approveReader" | "removeApproval" | "onAutomaticImport" | "connectReader" | "allowReader">;

interface WireSource { readonly id: string; readonly provider: ImportProvider; readonly name: string }

const READER_PROVIDERS = new Set<ImportProvider>(["kobo", "kindle", "koreader", "pocketbook", "tolino"]);

/** What an import would write, as a SHA-256 hex digest, so unchanged highlights are recognised. */
export async function importFingerprint(pending: Pick<PendingImport, "provider" | "preview">): Promise<string> {
  const bytes = new TextEncoder().encode(`${pending.provider}\0${JSON.stringify(pending.preview.document)}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Chrome and Edge can keep access to a folder; other browsers import a file at a time. */
export function canConnectDrives(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/**
 * Importing in the browser, with e-readers: file imports as before, plus drives
 * connected through the browser's folder picker, which import automatically
 * once approved, as plugged-in readers do on the desktop.
 */
export function createReaderImports(client: LibraryClient, options: {
  readonly drives?: ReaderDrives;
  readonly settleMs?: number;
  readonly now?: () => number;
} = {}): ReaderMethods & { idle(): Promise<void>; stop(): void } {
  const now = options.now ?? Date.now;
  /** Reviews read from a connected drive: which one, and what they hold. */
  const fromDrive = new Map<string, { readonly readerId: string; readonly pending: PendingImport }>();
  /** The last import from each drive in this session, which approving it repeats. */
  const lastImports = new Map<string, { readonly provider: ImportProvider; readonly sourceId: string; readonly fingerprint: string; readonly at: number }>();
  const committed = new Map<string, string>();
  const files = createFileImports(client, undefined, undefined, (token, sourceId) => { committed.set(token, sourceId); });
  const drives = options.drives ?? (canConnectDrives()
    ? createReaderDrives({ store: indexedDbDriveStore(), pick: () => (window as unknown as { showDirectoryPicker(options: object): Promise<DirectoryHandleLike> }).showDirectoryPicker({ id: "leaflogue-reader", mode: "read" }) })
    : undefined);
  const listeners = new Set<(event: AutomaticImport) => void>();

  async function prepare(reader: ConnectedReader): Promise<PendingImport> {
    if (!drives) throw new Error("This browser can't read a reader's drive");
    const pending = await files.fromFiles(await drives.read(reader.id));
    fromDrive.set(pending.token, { readerId: reader.id, pending });
    return pending;
  }

  async function commit(input: CommitImport): Promise<ImportReceipt> {
    const receipt = await files.commit(input);
    const held = fromDrive.get(input.token);
    const sourceId = committed.get(input.token);
    fromDrive.delete(input.token);
    committed.delete(input.token);
    if (held && sourceId && READER_PROVIDERS.has(held.pending.provider)) {
      lastImports.set(held.readerId, { provider: held.pending.provider, sourceId, fingerprint: await importFingerprint(held.pending), at: now() });
    }
    return receipt;
  }

  const importer = drives && createAutoImporter<ConnectedReader>({
    approvals: {
      get: async (id) => {
        const approval = await drives.approval(id);
        return approval && { kind: approval.kind, provider: approval.provider, sourceId: approval.sourceId, ...(approval.fingerprint ? { fingerprint: approval.fingerprint } : {}) };
      },
      recordImport: (id, label, fingerprint, at) => drives.recordImport(id, label, fingerprint, at),
    },
    prepare,
    fingerprint: importFingerprint,
    commit,
    discard: (token) => { files.discard(token); fromDrive.delete(token); },
    notify: (event) => { for (const listener of listeners) listener(event); },
    ...(options.settleMs !== undefined ? { settleMs: options.settleMs } : {}),
    now,
  });
  // Only drives that can be read are imported from; ones waiting for "Allow" are not yet.
  const connected = (readers: readonly ConnectedReader[]) => readers.filter((reader) => !reader.access);
  const stopFeeding = drives?.onChange((readers) => importer?.readersChanged(connected(readers)));
  if (drives && importer) importer.readersChanged(connected(drives.list()));

  async function describe(id: string, sources: readonly WireSource[]): Promise<ReaderApproval | undefined> {
    const approval = await drives?.approval(id);
    if (!approval) return undefined;
    const source = sources.find((candidate) => candidate.id === approval.sourceId);
    return {
      readerId: id, kind: approval.kind, label: approval.label, approvedAt: approval.approvedAt,
      ...(source ? { sourceName: source.name } : {}),
      ...(approval.lastImportedAt !== undefined ? { lastImportedAt: approval.lastImportedAt } : {}),
    };
  }

  return {
    chooseFile: files.chooseFile,
    commit,
    chooseFolder: () => desktopOnly("Choosing a folder"),
    listReaders: async () => drives?.list() ?? [],
    chooseReader: async (id) => {
      const reader = drives?.list().find((candidate) => candidate.id === id && !candidate.access);
      if (!reader) throw new Error("That reader is no longer connected");
      return prepare(reader);
    },
    onReadersChanged: (listener) => drives?.onChange(listener) ?? (() => undefined),
    ...(drives ? {
      connectReader: () => drives.connect(),
      allowReader: (id: string) => drives.allow(id),
      async listApprovals() {
        const [stored, sources] = await Promise.all([drives.approvals(), client.query<WireSource[]>("importRuntime:listSources")]);
        const described = await Promise.all(stored.map(({ id }) => describe(id, sources)));
        return described.filter((approval): approval is ReaderApproval => approval !== undefined);
      },
      async approveReader(id: string) {
        const last = lastImports.get(id);
        if (!last) throw new Error("Import from this reader first, then approve it");
        await drives.approve(id, { provider: last.provider, sourceId: last.sourceId, approvedAt: now(), fingerprint: last.fingerprint, lastImportedAt: last.at });
        const approval = await describe(id, await client.query<WireSource[]>("importRuntime:listSources"));
        if (!approval) throw new Error("That reader is no longer connected");
        return approval;
      },
      removeApproval: (id: string) => drives.removeApproval(id),
      onAutomaticImport(listener: (event: AutomaticImport) => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    } : {}),
    /** Resolves when no automatic import is running. */
    idle: async () => { await importer?.idle(); },
    stop() {
      stopFeeding?.();
      importer?.stop();
      drives?.stop();
    },
  };
}
