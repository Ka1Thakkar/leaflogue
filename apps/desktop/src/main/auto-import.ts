import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isImportProvider, type AutomaticImport, type CommitImport, type ConnectedReader, type ImportBookSelection, type ImportDocument, type ImportProvider, type ImportReceipt, type PendingImport } from "@leaflogue/contracts";
import { importedDocument } from "@leaflogue/domain";
import type { DetectedReader } from "./connected-readers";

/**
 * Automatic import from approved e-readers. The reader approves a device after
 * importing from it by hand; from then on, plugging it in while Leaflogue is
 * open imports into the same source, through the same review and commit as a
 * manual import. Anything a person would have to choose stops the import and
 * asks instead, and nothing is written when the highlights have not changed.
 */

const READER_KINDS: readonly ConnectedReader["kind"][] = ["kobo", "kindle", "koreader", "pocketbook", "tolino", "boox"];
const MAX_APPROVALS = 32;
const MAX_FILE_BYTES = 64 * 1024;

export interface StoredApproval {
  readonly readerId: string;
  readonly kind: ConnectedReader["kind"];
  readonly label: string;
  readonly provider: ImportProvider;
  readonly sourceId: string;
  readonly approvedAt: number;
  /** What was last imported automatically, so an unchanged reader is skipped. */
  readonly fingerprint?: string;
  readonly lastImportedAt?: number;
}

function isApproval(value: unknown): value is StoredApproval {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.readerId === "string" && /^[0-9a-f]{32}$/u.test(item.readerId)
    && READER_KINDS.includes(item.kind as ConnectedReader["kind"])
    && typeof item.label === "string" && item.label.length <= 200
    && isImportProvider(item.provider)
    && typeof item.sourceId === "string" && item.sourceId.length > 0 && item.sourceId.length <= 100
    && typeof item.approvedAt === "number" && Number.isFinite(item.approvedAt)
    && (item.fingerprint === undefined || (typeof item.fingerprint === "string" && /^[0-9a-f]{64}$/u.test(item.fingerprint)))
    && (item.lastImportedAt === undefined || (typeof item.lastImportedAt === "number" && Number.isFinite(item.lastImportedAt)));
}

/**
 * Approved readers, kept in a small file beside this computer's other
 * settings. They are not synced: the same reader is plugged into one computer.
 * A missing, replaced or malformed file means nothing is approved.
 */
