import type { AutomaticImport, CommitImport, ConnectedReader, ImportBookSelection, ImportProvider, ImportReceipt, PendingImport } from "@leaflogue/contracts";
import { importedDocument } from "./index";

/**
 * Automatic import from approved e-readers, shared by the desktop (mounted
 * drives) and the web app (drives the reader connected in the browser). The
 * reader approves a device after importing from it by hand; from then on,
 * connecting it imports into the same source through the same review and
 * commit as a manual import. Anything a person would have to choose stops the
 * import and asks instead, and nothing is written when the highlights have
 * not changed since the last automatic import.
 */

/** What an approval must say for an automatic import to go ahead. */
export interface AutoImportApproval {
  readonly kind: ConnectedReader["kind"];
  readonly provider: ImportProvider;
  readonly sourceId: string;
  /** What was last imported automatically, so an unchanged reader is skipped. */
  readonly fingerprint?: string;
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

type MaybePromise<T> = T | Promise<T>;

export interface AutoImporterOptions<R extends ConnectedReader> {
  readonly approvals: {
    get(readerId: string): MaybePromise<AutoImportApproval | undefined>;
    recordImport(readerId: string, label: string, fingerprint: string, at: number): MaybePromise<void>;
  };
  /** Read the reader and hold its import for review, as choosing it by hand does. */
  readonly prepare: (reader: R) => Promise<PendingImport>;
  /** Identifies what an import would write, so the same highlights are recognised next time. */
  readonly fingerprint: (pending: PendingImport) => MaybePromise<string>;
  readonly commit: (input: CommitImport) => MaybePromise<ImportReceipt>;
  /** Drop a held import that will not be committed. */
  readonly discard: (token: string) => void;
  readonly notify: (event: AutomaticImport) => void;
  /** How long a reader must stay connected before it is read, so a drive still mounting is left alone. */
  readonly settleMs?: number;
  /**
   * What a reader holds right now, for one that stays connected while its
   * files change (a folder of exports): a different value imports it again.
   */
  readonly revision?: (reader: R) => string | undefined;
  readonly now?: () => number;
}

/**
 * Watches the connected readers and imports from approved ones, once each
 * time one is connected, and again when its revision changes. Returns what the reader watcher reports to, and a
 * way to stop; `idle` resolves when no import is running.
 */
export function createAutoImporter<R extends ConnectedReader>(options: AutoImporterOptions<R>): {
  readersChanged(readers: readonly R[]): void;
  idle(): Promise<void>;
  stop(): void;
} {
  const now = options.now ?? Date.now;
  const settleMs = options.settleMs ?? 6_000;
  const connected = new Map<string, R>();
  /** Readers already handled since they were connected. */
  const handled = new Set<string>();
  const revisionOf = (reader: R) => options.revision?.(reader);
  /** The revision each reader had when it was handled, or when its wait began. */
  const handledRevision = new Map<string, string | undefined>();
  const waitingRevision = new Map<string, string | undefined>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<void>>();
  let stopped = false;

  async function run(reader: R): Promise<void> {
    const shown: ConnectedReader = { id: reader.id, kind: reader.kind, label: reader.label };
    const approval = await options.approvals.get(reader.id);
    if (!approval || approval.kind !== reader.kind) return;
    let pending: PendingImport | undefined;
    try {
      pending = await options.prepare(reader);
      const fingerprint = await options.fingerprint(pending);
      if (fingerprint === approval.fingerprint) return;
      const selections = automaticSelections(pending, approval.sourceId);
      if (!selections || pending.provider !== approval.provider) {
        options.notify({ outcome: "review", reader: shown, finishedAt: now() });
        return;
      }
      const sourceName = pending.sourceProfiles.find(({ id }) => id === approval.sourceId)?.name ?? "";
      const receipt = await options.commit({ token: pending.token, sourceId: approval.sourceId, ...(pending.bookMatches ? { bookSelections: selections } : {}) });
      // Committed: the held import is used up, not discarded.
      pending = undefined;
      try {
        await options.approvals.recordImport(reader.id, reader.label, fingerprint, now());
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

  function start(reader: R): void {
    handled.add(reader.id);
    handledRevision.set(reader.id, revisionOf(reader));
    const job = run(reader).finally(() => {
      running.delete(reader.id);
      // Unplugged and plugged back in while this ran: that connection is read too.
      schedule();
    });
    running.set(reader.id, job);
  }

  function schedule(): void {
    if (stopped) return;
    for (const reader of connected.values()) {
      if (handled.has(reader.id) || timers.has(reader.id) || running.has(reader.id)) continue;
      const timer = setTimeout(() => {
        timers.delete(reader.id);
        const current = connected.get(reader.id);
        if (current && !stopped) start(current);
      }, settleMs);
      (timer as { unref?: () => void }).unref?.();
      timers.set(reader.id, timer);
      waitingRevision.set(reader.id, revisionOf(reader));
    }
  }

  return {
    readersChanged(readers) {
      if (stopped) return;
      const ids = new Set(readers.map(({ id }) => id));
      // A reader unplugged and plugged back in is imported from again.
      for (const id of [...handled]) if (!ids.has(id)) handled.delete(id);
      for (const [id, timer] of timers) if (!ids.has(id)) { clearTimeout(timer); timers.delete(id); }
      connected.clear();
      for (const reader of readers) {
        connected.set(reader.id, reader);
        const revision = revisionOf(reader);
        // Changed since it was read: read it again. Changed while waiting to be read: wait for it to settle again.
        if (handled.has(reader.id) && handledRevision.get(reader.id) !== revision) handled.delete(reader.id);
        const timer = timers.get(reader.id);
        if (timer && waitingRevision.get(reader.id) !== revision) { clearTimeout(timer); timers.delete(reader.id); }
      }
      schedule();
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
