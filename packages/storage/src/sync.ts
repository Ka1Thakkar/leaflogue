import type {
  BookId,
  CollectionId,
  HighlightId,
  LibraryRepository,
  LibrarySetting,
  LibrarySettingKey,
  NoteId,
  ReadingStatusEvent,
  ResolvedSyncBatch,
  ResolvedSyncChange,
  SyncAcknowledgement,
  SyncCursor,
  SyncedChange,
  SyncedChangeOutcome,
  SyncedSettingUpsert,
  SyncOutboxEntry,
  TagId,
  ThreadId,
  WorkLinkId,
  WorkMedium,
} from "@leaflogue/contracts";
import {
  assertSyncAcknowledgement,
  causallySuperseded,
  dailySelectionWins,
  LIBRARY_SETTING_IDS,
  MAX_NOTE_BYTES,
  MAX_NOTES_PER_HIGHLIGHT,
  MAX_SYNC_CHANGE_PAGE,
  MAX_SYNCED_STATUS_EVENTS_PER_BOOK,
  normalizeHighlightColour,
  normalizeOrganizationName,
  optionalText,
  organizationName,
  organizationOptionalText,
  requiredNote,
  requiredText,
  syncedBody,
  syncedEntityId,
  syncedLinkedWorkIds,
  syncedParentBookId,
} from "@leaflogue/contracts";
import { includesSyncedWorkFields, normalizeBookMetadata, normalizeQuoteLocation, normalizeLibrarySetting, normalizeSyncedWork, normalizeWorkLinkBetween, settleWorkLinkSlot, validateCompletionDate, workLinkSlotHolders } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  type BookRow,
  bookSelect,
  type CollectionRow,
  type DailySelectionRow,
  type HighlightRow,
  mapBook,
  mapCollection,
  mapDailySelection,
  mapNote,
  mapReadingStatusEvent,
  mapTag,
  mapThread,
  type NoteRow,
  type ReadingStatusEventRow,
  type TagRow,
  type ThreadRow,
} from "./rows";
import { fingerprint, readSnapshot } from "./sqlite-utils";
import {
  activeOrTombstonedContainerIds,
  type ApplyIncomingSyncChange,
  incomingWriterWins,
  LEGACY_SYNC,
  type LocalSyncState,
  type SyncCapabilities,
  mapOutboxEntry,
  type OutboxRow,
  requireIncomingParent,
  resetSyncStateForRestore,
  SYNCED_ENTITY_RANK,
  SYNCED_ENTITY_TABLE,
  type SyncedEntityType,
  validateCursorAdvance,
  validateIncomingChange,
  validIncomingEpoch,
} from "./sync-state";
import { nextTombstoneRevision, tombstoneBook, writeTombstone } from "./tombstones";
import { conformWorkToMedium } from "./medium-change";
import { noteMembershipIds } from "./note-membership";
import { type LinkRow, liveLinksInto, mapLink } from "./work-links";

/** Sync shares the repository connection; only the public sync operations start transactions. */
export class LocalSync {
  readonly #database: DatabaseSync;
  readonly #getBookOrganization: LibraryRepository["getBookOrganization"];

  constructor(database: DatabaseSync, getBookOrganization: LibraryRepository["getBookOrganization"],
    private readonly capabilities: SyncCapabilities = LEGACY_SYNC) {
    this.#database = database;
    this.#getBookOrganization = getBookOrganization;
  }

