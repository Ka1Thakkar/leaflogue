import type { NoteId, SyncProgress, SyncRunOptions, SyncRunResult } from "@leaflogue/contracts";
import { connectRemoteSync, type RemoteConfig, type RemoteConnector, type RemoteSyncSession } from "@leaflogue/remote";
import type { LocalLibrary } from "@leaflogue/storage";
import { createSyncRunner, describeSyncProblem, runUntilSettled, type SyncRunner } from "./sync-runner";

const EMPTY_COUNTS = { bootstrapped: 0, pushed: 0, superseded: 0, pulled: 0 } as const;

export interface DesktopSyncService {
  readonly isRunning: boolean;
  run(options?: SyncRunOptions): Promise<SyncRunResult>;
  shutdown(): Promise<void>;
}

export function createDesktopSyncService(options: {
  readonly getLibrary: () => LocalLibrary | undefined;
  readonly readConfig: () => RemoteConfig | undefined;
  readonly onProgress?: (progress: SyncProgress) => void;
  /** Passed to providers that compare backend and app versions. */
  readonly releaseVersion?: string;
  /** Opens a session on the configured provider; tests replace it. */
  readonly connect?: RemoteConnector;
}): DesktopSyncService {
  const connect = options.connect ?? connectRemoteSync;
  let inFlight: Promise<SyncRunResult> | undefined;
  let runner: SyncRunner | undefined;
  let activeConnection: AbortController | undefined;
  let shuttingDown = false;

  // Progress is worked out inside the guard too: counting the outbox for the
  // status line must never fail the run it describes.
  const report = (progress: SyncProgress | (() => SyncProgress)) => {
    try { options.onProgress?.(typeof progress === "function" ? progress() : progress); } catch { /* Status observers cannot stop sync. */ }
  };
  const fail = (problem: SyncRunResult & { status: "failed" }): SyncRunResult => problem;
  const failure = (error: unknown): SyncRunResult => shuttingDown
    ? { ...EMPTY_COUNTS, status: "cancelled" }
    : { ...EMPTY_COUNTS, status: "failed", problem: describeSyncProblem("connect", error) };
  const pass = async (runOptions: SyncRunOptions): Promise<SyncRunResult> => {
    const library = options.getLibrary();
    if (!library) return fail({ ...EMPTY_COUNTS, status: "failed", problem: {
      phase: "connect", kind: "stopped", message: "The local library is unavailable.",
    } });
    report(() => ({ ...EMPTY_COUNTS, phase: "connect", remaining: library.countPendingSyncChanges() }));
    let config: RemoteConfig | undefined;
    try {
      config = options.readConfig();
    } catch {
      return fail({ ...EMPTY_COUNTS, status: "failed", problem: {
        phase: "connect", kind: "configuration", message: "Leaflogue could not read the sync configuration.",
      } });
    }
    if (!config) return fail({ ...EMPTY_COUNTS, status: "failed", problem: {
      phase: "connect", kind: "configuration", message: "Configure a sync provider before synchronizing.",
    } });

    let session: RemoteSyncSession;
    const connection = new AbortController();
    activeConnection = connection;
    try {
      session = await connect(config, {
        deviceId: library.getSyncState().deviceId,
        runOptions,
        signal: connection.signal,
        ...(options.releaseVersion ? { releaseVersion: options.releaseVersion } : {}),
        onPrepare: () => report(() => ({ ...EMPTY_COUNTS, phase: "prepare", remaining: library.countPendingSyncChanges() })),
      });
    } catch (error) {
      return failure(error);
    } finally {
      if (activeConnection === connection) activeConnection = undefined;
    }
    try {
      if (shuttingDown) return { ...EMPTY_COUNTS, status: "cancelled" };
      const migration = session.migration;
      if (migration?.status === "incomplete") {
        return { ...EMPTY_COUNTS, status: "migration-incomplete", migration };
      }
      if (migration?.status === "review-required") {
        return { ...EMPTY_COUNTS, status: "migration-review-required", migration: {
          updated: migration.updated,
          detached: migration.detached,
          reviewNoteId: migration.reviewNoteId as NoteId,
          reviewReason: migration.reviewReason,
        } };
      }
      // The provider confirmed its exact schema before claiming these capabilities.
      runner = createSyncRunner({ ledger: library.syncLedgerFor(session.capabilities), transport: session.transport, onProgress: report });
      const result = await runUntilSettled(runner);
      return migration && (migration.updated > 0 || migration.detached > 0)
        ? { ...result, migration }
        : result;
    } catch (error) {
      return failure(error);
    } finally {
      runner = undefined;
      await session.close?.().catch(() => undefined);
    }
  };

  return {
    get isRunning() { return inFlight !== undefined; },
    run(runOptions = {}) {
      if (shuttingDown) return Promise.resolve({ ...EMPTY_COUNTS, status: "cancelled" });
      inFlight ??= pass(runOptions).finally(() => { inFlight = undefined; });
      return inFlight;
    },
    async shutdown() {
      shuttingDown = true;
      if (runner) await runner.shutdown();
      else activeConnection?.abort();
      await inFlight;
    },
  };
}
