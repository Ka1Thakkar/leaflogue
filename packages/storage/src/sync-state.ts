import type {
  ReadingStatusEvent,
  SyncCursor,
  SyncedChange,
  SyncOutboxEntry,
} from "@leaflogue/contracts";
import {
  isSyncEntityType,
  isUuid,
  MAX_SYNC_ORGANIZATION_MEMBERSHIPS,
  MAX_SYNCED_STATUS_EVENTS_PER_BOOK,
  MAX_THREADS_PER_HIGHLIGHT,
} from "@leaflogue/contracts";
import { normalizeLibrarySetting, validateCompletionDate } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createDurableFile } from "./durable-file";

/**
 * Local-only synchronization metadata. It deliberately contains no endpoint,
 * credential, or renderer-facing transport state.
 */
export interface LocalSyncState {
  readonly deviceId: string;
  readonly remoteCursor?: SyncCursor;
  readonly snapshotRequired: boolean;
}

export interface ApplyIncomingSyncChange {
  readonly change: SyncedChange;
  readonly sequence: number;
  readonly expectedCursor: SyncCursor;
  readonly nextCursor: SyncCursor;
}

export interface OutboxRow {
  sequence: number;
  device_id: string;
  entity_type: SyncOutboxEntry["entityType"];
  entity_id: string;
  revision: number;
  operation: SyncOutboxEntry["operation"];
  created_at: number;
}

export type SyncedEntityType = SyncedChange["entityType"];

export const SYNCED_ENTITY_RANK: Readonly<Record<SyncedEntityType, number>> = {
  collection: 0, tag: 1, thread: 2, book: 3, highlight: 4, note: 5, "daily-selection": 6, "work-link": 7, setting: 8,
};

export const SYNCED_ENTITY_TABLE: Readonly<Record<SyncedEntityType, string>> = {
  book: "books", highlight: "highlights", note: "notes", collection: "collections", tag: "tags", thread: "threads",
  "daily-selection": "daily_selections", "work-link": "work_links", setting: "settings",
};

export function mapOutboxEntry(row: OutboxRow): SyncOutboxEntry {
  return {
    sequence: row.sequence,
    deviceId: row.device_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    revision: row.revision,
    operation: row.operation,
    createdAt: row.created_at,
  };
}

export function isCanonicalUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function validateCursorAdvance(expected: SyncCursor, next: SyncCursor): void {
  for (const cursor of [expected, next]) {
    if (!Number.isSafeInteger(cursor.generation) || cursor.generation < 1 ||
        !Number.isSafeInteger(cursor.afterSequence) || cursor.afterSequence < 0) {
      throw new Error("Incoming sync cursor is invalid");
    }
  }
  if (next.generation !== expected.generation || next.afterSequence <= expected.afterSequence) {
    throw new Error("Incoming sync cursor did not advance");
  }
}

/**
 * Multimedia payloads this connection's provider has confirmed it stores. A
 * capability stays off until the provider's exact schema/contract supports it,
 * so nothing is sent that the other side would drop, and nothing is accepted
 * that this library could not send back.
 */
export interface SyncCapabilities {
  readonly typedQuoteLocations: boolean;
  readonly workMetadata: boolean;
  readonly workLinks: boolean;
  readonly reflectionMembership: boolean;
  readonly librarySettings: boolean;
}

/** The book-only protocol every provider understands. */
export const LEGACY_SYNC: SyncCapabilities = Object.freeze({
  typedQuoteLocations: false, workMetadata: false, workLinks: false, reflectionMembership: false, librarySettings: false,
});