  getSyncState(): LocalSyncState {
    const row = this.#database.prepare(
      `SELECT device_id, remote_generation, remote_sequence, remote_checkpoint, snapshot_required
       FROM sync_state WHERE singleton = 1`,
    ).get() as {
      device_id: string;
      remote_generation: number | null;
      remote_sequence: number;
      remote_checkpoint: string | null;
      snapshot_required: number;
    } | undefined;
    if (!row) throw new Error("Local synchronization state is unavailable");
    return {
      deviceId: row.device_id,
      ...(row.remote_generation === null
        ? {}
        : { remoteCursor: {
            generation: row.remote_generation,
            afterSequence: row.remote_sequence,
            ...(row.remote_checkpoint ? { checkpoint: row.remote_checkpoint } : {}),
          } }),
      snapshotRequired: row.snapshot_required === 1,
    };
  }

  countPendingSyncChanges(): number {
    return Number((this.#database.prepare("SELECT count(*) AS count FROM sync_outbox WHERE acknowledged_at IS NULL").get() as { count: number }).count);
  }

  listPendingSyncChanges(limit = 100): readonly SyncOutboxEntry[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
      throw new Error("Sync outbox limit is invalid");
    }
    const rows = this.#database.prepare(
      `SELECT sequence, device_id, entity_type, entity_id, revision, operation, created_at
       FROM sync_outbox WHERE acknowledged_at IS NULL ORDER BY sequence LIMIT ?`,
    ).all(limit) as unknown as OutboxRow[];
    return rows.map(mapOutboxEntry);
  }

  /**
   * Resolve a bounded page of pending outbox entries to the current local state
   * they stand for (ADR 0005: the outbox is a to-do list, not a log). Entries
   * for one entity collapse into one change carrying its latest state, or its
   * tombstone, labelled with the local revision that wrote it.
   *
   * Changes are ordered collections, tags, books, passages, then notes, so each
   * organization membership references an entity the provider already holds.
   * A parent whose current state is a
   * pending local write outside this page is sent ahead with no entries of its
   * own; without that, a passage merged into a newer book would fail at the
   * provider at the front of the queue on every attempt.
   */
  resolvePendingSyncChanges(limit: number = MAX_SYNC_CHANGE_PAGE): ResolvedSyncBatch {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SYNC_CHANGE_PAGE) {
      throw new Error("Sync outbox limit is invalid");
    }
    return readSnapshot(this.#database, () => {
      requireCurrentWorkSync(this.#database, this.capabilities);
      const rows = this.#database.prepare(
        `SELECT sequence, device_id, entity_type, entity_id, revision, operation, created_at
         FROM sync_outbox
         WHERE acknowledged_at IS NULL AND entity_type IN ('book', 'highlight', 'note', 'collection', 'tag', 'thread', 'daily-selection', 'work-link', 'setting')
         ORDER BY sequence LIMIT ?`,
      ).all(limit + 1) as unknown as OutboxRow[];
      const groups = new Map<string, { type: SyncedEntityType; id: string; first: number; entries: SyncOutboxEntry[] }>();
      for (const entry of rows.slice(0, limit).map(mapOutboxEntry)) {
        const type = entry.entityType as SyncedEntityType;
        const key = `${type}:${entry.entityId}`;
        const group = groups.get(key) ?? { type, id: entry.entityId, first: entry.sequence, entries: [] };
        group.entries.push(entry);
        groups.set(key, group);
      }
      const resolved: Array<ResolvedSyncChange & { readonly rank: number; readonly first: number }> = [];
      const superseded: SyncOutboxEntry[] = [];
      const considered = new Set(groups.keys());
      for (const group of groups.values()) {
        const change = this.#resolveOutgoingChange(group.type, group.id, group.entries);
        if (change) resolved.push({ change, entries: group.entries, rank: SYNCED_ENTITY_RANK[group.type], first: group.first });
        else superseded.push(...group.entries);
      }
      // Walk the growing array so dependencies brought ahead of a member bring
      // their own dependencies too (for example note -> passage -> tag).
      for (let index = 0; index < resolved.length; index += 1) {
        const { change } = resolved[index]!;
        if (change.operation !== "upsert") continue;
        const parents: Array<readonly [SyncedEntityType, string]> = change.entityType === "book"
          ? [...change.collectionIds.map((id) => ["collection", id] as const),
              ...change.tagIds.map((id) => ["tag", id] as const)]
          : change.entityType === "highlight"
            ? [["book", change.highlight.bookId], ...change.tagIds.map((id) => ["tag", id] as const),
                ...(change.threadIds ?? []).map((id) => ["thread", id] as const)]
            : change.entityType === "note"
              ? [["book", change.note.bookId], ...(change.note.highlightId ? [["highlight", change.note.highlightId] as const] : []),
                  ...(change.tagIds ?? []).map((id) => ["tag", id] as const), ...(change.threadIds ?? []).map((id) => ["thread", id] as const)]
              : syncedLinkedWorkIds(change).map((id) => ["book", id] as const);
        for (const [type, id] of parents) {
          const key = `${type}:${id}`;
          if (considered.has(key)) continue;
          considered.add(key);
          const first = this.#pendingLocalWrite(type, id);
          const parent = first === undefined ? undefined : this.#resolveOutgoingChange(type, id, []);
          if (parent && first !== undefined) resolved.push({ change: parent, entries: [], rank: SYNCED_ENTITY_RANK[type], first });
        }
      }
      resolved.sort((left, right) => left.rank - right.rank || left.first - right.first);
      return {
        changes: resolved.map(({ change, entries }) => ({ change, entries })),
        superseded: superseded.sort((left, right) => left.sequence - right.sequence),
        hasMore: rows.length > limit,
      };
    });
  }

  /**
   * One entity's current state as this device's claim, or undefined when that
   * state was written by an incoming change instead. Every local revision change
   * appends an outbox row in its own transaction and incoming replay suppresses
   * them, so a row at the current revision is exactly the evidence that this
   * device wrote what is there now.
   */
  #resolveOutgoingChange(
    type: SyncedEntityType,
    id: string,
    entries: readonly SyncOutboxEntry[],
  ): SyncedChange | undefined {
    const query = type === "book" ? `${bookSelect} WHERE books.id = ?`
      : type === "highlight"
        ? `SELECT id, book_id, text, colour, source_location, source_created_at, location_json, created_at, updated_at, revision, archived, deleted,
             (SELECT medium FROM books WHERE books.id = highlights.book_id) AS work_medium
           FROM highlights WHERE id = ?`
        : type === "note"
          ? `SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision, deleted
             FROM notes WHERE id = ?`
          : type === "collection"
            ? `SELECT id, name, description, created_at, updated_at, revision, deleted_at,
                 (SELECT count(*) FROM collection_books WHERE collection_id = collections.id) AS book_count
               FROM collections WHERE id = ?`
            : type === "tag"
              ? `SELECT id, name, color, created_at, updated_at, revision, deleted_at,
                   (SELECT count(*) FROM book_tags WHERE tag_id = tags.id) AS book_count,
                   (SELECT count(*) FROM highlight_tags WHERE tag_id = tags.id) AS highlight_count
                 FROM tags WHERE id = ?`
              : type === "thread"
                ? `SELECT id, name, description, created_at, updated_at, revision, deleted_at,
                     (SELECT count(*) FROM thread_highlights WHERE thread_id = threads.id) AS passage_count
                   FROM threads WHERE id = ?`
                : type === "work-link"
                  ? `SELECT id, kind, from_work_id, to_work_id, season, number, disc, position,
                       created_at, updated_at, revision, deleted_at FROM work_links WHERE id = ?`
                  : type === "setting"
                    ? "SELECT id, key, value_json, created_at, updated_at, revision FROM settings WHERE id = ?"
                    : `SELECT id, local_day, timezone, highlight_id, candidate_digest, recent_highlight_ids_json,
                     selected_at, updated_at, revision, created_at
                   FROM daily_selections WHERE id = ?`;
    const current = this.#database.prepare(query).get(id) as { revision: number } | undefined;
    // A pick retired by a winning same-day pick from another device is gone;
    // its pending writes are superseded, not an error.
    if (!current && type === "daily-selection") return undefined;
    if (!current) throw new Error("A pending sync entry refers to a missing local entity");
    if (entries.some((entry) => entry.revision > current.revision)) {
      throw new Error("A pending sync entry is newer than its local entity");
    }
    const writer = this.#database.prepare(
      `SELECT device_id FROM sync_outbox
       WHERE entity_type = ? AND entity_id = ? AND revision = ?
       ORDER BY sequence DESC LIMIT 1`,
    ).get(type, id, current.revision) as { device_id: string } | undefined;
    if (!writer) return undefined;
    const claim = { deviceId: writer.device_id, deviceRevision: current.revision };
    let change: SyncedChange;
    if (type === "book") {
      const row = current as BookRow & { deleted_at: number | null; medium: string; release_year: number | null; details_json: string; pinned_highlight_id: string | null };
      const organization = row.deleted_at === null ? this.#getBookOrganization(row.id as BookId) : undefined;
      const book = mapBook(row);
      const details = JSON.parse(row.details_json) as object;
      const work = includesSyncedWorkFields(row.medium, row.release_year ?? undefined, details, row.pinned_highlight_id)
        ? normalizeSyncedWork(book, {
          medium: row.medium, ...(row.release_year === null ? {} : { releaseYear: row.release_year }), details,
          ...(row.pinned_highlight_id ? { pinnedHighlightId: row.pinned_highlight_id } : {}),
        })
        : undefined;
      const statusEvents = row.deleted_at === null ? this.#database.prepare(
        `SELECT id, book_id, status, source, changed_at, completed_on, book_revision
         FROM reading_status_events WHERE book_id = ? ORDER BY changed_at, sequence LIMIT ?`,
      ).all(row.id, MAX_SYNCED_STATUS_EVENTS_PER_BOOK + 1) as unknown as ReadingStatusEventRow[] : [];
      if (statusEvents.length > MAX_SYNCED_STATUS_EVENTS_PER_BOOK) throw new Error("A book's reading history is too long to synchronize");
      change = row.deleted_at !== null
        ? { entityType: "book", operation: "tombstone", ...claim, entityId: row.id as BookId }
        : { entityType: "book", operation: "upsert", ...claim, book, ...(work ? { work } : {}),
            collectionIds: organization?.collectionIds ?? [], tagIds: organization?.tagIds ?? [],
            statusEvents: statusEvents.map(mapReadingStatusEvent) };
    } else if (type === "highlight") {
      const row = current as HighlightRow & { archived: number; deleted: number; work_medium: WorkMedium };
      // SyncedChange has no archived passage, and replay would unarchive it on
      // every other device. Nothing in this build archives a passage, so this
      // is fail-closed protection for legacy rows rather than a normal path.
      if (row.archived === 1 && row.deleted !== 1) throw new Error("An archived passage cannot be synchronized yet");
      const tagIds = this.#database.prepare(
        "SELECT tag_id FROM highlight_tags WHERE highlight_id = ? ORDER BY tag_id",
      ).all(id) as unknown as Array<{ tag_id: TagId }>;
      const threadIds = this.#database.prepare(
        "SELECT thread_id FROM thread_highlights WHERE highlight_id = ? ORDER BY thread_id",
      ).all(id) as unknown as Array<{ thread_id: ThreadId }>;
      const location = row.deleted === 0 && typeof row.location_json === "string"
        ? normalizeQuoteLocation(row.work_medium, JSON.parse(row.location_json)) : undefined;
      change = row.deleted === 1
        ? { entityType: "highlight", operation: "tombstone", ...claim, entityId: row.id as HighlightId, bookId: row.book_id as BookId }
        : { entityType: "highlight", operation: "upsert", ...claim, highlight: {
          id: row.id as HighlightId,
          bookId: row.book_id as BookId,
          text: row.text,
          ...(row.source_location ? { sourceLocation: row.source_location } : {}),
          ...(location ? { location } : {}),
          ...(row.colour ? { colour: row.colour } : {}),
          ...(row.source_created_at !== null ? { sourceCreatedAt: row.source_created_at } : {}),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          revision: row.revision,
        }, tagIds: tagIds.map(({ tag_id }) => tag_id), threadIds: threadIds.map(({ thread_id }) => thread_id) };
    } else if (type === "note") {
      const row = current as NoteRow & { deleted: number };
      change = row.deleted === 1
        ? { entityType: "note", operation: "tombstone", ...claim, entityId: row.id as NoteId, bookId: row.book_id as BookId }
        : { entityType: "note", operation: "upsert", ...claim, note: mapNote(row),
            ...(this.capabilities.reflectionMembership ? noteMembershipIds(this.#database, row.id) : {}) };
    } else if (type === "collection") {
      const row = current as CollectionRow & { deleted_at: number | null };
      change = row.deleted_at !== null
        ? { entityType: "collection", operation: "tombstone", ...claim, entityId: row.id as CollectionId }
        : { entityType: "collection", operation: "upsert", ...claim, collection: mapCollection(row) };
    } else if (type === "tag") {
      const row = current as TagRow & { deleted_at: number | null };
      change = row.deleted_at !== null
        ? { entityType: "tag", operation: "tombstone", ...claim, entityId: row.id as TagId }
        : { entityType: "tag", operation: "upsert", ...claim, tag: mapTag(row) };
    } else if (type === "thread") {
      const row = current as ThreadRow & { deleted_at: number | null };
      change = row.deleted_at !== null
        ? { entityType: "thread", operation: "tombstone", ...claim, entityId: row.id as ThreadId }
        : { entityType: "thread", operation: "upsert", ...claim, thread: mapThread(row) };
    } else if (type === "work-link") {
      const row = current as LinkRow & { deleted_at: number | null };
      change = row.deleted_at !== null
        ? { entityType: "work-link", operation: "tombstone", ...claim, entityId: row.id as WorkLinkId }
        : { entityType: "work-link", operation: "upsert", ...claim, link: mapLink(row) };
    } else if (type === "setting") {
      const row = current as { id: string; key: LibrarySettingKey; value_json: string; created_at: number; updated_at: number; revision: number };
      change = { entityType: "setting", operation: "upsert", ...claim, setting: { id: row.id, key: row.key,
        value: JSON.parse(row.value_json) as LibrarySetting["value"], createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision } };
    } else {
      const row = current as DailySelectionRow;
      change = { entityType: "daily-selection", operation: "upsert", ...claim,
        dailySelection: { ...mapDailySelection(row), createdAt: Number(row.created_at ?? row.selected_at) } };
    }
    // Providers validate the same shape; failing here keeps a corrupt local row
    // from leaving the process at all.
    validateIncomingChange(change, this.capabilities);
    return change;
  }

  /** Oldest pending sequence, when the entity's current state is a pending local write. */
  #pendingLocalWrite(type: SyncedEntityType, id: string): number | undefined {
    const row = this.#database.prepare(
      `SELECT min(outbox.sequence) AS first,
         max(CASE WHEN outbox.revision = current.revision THEN 1 ELSE 0 END) AS current_is_pending
       FROM sync_outbox AS outbox
       JOIN (SELECT revision FROM ${SYNCED_ENTITY_TABLE[type]} WHERE id = ?) AS current
       WHERE outbox.entity_type = ? AND outbox.entity_id = ? AND outbox.acknowledged_at IS NULL`,
    ).get(id, type, id) as { first: number | null; current_is_pending: number | null } | undefined;
    return row && row.first !== null && row.current_is_pending === 1 ? row.first : undefined;
  }

  acknowledgeSyncChanges(
    submitted: readonly SyncOutboxEntry[],
    acknowledgement: SyncAcknowledgement,
  ): void {
    assertSyncAcknowledgement(submitted, acknowledgement);
    if (acknowledgement.operationIds.length === 0) return;
    const acknowledged = new Set(acknowledgement.operationIds);
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      for (const entry of submitted) {
        const operationId = `${entry.deviceId}:${entry.sequence}`;
        if (!acknowledged.has(operationId)) continue;
        const result = this.#database.prepare(
          `UPDATE sync_outbox SET acknowledged_at = ?
           WHERE sequence = ? AND device_id = ? AND entity_type = ? AND entity_id = ?
             AND revision = ? AND operation = ? AND acknowledged_at IS NULL`,
        ).run(now, entry.sequence, entry.deviceId, entry.entityType, entry.entityId, entry.revision, entry.operation);
        if (Number(result.changes) !== 1) throw new Error("Sync acknowledgement no longer matches local outbox");
      }
      // An acknowledged write is only needed while it is its entity's newest:
      // that row is how incoming replay recognises this device's claim to the
      // current state. Older acknowledged rows are history nothing reads, and
      // AUTOINCREMENT keeps their sequences from ever being reused.
      const compact = this.#database.prepare(
        `DELETE FROM sync_outbox
         WHERE entity_type = ? AND entity_id = ? AND acknowledged_at IS NOT NULL
           AND sequence < (SELECT max(sequence) FROM sync_outbox WHERE entity_type = ? AND entity_id = ?)`,
      );
      const entities = new Set(submitted.filter((entry) => acknowledged.has(`${entry.deviceId}:${entry.sequence}`))
        .map((entry) => JSON.stringify([entry.entityType, entry.entityId])));
      for (const key of entities) {
        const [entityType, entityId] = JSON.parse(key) as [string, string];
        compact.run(entityType, entityId, entityType, entityId);
      }
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Restore is a replacement of local history, never an incremental sync event.
   * Keep this separate from future remote-page application so restore cannot
   * inherit an obsolete cursor or resend another installation's outbox entries.
   */
  resetSyncStateAfterRestore(): void {
    resetSyncStateForRestore(this.#database);
  }

  /**
   * Give a library that needs a snapshot its provider cursor, and queue every
   * current entity so the provider can be rebuilt from any surviving replica
   * (ADR 0005).
   * A new library, a restored one, and one whose cursor the provider no longer
   * recognises all start here; afterwards the ordinary push and pull converge,
   * with (revision, device) ordering deciding any entity both sides hold and
   * differing bodies preserved for review rather than lost.
   *
   * A replica may be the only surviving copy after provider loss, so incoming
   * state cannot be omitted. It is replayed as a local snapshot claim; normal
   * deterministic conflict handling still preserves a differing provider body.
   */
  bootstrapSync(cursor: SyncCursor): { readonly enqueued: number } {
    if (!Number.isSafeInteger(cursor.generation) || cursor.generation < 1 ||
        !Number.isSafeInteger(cursor.afterSequence) || cursor.afterSequence < 0) {
      throw new Error("Sync bootstrap cursor is invalid");
    }
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      requireCurrentWorkSync(this.#database, this.capabilities);
      const state = this.#database.prepare(
        "SELECT device_id, snapshot_required FROM sync_state WHERE singleton = 1",
      ).get() as { device_id: string; snapshot_required: number } | undefined;
      if (!state) throw new Error("Local synchronization state is unavailable");
      if (state.snapshot_required !== 1) throw new Error("This library already has a sync cursor");
      let enqueued = 0;
      // Collections, tags and threads go first. A page is sent with whatever its
      // records need that is still queued, so queued last they would go out
      // again with every page.
      for (const [type, table, deleted] of [
        ["collection", "collections", "deleted_at IS NOT NULL"],
        ["tag", "tags", "deleted_at IS NOT NULL"],
        ["thread", "threads", "deleted_at IS NOT NULL"],
        ["book", "books", "deleted_at IS NOT NULL"],
        // Nothing in this build archives a passage, and sending one would
        // unarchive it elsewhere, so an archived passage is left out.
        ["highlight", "highlights", "deleted = 1"],
        ["note", "notes", "deleted = 1"],
        ["daily-selection", "daily_selections", "0"],
        ["work-link", "work_links", "deleted_at IS NOT NULL"],
        ["setting", "settings", "0"],
      ] as const) {
        // Only library settings sync; older device-only keys may share the table.
        const scope = type === "highlight" ? "entity.archived = 0 AND "
          : type === "setting" ? `entity.key IN (${SYNCED_SETTING_KEYS}) AND ` : "";
        const result = this.#database.prepare(
          `INSERT INTO sync_outbox (device_id, entity_type, entity_id, revision, operation, created_at)
           SELECT ?, ?, entity.id, entity.revision,
                  CASE WHEN ${deleted} THEN 'tombstone' ELSE 'upsert' END, ?
           FROM ${table} AS entity
           WHERE ${scope}NOT EXISTS (
               SELECT 1 FROM sync_outbox AS pending
               WHERE pending.entity_type = ? AND pending.entity_id = entity.id
                 AND pending.revision = entity.revision AND pending.acknowledged_at IS NULL
             )
           ORDER BY entity.created_at, entity.id`,
        ).run(state.device_id, type, now, type);
        enqueued += Number(result.changes);
      }
      this.#database.prepare(
        `UPDATE sync_state SET remote_generation = ?, remote_sequence = ?, remote_checkpoint = ?, snapshot_required = 0, updated_at = ?
         WHERE singleton = 1`,
      ).run(cursor.generation, cursor.afterSequence, cursor.checkpoint ?? null, now);
      this.#database.exec("COMMIT");
      return { enqueued };
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Forget a cursor the provider no longer recognises, so the next sync pass
   * rebuilds through `bootstrapSync`. Unlike a restore, the library's history
   * is unchanged: pending work stays queued, and incoming claims stay, so state
   * another device wrote is never re-sent as this device's.
   */
  requireSyncSnapshot(): void {
    const result = this.#database.prepare(
      `UPDATE sync_state SET remote_generation = NULL, remote_sequence = 0, remote_checkpoint = NULL, snapshot_required = 1, updated_at = ?
       WHERE singleton = 1`,
    ).run(Date.now());
    if (Number(result.changes) !== 1) throw new Error("Local synchronization state is unavailable");
  }

  /** Apply one provider change and advance its cursor without echoing an outbox row. */
  applyIncomingSyncedChange(input: ApplyIncomingSyncChange): SyncedChangeOutcome {
    validateCursorAdvance(input.expectedCursor, input.nextCursor);
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 1 ||
        input.nextCursor.afterSequence !== input.sequence) {
      throw new Error("Incoming sync change sequence does not match its cursor");
    }
    validateIncomingChange(input.change, this.capabilities);
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      requireCurrentWorkSync(this.#database, this.capabilities);
      const state = this.#database.prepare(
        `SELECT device_id, remote_generation, remote_sequence, remote_checkpoint, snapshot_required
         FROM sync_state WHERE singleton = 1`,
      ).get() as { device_id: string; remote_generation: number | null; remote_sequence: number; remote_checkpoint: string | null; snapshot_required: number } | undefined;
      if (!state || state.snapshot_required === 1 || state.remote_generation !== input.expectedCursor.generation ||
          state.remote_sequence !== input.expectedCursor.afterSequence ||
          (state.remote_checkpoint ?? undefined) !== input.expectedCursor.checkpoint) {
        throw new Error("Incoming sync cursor no longer matches local state");
      }
      const lastQueued = this.#lastQueuedSequence();
      // Outbox triggers are deliberately state-gated. Removing this singleton
      // inside the same transaction suppresses echo operations; rollback puts
      // it back if any entity, conflict, or cursor write fails.
      this.#database.prepare("DELETE FROM sync_state WHERE singleton = 1").run();
      const outcome = this.#applyIncomingChange(input.change);
      this.#database.prepare(
        `INSERT INTO sync_state
          (singleton, device_id, remote_generation, remote_sequence, remote_checkpoint, snapshot_required, updated_at)
         VALUES (1, ?, ?, ?, ?, 0, ?)`,
      ).run(state.device_id, input.nextCursor.generation, input.nextCursor.afterSequence, input.nextCursor.checkpoint ?? null, Date.now());
      if (this.#lastQueuedSequence() !== lastQueued) throw new Error("Incoming sync change attempted to append to the outbox");
      this.#database.exec("COMMIT");
      return outcome;
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  /** The newest sequence the outbox has given out. Counting its rows instead would read them all for every change received. */
  #lastQueuedSequence(): number {
    return (this.#database.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'sync_outbox'").get() as { seq: number } | undefined)?.seq ?? 0;
  }

  #applyIncomingChange(change: SyncedChange): SyncedChangeOutcome {
    const parentId = syncedParentBookId(change);
    // A snapshot can contain old child claims after its book tombstone. They
    // must not block a fresh replica or recreate writing under a deleted item.
    if (parentId && this.#incomingEntity("book", parentId)?.deleted) return "superseded";
    if (syncedLinkedWorkIds(change).some((id) => this.#incomingEntity("book", id)?.deleted)) return "superseded";
    const entityId = syncedEntityId(change);
    const current = this.#incomingEntity(change.entityType, entityId);
    const recordedWriter = this.#database.prepare(
      `SELECT device_id, device_revision, operation, entity_revision
       FROM sync_incoming_writers WHERE entity_type = ? AND entity_id = ?`,
    ).get(change.entityType, entityId) as { device_id: string; device_revision: number; operation: "upsert" | "tombstone"; entity_revision: number } | undefined;
    const incomingBody = syncedBody(change);
    const recordedWriterMatches = Boolean(recordedWriter && current && recordedWriter.entity_revision === current.revision &&
      ((recordedWriter.operation === "upsert" && !current.deleted) || (recordedWriter.operation === "tombstone" && current.deleted)));
    const localWriter = current && !recordedWriterMatches ? this.#database.prepare(
      `SELECT device_id, revision AS device_revision, operation, revision AS entity_revision
       FROM sync_outbox
       WHERE entity_type = ? AND entity_id = ? AND revision = ?
       ORDER BY sequence DESC LIMIT 1`,
    ).get(change.entityType, entityId, current.revision) as
      { device_id: string; device_revision: number; operation: "upsert" | "tombstone"; entity_revision: number } | undefined : undefined;
    // A local interactive write supersedes the last incoming claim. Its outbox
    // row is the durable causal identity that the provider will receive.
    const writer = recordedWriterMatches ? recordedWriter : localWriter;
    const writerMatches = recordedWriterMatches || localWriter !== undefined;
    if (change.operation === "upsert" && current?.deleted && !writerMatches) {
      this.#mergeSupersededStatusEvents(change);
      if ((change.entityType === "highlight" || change.entityType === "note") && incomingBody) {
        this.#preserveIncomingConflict(change, incomingBody, undefined, change.deviceId, change.deviceRevision, "upsert", "tombstone", current.bookId);
      }
      this.#writeIncomingWriter(change, entityId, "tombstone", current.revision);
      return "superseded";
    }
    if (writer && !incomingWriterWins(change, writer)) {
      this.#mergeSupersededStatusEvents(change);
      if ((change.entityType === "highlight" || change.entityType === "note") && incomingBody && incomingBody !== current?.body &&
          !causallySuperseded(change.deviceId, change.deviceRevision, writer.device_id, writer.device_revision) &&
          !causallySuperseded(change.deviceId, change.deviceRevision,
            recordedWriter?.device_id, recordedWriter?.device_revision)) {
        this.#preserveIncomingConflict(change, incomingBody, current?.deleted ? undefined : current?.body,
          change.deviceId, change.deviceRevision, change.operation, writer.operation, current?.bookId);
      }
      return "superseded";
    }
    if ((change.entityType === "highlight" || change.entityType === "note") && current?.body && !current.deleted && current.body !== incomingBody &&
        !(writerMatches && writer?.device_id === change.deviceId && writer.device_revision <= change.deviceRevision)) {
      this.#preserveIncomingConflict(change, current.body, incomingBody, writer?.device_id, writer?.device_revision,
        writer?.operation ?? "upsert", change.operation, current.bookId);
    }
    const now = Date.now();
    let revision: number;
    if (change.entityType === "book") revision = this.#applyIncomingBook(change, current, now);
    else if (change.entityType === "highlight") revision = this.#applyIncomingHighlight(change, current, now);
    else if (change.entityType === "note") revision = this.#applyIncomingNote(change, current, now);
    else if (change.entityType === "collection") revision = this.#applyIncomingCollection(change, current, now);
    else if (change.entityType === "tag") revision = this.#applyIncomingTag(change, current, now);
    else if (change.entityType === "thread") revision = this.#applyIncomingThread(change, current, now);
    else if (change.entityType === "work-link") revision = this.#applyIncomingWorkLink(change, current, now);
    else if (change.entityType === "setting") revision = this.#applyIncomingSetting(change, current, now);
    else revision = this.#applyIncomingDailySelection(change, current, now);
    this.#writeIncomingWriter(change, entityId, change.operation, revision);
    return "applied";
  }

  #incomingEntity(entityType: SyncedEntityType, entityId: string): { revision: number; deleted: boolean; body?: string; bookId?: string } | undefined {
    if (entityType === "book") {
      const row = this.#database.prepare("SELECT revision, deleted_at FROM books WHERE id = ?").get(entityId) as { revision: number; deleted_at: number | null } | undefined;
      if (row) return { revision: row.revision, deleted: row.deleted_at !== null };
    } else if (entityType === "highlight" || entityType === "note") {
      const row = this.#database.prepare(`SELECT revision, deleted, book_id, ${entityType === "highlight" ? "text" : "markdown"} AS body
        FROM ${entityType === "highlight" ? "highlights" : "notes"} WHERE id = ?`).get(entityId) as
        { revision: number; deleted: number; book_id: string; body: string } | undefined;
      if (row) return { revision: row.revision, deleted: row.deleted === 1, body: row.body, bookId: row.book_id };
    } else if (entityType === "daily-selection" || entityType === "setting") {
      const row = this.#database.prepare(`SELECT revision FROM ${SYNCED_ENTITY_TABLE[entityType]} WHERE id = ?`).get(entityId) as
        { revision: number } | undefined;
      if (row) return { revision: row.revision, deleted: false };
    } else {
      const row = this.#database.prepare(
        `SELECT revision, deleted_at FROM ${SYNCED_ENTITY_TABLE[entityType]} WHERE id = ?`,
      ).get(entityId) as { revision: number; deleted_at: number | null } | undefined;
      if (row) return { revision: row.revision, deleted: row.deleted_at !== null };
    }
    const tombstone = this.#database.prepare(
      "SELECT revision, book_id FROM sync_tombstones WHERE entity_type = ? AND entity_id = ?",
    ).get(entityType, entityId) as { revision: number; book_id: string } | undefined;
    return tombstone ? { revision: tombstone.revision, deleted: true, bookId: tombstone.book_id } : undefined;
  }

  #applyIncomingBook(
    change: Extract<SyncedChange, { entityType: "book" }>,
    current: { revision: number; deleted: boolean } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    if (change.operation === "tombstone") {
      return tombstoneBook(this.#database, entityId, current?.revision, now);
    }
    const collectionIds = activeOrTombstonedContainerIds(this.#database, "collection", change.collectionIds);
    const tagIds = activeOrTombstonedContainerIds(this.#database, "tag", change.tagIds);
    const metadata = normalizeBookMetadata(change.book);
    const completedOn = change.book.status === "finished" ? validateCompletionDate(change.book.completedOn) ?? null : null;
    // A plain root payload is a book. When the winning payload moves the work
    // to another medium, its quotes and links are made to fit first.
    const work = change.work === undefined ? undefined : normalizeSyncedWork(change.book, change.work);
    const medium = work?.medium ?? "book";
    const stored = this.#database.prepare("SELECT medium FROM books WHERE id = ?").get(entityId) as { medium: WorkMedium } | undefined;
    if (stored && stored.medium !== medium) conformWorkToMedium(this.#database, entityId as BookId, stored.medium, medium, now);
    const releaseYear = work?.releaseYear ?? null;
    const details = JSON.stringify(work?.details ?? {});
    // Kept even when its quote has not arrived yet; reads show it once the quote is live.
    const pinnedHighlightId = work?.pinnedHighlightId ?? null;
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.book.revision);
    if (current) {
      this.#database.prepare(
        `UPDATE books SET title = ?, authors_json = ?, description = ?, publisher = ?, series = ?,
           series_number = ?, language = ?, isbn13 = ?, cover_url = ?, status = ?, completed_on = ?,
           archived = ?, medium = ?, release_year = ?, details_json = ?, pinned_highlight_id = ?, deleted_at = NULL, updated_at = ?, revision = ? WHERE id = ?`,
      ).run(metadata.title, JSON.stringify(metadata.authors), metadata.description ?? null, metadata.publisher ?? null,
        metadata.series ?? null, metadata.seriesNumber ?? null, metadata.language ?? null, metadata.isbn13 ?? null,
        metadata.coverUrl ?? null, change.book.status, completedOn, change.book.archived ? 1 : 0, medium, releaseYear, details,
        pinnedHighlightId, now, revision, entityId);
    } else {
      this.#database.prepare(
        `INSERT INTO books
          (id, title, authors_json, description, publisher, series, series_number, language, isbn13, cover_url,
           status, completed_on, archived, medium, release_year, details_json, pinned_highlight_id, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(entityId, metadata.title, JSON.stringify(metadata.authors), metadata.description ?? null, metadata.publisher ?? null,
        metadata.series ?? null, metadata.seriesNumber ?? null, metadata.language ?? null, metadata.isbn13 ?? null,
        metadata.coverUrl ?? null, change.book.status, completedOn, change.book.archived ? 1 : 0,
        medium, releaseYear, details, pinnedHighlightId, validIncomingEpoch(change.book.createdAt), now, revision);
    }
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'book' AND entity_id = ?").run(entityId);
    this.#database.prepare("DELETE FROM collection_books WHERE book_id = ?").run(entityId);
    this.#database.prepare("DELETE FROM book_tags WHERE book_id = ?").run(entityId);
    const insertCollection = this.#database.prepare(
      "INSERT INTO collection_books (collection_id, book_id, created_at) VALUES (?, ?, ?)",
    );
    for (const collectionId of collectionIds) insertCollection.run(collectionId, entityId, now);
    const insertTag = this.#database.prepare("INSERT INTO book_tags (tag_id, book_id, created_at) VALUES (?, ?, ?)");
    for (const tagId of tagIds) insertTag.run(tagId, entityId, now);
    this.#mergeIncomingStatusEvents(entityId, change.statusEvents, true);
    return revision;
  }

  /**
   * History is a grow-only set: a losing book change still contributes the
   * events it carries, so concurrent status changes on two devices both
   * survive. It may not move an event, because a stale snapshot of a merged
   * book would otherwise pull events back to it.
   */
  #mergeSupersededStatusEvents(change: SyncedChange): void {
    if (change.entityType !== "book" || change.operation !== "upsert" || !change.statusEvents?.length) return;
    if (!this.#database.prepare("SELECT 1 FROM books WHERE id = ?").get(change.book.id)) return;
    this.#mergeIncomingStatusEvents(change.book.id, change.statusEvents, false);
  }

  #mergeIncomingStatusEvents(bookId: string, events: readonly ReadingStatusEvent[] | undefined, allowMove: boolean): void {
    if (!events?.length) return;
    const existing = this.#database.prepare("SELECT book_id FROM reading_status_events WHERE id = ?");
    const insert = this.#database.prepare(
      `INSERT INTO reading_status_events (id, book_id, status, source, changed_at, completed_on, book_revision)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const move = this.#database.prepare("UPDATE reading_status_events SET book_id = ? WHERE id = ?");
    for (const event of events) {
      const row = existing.get(event.id) as { book_id: string } | undefined;
      if (!row) {
        insert.run(event.id, bookId, event.status, event.source, event.changedAt, event.completedOn ?? null, event.bookRevision);
      } else if (allowMove && row.book_id !== bookId) {
        move.run(bookId, event.id);
      }
    }
  }

  #applyIncomingHighlight(
    change: Extract<SyncedChange, { entityType: "highlight" }>,
    current: { revision: number; deleted: boolean; body?: string; bookId?: string } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    const bookId = change.operation === "upsert" ? change.highlight.bookId : current?.bookId ?? change.bookId;
    if (change.operation === "tombstone") {
      const revision = current ? current.revision + 1 : nextTombstoneRevision(this.#database, "highlight", entityId, 1);
      if (current) this.#database.prepare(
        "UPDATE highlights SET deleted = 1, deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?",
      ).run(now, now, revision, entityId);
      this.#database.prepare("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?").run(entityId);
      this.#database.prepare(
        "UPDATE import_conflicts SET status = 'superseded' WHERE highlight_id = ? AND status = 'pending'",
      ).run(entityId);
      // The tombstone itself tells replicas the passage left its threads and
      // tags. Revising those containers here would leave revisions no device
      // claims, so a later stale change could overwrite them unchecked.
      this.#database.prepare("DELETE FROM thread_highlights WHERE highlight_id = ?").run(entityId);
      this.#database.prepare("DELETE FROM highlight_tags WHERE highlight_id = ?").run(entityId);
      writeTombstone(this.#database, "highlight", entityId, bookId, revision, now);
      return revision;
    }
    requireIncomingParent(this.#database, bookId);
    const tagIds = activeOrTombstonedContainerIds(this.#database, "tag", change.tagIds);
    // Absent membership comes only from an older provider: keep local links.
    const threadIds = change.threadIds === undefined
      ? undefined
      : activeOrTombstonedContainerIds(this.#database, "thread", change.threadIds);
    const colour = normalizeHighlightColour(change.highlight.colour);
    const previous = this.#database.prepare("SELECT text, source_location, location_json FROM highlights WHERE id = ?").get(entityId) as { text: string; source_location: string | null; location_json: string | null } | undefined;
    const text = requiredText(change.highlight.text, "Highlight", 100_000);
    const sourceLocation = optionalText(change.highlight.sourceLocation, 2_000);
    const { medium } = this.#database.prepare("SELECT medium FROM books WHERE id = ?").get(bookId) as { medium: WorkMedium };
    const location = normalizeQuoteLocation(medium, change.highlight.location);
    const locationJson = location ? JSON.stringify(location) : null;
    validIncomingEpoch(change.highlight.sourceCreatedAt, true);
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.highlight.revision);
    if (current) this.#database.prepare(
      `UPDATE highlights SET book_id = ?, text = ?, source_location = ?, source_created_at = ?, location_json = ?, archived = 0,
       deleted = 0, deleted_at = NULL, updated_at = ?, revision = ? WHERE id = ?`,
    ).run(bookId, text, sourceLocation ?? null, change.highlight.sourceCreatedAt ?? null, locationJson, now, revision, entityId);
    else this.#database.prepare(
      `INSERT INTO highlights
        (id, book_id, text, source_location, source_created_at, location_json, archived, deleted, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
    ).run(entityId, bookId, text, sourceLocation ?? null, change.highlight.sourceCreatedAt ?? null, locationJson,
      validIncomingEpoch(change.highlight.createdAt), now, revision);
    if (!previous || previous.text !== text || previous.source_location !== (sourceLocation ?? null) || previous.location_json !== locationJson) {
      this.#database.prepare("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?").run(entityId);
    }
    if (colour) this.#database.prepare("UPDATE highlights SET colour = ? WHERE id = ?").run(colour, entityId);
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'highlight' AND entity_id = ?").run(entityId);
    this.#database.prepare("DELETE FROM highlight_tags WHERE highlight_id = ?").run(entityId);
    const insertTag = this.#database.prepare(
      "INSERT INTO highlight_tags (tag_id, highlight_id, created_at) VALUES (?, ?, ?)",
    );
    for (const tagId of tagIds) insertTag.run(tagId, entityId, now);
    if (threadIds === undefined) return revision;
    // Keep each surviving membership's original added time; only new ones get now.
    const keptThreads = new Map((this.#database.prepare(
      "SELECT thread_id, added_at FROM thread_highlights WHERE highlight_id = ?",
    ).all(entityId) as unknown as Array<{ thread_id: string; added_at: number }>).map((row) => [row.thread_id, row.added_at]));
    this.#database.prepare("DELETE FROM thread_highlights WHERE highlight_id = ?").run(entityId);
    const insertThread = this.#database.prepare(
      "INSERT INTO thread_highlights (thread_id, highlight_id, added_at) VALUES (?, ?, ?)",
    );
    for (const threadId of threadIds) insertThread.run(threadId, entityId, keptThreads.get(threadId) ?? now);
    return revision;
  }

  #applyIncomingNote(
    change: Extract<SyncedChange, { entityType: "note" }>,
    current: { revision: number; deleted: boolean; body?: string; bookId?: string } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    const bookId = change.operation === "upsert" ? change.note.bookId : current?.bookId ?? change.bookId;
    if (change.operation === "tombstone") {
      const revision = current ? current.revision + 1 : nextTombstoneRevision(this.#database, "note", entityId, 1);
      const importedAttachment = this.#database.prepare(
        "SELECT highlight_id FROM notes WHERE id = ? AND origin = 'import'",
      ).get(entityId) as { highlight_id: string | null } | undefined;
      if (current) this.#database.prepare(
        "UPDATE notes SET deleted = 1, deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?",
      ).run(now, now, revision, entityId);
      this.#database.prepare("UPDATE source_annotations SET detached = 1 WHERE note_id = ?").run(entityId);
      if (importedAttachment?.highlight_id) {
        this.#database.prepare("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?")
          .run(importedAttachment.highlight_id);
      }
      this.#database.prepare(
        "UPDATE import_conflicts SET status = 'superseded' WHERE note_id = ? AND status = 'pending'",
      ).run(entityId);
      // As with passages, the tombstone tells replicas the reflection left its containers.
      this.#database.prepare("DELETE FROM note_tags WHERE note_id = ?").run(entityId);
      this.#database.prepare("DELETE FROM thread_notes WHERE note_id = ?").run(entityId);
      writeTombstone(this.#database, "note", entityId, bookId, revision, now);
      return revision;
    }
    requireIncomingParent(this.#database, bookId);
    if (change.note.highlightId && ((change.tagIds?.length ?? 0) > 0 || (change.threadIds?.length ?? 0) > 0)) {
      throw new Error("Only a reflection can join tags and threads");
    }
    // Absent membership comes only from an older provider: keep local links.
    const tagIds = change.tagIds === undefined ? undefined : activeOrTombstonedContainerIds(this.#database, "tag", change.tagIds);
    const threadIds = change.threadIds === undefined ? undefined : activeOrTombstonedContainerIds(this.#database, "thread", change.threadIds);
    if (change.note.highlightId) {
      const highlight = this.#database.prepare(
        "SELECT book_id FROM highlights WHERE id = ? AND deleted = 0",
      ).get(change.note.highlightId) as { book_id: string } | undefined;
      if (!highlight || highlight.book_id !== bookId) throw new Error("Incoming note's highlight no longer exists");
      const count = Number((this.#database.prepare(
        "SELECT count(*) AS count FROM notes WHERE highlight_id = ? AND deleted = 0 AND id != ?",
      ).get(change.note.highlightId, entityId) as { count: number }).count);
      if (count >= MAX_NOTES_PER_HIGHLIGHT) throw new Error(`A passage can have at most ${MAX_NOTES_PER_HIGHLIGHT} active notes`);
    }
    const markdown = requiredNote(change.note.markdown);
    const importedAttachment = this.#database.prepare(
      "SELECT highlight_id FROM notes WHERE id = ? AND origin = 'import'",
    ).get(entityId) as { highlight_id: string | null } | undefined;
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.note.revision);
    if (current) this.#database.prepare(
      `UPDATE notes SET book_id = ?, highlight_id = ?, markdown = ?, origin = ?, deleted = 0,
       deleted_at = NULL, updated_at = ?, revision = ? WHERE id = ?`,
    ).run(bookId, change.note.highlightId ?? null, markdown, change.note.origin, now, revision, entityId);
    else this.#database.prepare(
      `INSERT INTO notes (id, book_id, highlight_id, markdown, origin, deleted, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    ).run(entityId, bookId, change.note.highlightId ?? null, markdown, change.note.origin,
      validIncomingEpoch(change.note.createdAt), now, revision);
    this.#database.prepare("UPDATE source_annotations SET detached = 1 WHERE note_id = ?").run(entityId);
    if (importedAttachment?.highlight_id) {
      this.#database.prepare("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?")
        .run(importedAttachment.highlight_id);
    }
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'note' AND entity_id = ?").run(entityId);
    if (tagIds) this.#replaceMembership("note_tags", "tag_id", "created_at", entityId, tagIds, now);
    if (threadIds) this.#replaceMembership("thread_notes", "thread_id", "added_at", entityId, threadIds, now);
    return revision;
  }

  /** Replace a reflection's membership in one container kind; surviving entries keep their original time. */
  #replaceMembership(table: "note_tags" | "thread_notes", column: "tag_id" | "thread_id", timestamp: "created_at" | "added_at",
    noteId: string, ids: readonly string[], now: number): void {
    const kept = new Map((this.#database.prepare(`SELECT ${column} AS id, ${timestamp} AS at FROM ${table} WHERE note_id = ?`)
      .all(noteId) as unknown as Array<{ id: string; at: number }>).map((row) => [row.id, row.at]));
    this.#database.prepare(`DELETE FROM ${table} WHERE note_id = ?`).run(noteId);
    const insert = this.#database.prepare(`INSERT INTO ${table} (${column}, note_id, ${timestamp}) VALUES (?, ?, ?)`);
    for (const id of ids) insert.run(id, noteId, kept.get(id) ?? now);
  }

  #applyIncomingCollection(
    change: Extract<SyncedChange, { entityType: "collection" }>,
    current: { revision: number; deleted: boolean } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    if (change.operation === "tombstone") {
      const revision = current ? current.revision + 1 : nextTombstoneRevision(this.#database, "collection", entityId, 1);
      if (current) this.#database.prepare(
        "UPDATE collections SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?",
      ).run(now, now, revision, entityId);
      this.#database.prepare("DELETE FROM collection_books WHERE collection_id = ?").run(entityId);
      writeTombstone(this.#database, "collection", entityId, entityId, revision, now);
      return revision;
    }
    const name = organizationName(change.collection.name, "Collection", 120);
    const description = organizationOptionalText(change.collection.description, "Collection description", 2_000);
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.collection.revision);
    if (current) this.#database.prepare(
      `UPDATE collections SET name = ?, normalized_name = ?, description = ?, deleted_at = NULL,
       updated_at = ?, revision = ? WHERE id = ?`,
    ).run(name, normalizeOrganizationName(name), description ?? null, now, revision, entityId);
    else this.#database.prepare(
      `INSERT INTO collections (id, name, normalized_name, description, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(entityId, name, normalizeOrganizationName(name), description ?? null,
      validIncomingEpoch(change.collection.createdAt), now, revision);
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'collection' AND entity_id = ?").run(entityId);
    return revision;
  }

  #applyIncomingTag(
    change: Extract<SyncedChange, { entityType: "tag" }>,
    current: { revision: number; deleted: boolean } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    if (change.operation === "tombstone") {
      const revision = current ? current.revision + 1 : nextTombstoneRevision(this.#database, "tag", entityId, 1);
      if (current) this.#database.prepare(
        "UPDATE tags SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?",
      ).run(now, now, revision, entityId);
      this.#database.prepare("DELETE FROM book_tags WHERE tag_id = ?").run(entityId);
      this.#database.prepare("DELETE FROM highlight_tags WHERE tag_id = ?").run(entityId);
      this.#database.prepare("DELETE FROM note_tags WHERE tag_id = ?").run(entityId);
      writeTombstone(this.#database, "tag", entityId, entityId, revision, now);
      return revision;
    }
    const name = organizationName(change.tag.name, "Tag", 80);
    const color = organizationOptionalText(change.tag.color, "Tag color", 32);
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.tag.revision);
    if (current) this.#database.prepare(
      `UPDATE tags SET name = ?, normalized_name = ?, color = ?, deleted_at = NULL,
       updated_at = ?, revision = ? WHERE id = ?`,
    ).run(name, normalizeOrganizationName(name), color ?? null, now, revision, entityId);
    else this.#database.prepare(
      `INSERT INTO tags (id, name, normalized_name, color, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(entityId, name, normalizeOrganizationName(name), color ?? null,
      validIncomingEpoch(change.tag.createdAt), now, revision);
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'tag' AND entity_id = ?").run(entityId);
    return revision;
  }

  #applyIncomingThread(
    change: Extract<SyncedChange, { entityType: "thread" }>,
    current: { revision: number; deleted: boolean } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    if (change.operation === "tombstone") {
      const revision = current ? current.revision + 1 : nextTombstoneRevision(this.#database, "thread", entityId, 1);
      if (current) this.#database.prepare(
        "UPDATE threads SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?",
      ).run(now, now, revision, entityId);
      // A thread never owns its passages: deleting it removes only memberships.
      this.#database.prepare("DELETE FROM thread_highlights WHERE thread_id = ?").run(entityId);
      this.#database.prepare("DELETE FROM thread_notes WHERE thread_id = ?").run(entityId);
      writeTombstone(this.#database, "thread", entityId, entityId, revision, now);
      return revision;
    }
    const name = organizationName(change.thread.name, "Thread", 120);
    const description = organizationOptionalText(change.thread.description, "Thread description", 1_000);
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.thread.revision);
    if (current) this.#database.prepare(
      `UPDATE threads SET name = ?, normalized_name = ?, description = ?, deleted_at = NULL,
       updated_at = ?, revision = ? WHERE id = ?`,
    ).run(name, normalizeOrganizationName(name), description ?? null, now, revision, entityId);
    else this.#database.prepare(
      `INSERT INTO threads (id, name, normalized_name, description, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(entityId, name, normalizeOrganizationName(name), description ?? null,
      validIncomingEpoch(change.thread.createdAt), now, revision);
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'thread' AND entity_id = ?").run(entityId);
    return revision;
  }

  /**
   * Two devices can link the same works, or file one episode under two shows,
   * while offline. The earlier link keeps that slot here exactly as on the
   * provider, and the other is retired as a tombstone, whichever arrives first.
   */
  #applyIncomingWorkLink(
    change: Extract<SyncedChange, { entityType: "work-link" }>,
    current: { revision: number } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    if (change.operation === "tombstone") return this.#tombstoneWorkLink(entityId, now);
    const incoming = change.link;
    const media = new Map((this.#database.prepare("SELECT id, medium FROM books WHERE id IN (?, ?) AND deleted_at IS NULL")
      .all(incoming.fromWorkId, incoming.toWorkId) as unknown as Array<{ id: string; medium: WorkMedium }>).map((row) => [row.id, row.medium]));
    const fromMedium = media.get(incoming.fromWorkId);
    const toMedium = media.get(incoming.toWorkId);
    if (!fromMedium || !toMedium) throw new Error("Incoming synced parent no longer exists");
    const link = normalizeWorkLinkBetween(incoming, fromMedium, toMedium);
    const claim = { id: entityId, createdAt: validIncomingEpoch(incoming.createdAt) };
    const holders = workLinkSlotHolders(link, toMedium, liveLinksInto(this.#database, link.toWorkId), entityId);
    const { keepsSlot, retire } = settleWorkLinkSlot(claim, holders.map(({ holder }) => holder));
    const retired = retire.map((id) => this.#tombstoneWorkLink(id, now));
    if (!keepsSlot) return retired[0]!;
    const stored = Boolean(this.#database.prepare("SELECT 1 FROM work_links WHERE id = ?").get(entityId));
    const revision = replicaRevision(current?.revision, change.deviceRevision, incoming.revision);
    const fields = [link.kind, link.fromWorkId, link.toWorkId, link.season ?? null, link.number ?? null, link.disc ?? null,
      link.position ?? null] as const;
    if (stored) this.#database.prepare(
      `UPDATE work_links SET kind = ?, from_work_id = ?, to_work_id = ?, season = ?, number = ?, disc = ?, position = ?,
       deleted_at = NULL, updated_at = ?, revision = ? WHERE id = ?`,
    ).run(...fields, now, revision, entityId);
    else this.#database.prepare(
      `INSERT INTO work_links (id, kind, from_work_id, to_work_id, season, number, disc, position, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(entityId, ...fields, claim.createdAt, now, revision);
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'work-link' AND entity_id = ?").run(entityId);
    return revision;
  }

  /** Last writer wins: the generic claim check has already decided this change outranks the local value. */
  #applyIncomingSetting(change: SyncedSettingUpsert, current: { revision: number } | undefined, now: number): number {
    const { id, key } = change.setting;
    const value = normalizeLibrarySetting(key, id, change.setting.value);
    const revision = replicaRevision(current?.revision, change.deviceRevision, change.setting.revision);
    this.#database.prepare(
      `INSERT INTO settings (id, key, value_json, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, revision = excluded.revision`,
    ).run(id, key, JSON.stringify(value), validIncomingEpoch(change.setting.createdAt), now, revision);
    return revision;
  }

  #tombstoneWorkLink(id: string, now: number): number {
    const row = this.#database.prepare("SELECT revision FROM work_links WHERE id = ?").get(id) as { revision: number } | undefined;
    const revision = row ? row.revision + 1 : nextTombstoneRevision(this.#database, "work-link", id, 1);
    if (row) this.#database.prepare("UPDATE work_links SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?").run(now, now, revision, id);
    writeTombstone(this.#database, "work-link", id, id, revision, now);
    return revision;
  }

  /**
   * One pick per (day, time zone). When two devices picked offline, the
   * earlier pick (then the lower ID) keeps the slot everywhere and the other
   * is retired as a tombstone, whichever arrives first.
   */
  #applyIncomingDailySelection(
    change: Extract<SyncedChange, { entityType: "daily-selection" }>,
    current: { revision: number; deleted: boolean } | undefined,
    now: number,
  ): number {
    const entityId = syncedEntityId(change);
    const retire = (id: string, revision: number | undefined): number => {
      this.#database.prepare("DELETE FROM daily_selections WHERE id = ?").run(id);
      const tombstoneRevision = revision ?? nextTombstoneRevision(this.#database, "daily-selection", id, 1);
      writeTombstone(this.#database, "daily-selection", id, id, tombstoneRevision, now);
      return tombstoneRevision;
    };
    if (change.operation === "tombstone") return retire(entityId, current && !current.deleted ? current.revision + 1 : undefined);
    const incoming = change.dailySelection;
    const occupant = this.#database.prepare(
      "SELECT id, revision, created_at, selected_at FROM daily_selections WHERE local_day = ? AND timezone = ? AND id != ?",
    ).get(incoming.localDay, incoming.timezone, entityId) as
      { id: string; revision: number; created_at: number; selected_at: number } | undefined;
    if (occupant) {
      const occupantKey = { id: occupant.id, createdAt: Number(occupant.created_at || occupant.selected_at) };
      if (!dailySelectionWins({ id: entityId, createdAt: incoming.createdAt }, occupantKey)) {
        return retire(entityId, current && !current.deleted ? current.revision + 1 : undefined);
      }
      retire(occupant.id, occupant.revision + 1);
    }
    // The pick's passage may not exist here (deleted, or not yet synced); keep the pick without it.
    const highlightId = incoming.highlightId !== undefined &&
      this.#database.prepare("SELECT 1 FROM highlights WHERE id = ?").get(incoming.highlightId) ? incoming.highlightId : null;
    const revision = current && !current.deleted ? current.revision + 1 : 1;
    const values = [highlightId, incoming.candidateDigest, JSON.stringify(incoming.recentHighlightIds),
      validIncomingEpoch(incoming.selectedAt), now] as const;
    if (current && !current.deleted) {
      this.#database.prepare(
        `UPDATE daily_selections SET highlight_id = ?, candidate_digest = ?, recent_highlight_ids_json = ?,
         selected_at = ?, updated_at = ?, revision = ? WHERE id = ? AND local_day = ? AND timezone = ?`,
      ).run(...values, revision, entityId, incoming.localDay, incoming.timezone);
    } else {
      this.#database.prepare(
        `INSERT INTO daily_selections
          (id, local_day, timezone, highlight_id, candidate_digest, recent_highlight_ids_json,
           selected_at, updated_at, revision, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(entityId, incoming.localDay, incoming.timezone, ...values, revision, validIncomingEpoch(incoming.createdAt));
    }
    this.#database.prepare("DELETE FROM sync_tombstones WHERE entity_type = 'daily-selection' AND entity_id = ?").run(entityId);
    return revision;
  }

  #writeIncomingWriter(change: SyncedChange, entityId: string, operation: "upsert" | "tombstone", revision: number): void {
    this.#database.prepare(
      `INSERT INTO sync_incoming_writers
        (entity_type, entity_id, device_id, device_revision, operation, entity_revision, applied_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id) DO UPDATE SET
         device_id = excluded.device_id, device_revision = excluded.device_revision,
         operation = excluded.operation, entity_revision = excluded.entity_revision, applied_at = excluded.applied_at`,
    ).run(change.entityType, entityId, change.deviceId, change.deviceRevision, operation, revision, Date.now());
  }

  #preserveIncomingConflict(
    change: Extract<SyncedChange, { entityType: "highlight" | "note" }>,
    losingBody: string,
    winningBody: string | undefined,
    losingDeviceId: string | undefined,
    losingDeviceRevision: number | undefined,
    losingOperation: "upsert" | "tombstone",
    winningOperation: "upsert" | "tombstone",
    resolvedBookId?: string,
  ): void {
    const entityId = syncedEntityId(change);
    const maximum = change.entityType === "note" ? MAX_NOTE_BYTES : 400_000;
    if (Buffer.byteLength(losingBody, "utf8") > maximum ||
        (winningBody !== undefined && Buffer.byteLength(winningBody, "utf8") > maximum)) {
      throw new Error("A synced body exceeds the reviewable conflict limit");
    }
    const identity = fingerprint([change.entityType, entityId, losingBody, losingDeviceId ?? null,
      losingDeviceRevision ?? null, losingOperation]);
    if (this.#database.prepare("SELECT 1 FROM sync_conflicts WHERE fingerprint = ?").get(identity)) return;
    const count = Number((this.#database.prepare(
      "SELECT count(*) AS count FROM sync_conflicts WHERE entity_type = ? AND entity_id = ? AND status = 'pending'",
    ).get(change.entityType, entityId) as { count: number }).count);
    if (count >= 20) throw new Error("This synced item has too many pending conflicts to preserve another body");
    const bookId = resolvedBookId ?? (change.operation === "upsert"
      ? change.entityType === "highlight" ? change.highlight.bookId : change.note.bookId
      : change.bookId);
    this.#database.prepare(
      `INSERT INTO sync_conflicts
        (id, entity_type, entity_id, book_id, losing_body, winning_body, losing_device_id,
         losing_device_revision, losing_operation, winning_operation, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), change.entityType, entityId, bookId, losingBody, winningBody ?? null,
      losingDeviceId ?? null, losingDeviceRevision ?? null, losingOperation, winningOperation, identity, Date.now());
  }
}

/**
 * The local revision for an applied upsert. A replica inherits the highest
 * writer clock it has seen; otherwise its next edit can tie the sender's
 * revision and lose by device ID ordering.
 */
function replicaRevision(current: number | undefined, deviceRevision: number, entityRevision: number): number {
  return Math.max(current === undefined ? 1 : current + 1, deviceRevision, entityRevision);
}

/** The settings that sync, as a SQL list. */
const SYNCED_SETTING_KEYS = Object.keys(LIBRARY_SETTING_IDS).map((key) => `'${key}'`).join(", ");

/** Removed when work payloads join the exact-version sync contract in step 5. Never discard unsupported local state. */
function requireCurrentWorkSync(database: DatabaseSync, capabilities: SyncCapabilities): void {
  const unsupported = database.prepare(`SELECT 1 WHERE
    (? = 0 AND EXISTS (SELECT 1 FROM books WHERE medium != 'book' OR release_year IS NOT NULL OR details_json != '{}'))
    OR (? = 0 AND (EXISTS (SELECT 1 FROM work_links) OR EXISTS (SELECT 1 FROM sync_outbox WHERE entity_type = 'work-link')))
    OR (? = 0 AND (EXISTS (SELECT 1 FROM note_tags) OR EXISTS (SELECT 1 FROM thread_notes)))
    OR (? = 0 AND EXISTS (SELECT 1 FROM highlights WHERE location_json IS NOT NULL))
    OR (? = 0 AND (EXISTS (SELECT 1 FROM sync_outbox WHERE entity_type = 'setting')
      OR EXISTS (SELECT 1 FROM settings, sync_state WHERE snapshot_required = 1 AND key IN (${SYNCED_SETTING_KEYS}))))`)
    .get(capabilities.workMetadata ? 1 : 0, capabilities.workLinks ? 1 : 0, capabilities.reflectionMembership ? 1 : 0,
      capabilities.typedQuoteLocations ? 1 : 0, capabilities.librarySettings ? 1 : 0);
  if (unsupported) throw new Error("Multimedia sync requires the coordinated backend and client upgrade; local changes remain queued");
}