export class ReaderApprovals {
  readonly #file: string;
  constructor(file: string) { this.#file = file; }

  list(): StoredApproval[] {
    try {
      const info = lstatSync(this.#file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) return [];
      const stored = JSON.parse(readFileSync(this.#file, "utf8")) as { approvals?: unknown };
      return Array.isArray(stored.approvals) ? stored.approvals.filter(isApproval).slice(0, MAX_APPROVALS) : [];
    } catch {
      return [];
    }
  }

  get(readerId: string): StoredApproval | undefined {
    return this.list().find((approval) => approval.readerId === readerId);
  }

  approve(approval: StoredApproval): void {
    const others = this.list().filter(({ readerId }) => readerId !== approval.readerId);
    if (others.length >= MAX_APPROVALS) throw new Error(`At most ${MAX_APPROVALS} readers can import automatically`);
    this.#write([...others, approval]);
  }

  remove(readerId: string): void {
    this.#write(this.list().filter((approval) => approval.readerId !== readerId));
  }

  recordImport(readerId: string, label: string, fingerprint: string, at: number): void {
    this.#write(this.list().map((approval) => approval.readerId === readerId ? { ...approval, label, fingerprint, lastImportedAt: at } : approval));
  }

  #write(approvals: readonly StoredApproval[]): void {
    if (existsSync(this.#file) && lstatSync(this.#file).isSymbolicLink()) throw new Error("Reader approvals file must not be a symbolic link");
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify({ version: 1, approvals })}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temporary, this.#file);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/** What an import would write, so the same highlights are recognised next time. */
export function importFingerprint(provider: ImportProvider, document: ImportDocument): string {
  return createHash("sha256").update(provider).update("\0").update(JSON.stringify(document)).digest("hex");
}

/**
 * The choices an automatic import may make by itself, or undefined when a
 * person has to decide: the approved source is gone or is for another
 * format, or a title matches an existing one that is not a confident match.
 * A confident single match is kept, as the review screen suggests.
 */
export function automaticSelections(pending: PendingImport, sourceId: string): readonly ImportBookSelection[] | undefined {
  if (!pending.sourceProfiles.some(({ id }) => id === sourceId)) return undefined;
  const included = new Set(importedDocument(pending.preview.document, false).books.map(({ providerRecordId }) => providerRecordId));
  const selections: ImportBookSelection[] = [];
  for (const match of pending.bookMatches ?? []) {
    if (!included.has(match.providerRecordId) || match.links.some((link) => link.sourceId === sourceId)) continue;
    const [only] = match.candidates;
    if (!match.confident || match.candidates.length !== 1 || !only) return undefined;
    selections.push({ providerRecordId: match.providerRecordId, bookId: only.bookId });
  }
  return selections;
}

export interface AutoImporterOptions {
  readonly approvals: Pick<ReaderApprovals, "get" | "recordImport">;
  /** Read the reader and hold its import for review, as choosing it by hand does. */
  readonly prepare: (reader: DetectedReader) => Promise<PendingImport>;
  readonly commit: (input: CommitImport) => ImportReceipt;
  /** Drop a held import that will not be committed. */
  readonly discard: (token: string) => void;
  readonly notify: (event: AutomaticImport) => void;
  /** How long a reader must stay connected before it is read, so a drive still mounting is left alone. */
  readonly settleMs?: number;
  readonly now?: () => number;
}

/**
 * Watches the connected readers and imports from approved ones, once each
 * time one is connected. Returns what the reader watcher reports to, and a
 * way to stop; `idle` resolves when no import is waiting or running.
 */
export function createAutoImporter(options: AutoImporterOptions): {
  readersChanged(readers: readonly DetectedReader[]): void;
  idle(): Promise<void>;
  stop(): void;
} {
  const now = options.now ?? Date.now;
  const settleMs = options.settleMs ?? 6_000;
  const connected = new Map<string, DetectedReader>();
  /** Readers already handled since they were connected. */
  const handled = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<void>>();
  let stopped = false;

  async function run(reader: DetectedReader): Promise<void> {
    const shown: ConnectedReader = { id: reader.id, kind: reader.kind, label: reader.label };
    const approval = options.approvals.get(reader.id);
    if (!approval || approval.kind !== reader.kind) return;
    let pending: PendingImport | undefined;
    try {
      pending = await options.prepare(reader);
      const fingerprint = importFingerprint(pending.provider, pending.preview.document);
      if (fingerprint === approval.fingerprint) return;
      const selections = automaticSelections(pending, approval.sourceId);
      if (!selections || pending.provider !== approval.provider) {
        options.notify({ outcome: "review", reader: shown, finishedAt: now() });
        return;
      }
      const sourceName = pending.sourceProfiles.find(({ id }) => id === approval.sourceId)?.name ?? "";
      const receipt = options.commit({
        token: pending.token,
        sourceId: approval.sourceId,
        ...(pending.bookMatches ? { bookSelections: selections } : {}),
      });
      pending = undefined;
      try {
        options.approvals.recordImport(reader.id, reader.label, fingerprint, now());
      } catch {
        // The import is saved; at worst the same highlights are read again next time.
      }
      options.notify({ outcome: "imported", reader: shown, sourceName, receipt, finishedAt: now() });
    } catch {
      options.notify({ outcome: "failed", reader: shown, finishedAt: now() });
    } finally {
      if (pending) options.discard(pending.token);
    }
  }

  function start(reader: DetectedReader): void {
    handled.add(reader.id);
    const job = run(reader).finally(() => running.delete(reader.id));
    running.set(reader.id, job);
  }

  return {
    readersChanged(readers) {
      if (stopped) return;
      const ids = new Set(readers.map(({ id }) => id));
      // A reader unplugged and plugged back in is imported from again.
      for (const id of [...handled]) if (!ids.has(id)) handled.delete(id);
      for (const [id, timer] of timers) if (!ids.has(id)) { clearTimeout(timer); timers.delete(id); }
      connected.clear();
      for (const reader of readers) connected.set(reader.id, reader);
      for (const reader of readers) {
        if (handled.has(reader.id) || timers.has(reader.id) || running.has(reader.id) || !options.approvals.get(reader.id)) continue;
        const timer = setTimeout(() => {
          timers.delete(reader.id);
          const current = connected.get(reader.id);
          if (current && !stopped) start(current);
        }, settleMs);
        timer.unref?.();
        timers.set(reader.id, timer);
      }
    },
    async idle() {
      await Promise.all(running.values());
    },
    stop() {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