export function validateIncomingChange(value: unknown, capabilities: SyncCapabilities): asserts value is SyncedChange {
  if (!isRecord(value) || !isSyncEntityType(value.entityType) ||
      typeof value.operation !== "string" || !["upsert", "tombstone"].includes(value.operation) ||
      typeof value.deviceId !== "string" || !isCanonicalUuid(value.deviceId) ||
      !isPositiveSafeInteger(value.deviceRevision)) {
    throw new Error("Incoming synced change is invalid");
  }
  if ((value.entityType === "work-link" && !capabilities.workLinks) || (value.entityType === "setting" && !capabilities.librarySettings)) {
    throw new Error("Incoming multimedia sync requires the coordinated backend and client upgrade");
  }
  const change = value as unknown as SyncedChange;
  if (change.operation === "tombstone") {
    if ((change.entityType as SyncedEntityType) === "setting") throw new Error("Incoming synced change is invalid");
    if (typeof change.entityId !== "string" || !isUuid(change.entityId) ||
        ((change.entityType === "highlight" || change.entityType === "note") &&
          (typeof change.bookId !== "string" || !isUuid(change.bookId)))) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  if (change.entityType === "daily-selection") {
    const pick = change.dailySelection as unknown as Record<string, unknown>;
    if (!isRecord(pick) || typeof pick.id !== "string" || !isUuid(pick.id) || !isPositiveSafeInteger(pick.revision) ||
        typeof pick.localDay !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(pick.localDay) ||
        typeof pick.timezone !== "string" || pick.timezone.trim().length < 1 || pick.timezone.length > 100 ||
        (pick.highlightId !== undefined && (typeof pick.highlightId !== "string" || !isUuid(pick.highlightId))) ||
        typeof pick.candidateDigest !== "string" || !/^[0-9a-f]{64}$/u.test(pick.candidateDigest) ||
        !Array.isArray(pick.recentHighlightIds) || pick.recentHighlightIds.length > 7 ||
        !pick.recentHighlightIds.every((id) => typeof id === "string" && isUuid(id)) ||
        !isEpoch(pick.selectedAt) || !isEpoch(pick.updatedAt) || !isEpoch(pick.createdAt)) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  const entity = change.entityType === "book" ? change.book :
    change.entityType === "highlight" ? change.highlight :
      change.entityType === "note" ? change.note :
        change.entityType === "collection" ? change.collection :
          change.entityType === "tag" ? change.tag :
            change.entityType === "work-link" ? change.link :
              change.entityType === "setting" ? change.setting : change.thread;
  if (!isRecord(entity) || typeof entity.id !== "string" || !isUuid(entity.id) ||
      !isPositiveSafeInteger(entity.revision) || !isEpoch(entity.createdAt) || !isEpoch(entity.updatedAt)) {
    throw new Error("Incoming synced change is invalid");
  }
  if (change.entityType === "setting") {
    try {
      normalizeLibrarySetting(change.setting.key, change.setting.id, change.setting.value);
    } catch {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  if (change.entityType === "work-link") {
    // Kind, direction and occurrence are checked against both works' media when applied.
    const link = entity as unknown as Record<string, unknown>;
    if (typeof link.kind !== "string" || typeof link.fromWorkId !== "string" || !isUuid(link.fromWorkId) ||
        typeof link.toWorkId !== "string" || !isUuid(link.toWorkId) ||
        !["season", "number", "disc", "position"].every((key) => link[key] === undefined || isEpoch(link[key]))) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  // These fields require coordinated replay across all providers. Reject them
  // before applying a partial snapshot or advancing its cursor.
  if ((change.entityType === "book" && ((!capabilities.workMetadata && "work" in value) ||
        "medium" in entity || "details" in entity || "releaseYear" in entity)) ||
      (change.entityType === "highlight" && !capabilities.typedQuoteLocations && "location" in entity) ||
      (change.entityType === "note" && !capabilities.reflectionMembership && ("tagIds" in value || "threadIds" in value))) {
    throw new Error("Incoming multimedia sync requires the coordinated backend and client upgrade");
  }
  if (change.entityType === "book") {
    if (typeof change.book.title !== "string" ||
        !Array.isArray(change.book.authors) || !change.book.authors.every((author) => typeof author === "string") ||
        typeof change.book.status !== "string" ||
        !["unread", "reading", "finished", "paused"].includes(change.book.status) ||
        typeof change.book.archived !== "boolean" || !Number.isSafeInteger(change.book.highlightCount) ||
        change.book.highlightCount < 0 ||
        !validSyncIds(change.collectionIds) || !validSyncIds(change.tagIds) ||
        !validStatusEvents(change.statusEvents, change.book.id) ||
        !["description", "publisher", "series", "seriesNumber", "language", "isbn13", "coverUrl", "completedOn"]
          .every((field) => optionalStringField(change.book as unknown as Record<string, unknown>, field))) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  if (change.entityType === "collection") {
    if (typeof change.collection.name !== "string" ||
        !optionalStringField(change.collection as unknown as Record<string, unknown>, "description")) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  if (change.entityType === "tag") {
    if (typeof change.tag.name !== "string" ||
        !optionalStringField(change.tag as unknown as Record<string, unknown>, "color")) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  if (change.entityType === "thread") {
    if (typeof change.thread.name !== "string" ||
        !optionalStringField(change.thread as unknown as Record<string, unknown>, "description")) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  const annotation = entity as unknown as Record<string, unknown>;
  if (typeof annotation.bookId !== "string" || !isUuid(annotation.bookId)) {
    throw new Error("Incoming synced change is invalid");
  }
  if (change.entityType === "highlight") {
    if (typeof change.highlight.text !== "string" ||
        !optionalStringField(annotation, "sourceLocation") || !optionalEpochField(annotation, "sourceCreatedAt") ||
        !validSyncIds(change.tagIds) || (change.threadIds !== undefined &&
          (!validSyncIds(change.threadIds) || change.threadIds.length > MAX_THREADS_PER_HIGHLIGHT))) {
      throw new Error("Incoming synced change is invalid");
    }
    return;
  }
  if (typeof change.note.markdown !== "string" || typeof change.note.origin !== "string" ||
      !["reader", "import", "ai"].includes(change.note.origin) ||
      !optionalUuidField(annotation, "highlightId") ||
      (change.tagIds !== undefined && !validSyncIds(change.tagIds)) ||
      (change.threadIds !== undefined && (!validSyncIds(change.threadIds) || change.threadIds.length > MAX_THREADS_PER_HIGHLIGHT))) {
    throw new Error("Incoming synced change is invalid");
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isEpoch(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function optionalStringField(value: Record<string, unknown>, key: string): boolean {
  return value[key] === undefined || typeof value[key] === "string";
}

export function optionalEpochField(value: Record<string, unknown>, key: string): boolean {
  return value[key] === undefined || isEpoch(value[key]);
}

export function optionalUuidField(value: Record<string, unknown>, key: string): boolean {
  return value[key] === undefined || (typeof value[key] === "string" && isUuid(value[key]));
}

export function validStatusEvents(value: readonly ReadingStatusEvent[] | undefined, bookId: string): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) && value.length <= MAX_SYNCED_STATUS_EVENTS_PER_BOOK &&
    new Set(value.map((event) => isRecord(event) ? event.id : undefined)).size === value.length &&
    value.every((event) => isRecord(event) && typeof event.id === "string" && isUuid(event.id) && event.bookId === bookId &&
      (["unread", "reading", "finished", "paused"] as unknown[]).includes(event.status) &&
      (["reader", "merge", "kindle", "kobo", "portable"] as unknown[]).includes(event.source) && isEpoch(event.changedAt) &&
      isPositiveSafeInteger(event.bookRevision) &&
      (event.completedOn === undefined || (typeof event.completedOn === "string" && validateCompletionDate(event.completedOn) === event.completedOn)));
}

export function validSyncIds(value: readonly string[]): boolean {
  return Array.isArray(value) && value.length <= MAX_SYNC_ORGANIZATION_MEMBERSHIPS &&
    new Set(value).size === value.length && value.every(isUuid);
}

export function incomingWriterWins(
  change: SyncedChange,
  writer: { readonly device_id: string; readonly device_revision: number; readonly operation: "upsert" | "tombstone" },
): boolean {
  if (change.operation !== writer.operation) return change.operation === "tombstone";
  return change.deviceRevision > writer.device_revision ||
    (change.deviceRevision === writer.device_revision && change.deviceId > writer.device_id);
}

export function validIncomingEpoch(value: number | undefined, optional = false): number {
  if (value === undefined) {
    if (optional) return 0;
    throw new Error("Incoming synced timestamp is invalid");
  }
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Incoming synced timestamp is invalid");
  return value;
}

export function requireIncomingParent(database: DatabaseSync, bookId: string): void {
  const book = database.prepare("SELECT 1 FROM books WHERE id = ? AND deleted_at IS NULL").get(bookId);
  if (!book) throw new Error("Incoming synced parent no longer exists");
}

export function activeOrTombstonedContainerIds(
  database: DatabaseSync,
  entityType: "collection" | "tag" | "thread",
  ids: readonly string[],
): string[] {
  if (!validSyncIds(ids)) throw new Error("Synced organization membership is invalid");
  const active = database.prepare(
    `SELECT 1 FROM ${SYNCED_ENTITY_TABLE[entityType]} WHERE id = ? AND deleted_at IS NULL`,
  );
  const tombstone = database.prepare(
    "SELECT 1 FROM sync_tombstones WHERE entity_type = ? AND entity_id = ?",
  );
  return ids.filter((id) => {
    if (active.get(id)) return true;
    if (tombstone.get(entityType, id)) return false;
    throw new Error("Synced organization container no longer exists");
  });
}

/** See LocalLibrary.resetSyncStateAfterRestore; also used on a staged copy before it goes live. */
export function resetSyncStateForRestore(database: DatabaseSync): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = database.prepare(
      `UPDATE sync_state
       SET remote_generation = NULL, remote_sequence = 0, remote_checkpoint = NULL, snapshot_required = 1,
           updated_at = ?
       WHERE singleton = 1`,
    ).run(Date.now());
    if (Number(result.changes) !== 1) throw new Error("Local synchronization state is unavailable");
    database.prepare("DELETE FROM sync_outbox").run();
    // Writer claims and absent-row tombstones belong to the old remote sync
    // domain and must not suppress a replacement provider's snapshot. Keep
    // conflicts: their bodies are reader data and remain reviewable even
    // after rebinding.
    database.prepare("DELETE FROM sync_incoming_writers").run();
    database.prepare("DELETE FROM sync_tombstones").run();
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function ensureLocalSyncState(database: DatabaseSync, deviceId: string): void {
  const readState = () => database.prepare("SELECT device_id FROM sync_state WHERE singleton = 1").get() as
    | { device_id: string }
    | undefined;
  if (readState()?.device_id === deviceId) return;
  const now = Date.now();
  database.exec("BEGIN IMMEDIATE");
  try {
    // Another copy of the app may have set this up while this one waited for the lock.
    const existing = readState();
    if (existing?.device_id === deviceId) {
      database.exec("COMMIT");
      return;
    }
    database.prepare(
      "INSERT OR IGNORE INTO sync_devices (id, created_at, updated_at) VALUES (?, ?, ?)",
    ).run(deviceId, now, now);
    if (existing) {
      database.prepare(
        `UPDATE sync_state
         SET device_id = ?, remote_generation = NULL, remote_sequence = 0, remote_checkpoint = NULL,
             snapshot_required = 1, updated_at = ?
         WHERE singleton = 1`,
      ).run(deviceId, now);
      database.prepare("DELETE FROM sync_outbox").run();
      database.prepare("DELETE FROM sync_incoming_writers").run();
      database.prepare("DELETE FROM sync_tombstones").run();
    } else {
      database.prepare(
        "INSERT INTO sync_state (singleton, device_id, updated_at) VALUES (1, ?, ?)",
      ).run(deviceId, now);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function deviceIdentityForLibrary(path: string): string {
  if (path === ":memory:") return randomUUID();
  const identityPath = `${path}.device-id`;
  if (existsSync(identityPath)) {
    const info = lstatSync(identityPath);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Leaflogue device identity must be a regular file");
    if (typeof process.getuid === "function" && info.uid !== process.getuid()) {
      throw new Error("Leaflogue device identity must be owned by the current user");
    }
    chmodSync(identityPath, 0o600);
    const value = readFileSync(identityPath, "utf8").trim();
    if (!isUuid(value)) throw new Error("Leaflogue device identity is invalid");
    return value;
  }
  const deviceId = randomUUID();
  try {
    createDurableFile(identityPath, `${deviceId}\n`);
  } catch (error) {
    if (!existsSync(identityPath)) throw error;
    return deviceIdentityForLibrary(path);
  }
  return deviceId;
}
