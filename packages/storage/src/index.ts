import type { NewWorkReference, RemoveWorkReference, RemoveWorkSource, SaveWorkSource, WorkReference, WorkSource, WorkSourceRepository } from "@leaflogue/contracts";
import { LIBRARY_BEING_READ, MAX_TAG_NAME_LENGTH, MAX_THREAD_NAME_LENGTH } from "@leaflogue/contracts";
import type {
  AddEpisodes, AddTracks, TracksAdded, SetContainedStatus, ContainedStatusChange,
  EpisodesAdded,
  AnnotationDeletionReceipt,
  Book,
  BookArchiveChange,
  BookContents,
  BookId,
  BookMetadataSource,
  BookOrganization,
  BookReadingStatusChange, ChangeWorkMedium, Collection,
  CollectionId,
  DailyHighlight,
  DailyPassage,
  DailySelection,
  DeleteBook,
  DeleteCollection,
  DeleteHighlight,
  DeleteNote,
  DeleteTag,
  DeleteThread, DeleteWorkLink, EnsureDailyHighlight,
  HighlightId,
  HighlightPage,
  ReflectionPage,
  ReflectionQuery,
  HighlightQuery,
  HighlightSource,
  ImportAnnotation,
  ImportBook,
  ImportBookMatch,
  ImportBookSelection,
  ImportConflict,
  ImportConflictId,
  ImportDocument,
  ImportProvider,
  ImportReceipt,
  ImportWarning,
  LibraryRepository,
  MergeBooks,
  MergeBooksReceipt,
  NewBook,
  NewCollection,
  NewHighlight,
  NewNote,
  NewTag,
  NewThread, NewWork, NewWorkLink, NewContainedWork, ContainedWork, Note,
  NoteId, NoteMembership, ReadingStatus,
  ReadingStatusEvent, ResetHighlightToSource,
  ResolvedSyncBatch,
  ResolveImportConflict,
  ResolveSyncConflict,
  SetBookArchived,
  SetBookCollectionMembership,
  SetBookCompletionDate,
  SetBookReadingStatus,
  SetBookTagMembership,
  SetHighlightTagMembership,
  SetHighlightThreadMembership, SetNoteMembership, SyncAcknowledgement,
  SyncConflict,
  SyncConflictId,
  SyncConflictPage,
  SyncCursor,
  SyncedChangeOutcome,
  SyncOutboxEntry,
  Tag,
  TagId,
  Thread,
  ThreadDetails,
  ThreadOverview,
  ThreadHighlightMembership,
  ThreadId,
  ThreadMembershipReceipt,
  ThreadPassage,
  UpdateBookMetadata,
  UpdateCollection,
  UpdateHighlight,
  UpdateNote,
  UpdateTag,
  UpdateThread, UpdateWorkLink, UpdateWorkMetadata, PinQuote, Work, WorkContents, WorkId, WorkLink, WorkLinkPage, WorkLinkQuery, WorkMedium, WorkMediumChange, WorkMediumChangePreview, WorkPage, WorkQuery, WorkReadingStatusChange, WorkRepository
} from "@leaflogue/contracts";
import {
  isUuid,
  MAX_HIGHLIGHT_PAGE,
  MAX_HIGHLIGHT_SEARCH_LENGTH,
  MAX_NOTES_PER_HIGHLIGHT,
  MAX_STATUS_EVENTS_PER_BOOK,
  MAX_SYNC_CHANGE_PAGE,
  MAX_SYNC_CONFLICT_PAGE,
  MAX_SYNC_ORGANIZATION_MEMBERSHIPS,
  normalizeHighlightColour,
  normalizeOrganizationName,
  optionalText,
  organizationName,
  organizationOptionalText,
  requiredNote,
  requiredText,
  requireRevision,
  WORK_MEDIA,
} from "@leaflogue/contracts";
import {
  assertUniqueImportIds,
  chooseDailyHighlightId,
  normalizeBookMetadata,
  normalizeBookText, type NormalizedBookMetadata, normalizeIsbn13, normalizeQuoteLocation, planEpisodeAdditions, planTrackAdditions, resolveLocalDay,
  validateCompletionDate
} from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { backup, DatabaseSync, type StatementSync } from "node:sqlite";
import { readAllAnnotations, readAnnotations } from "./annotations";
import { existingLibraryWork, importedMedium, importedRecordId, importLibraryRecord, insertImportedWork, requireNoteCapacity, restoreLibraryOrganisation } from "./library-import";
import { LocalMediumChanges } from "./medium-change";
import { requireThreadEntryCapacity } from "./membership-capacity";
import { applyMigrations, latestSchemaVersion, readSchemaVersion } from "./migrations";
import { detachNoteMemberships, detachNotesFromContainer, LocalNoteMembership, readAllNoteMemberships } from "./note-membership";
import { readAllOrganizations, readOrganization } from "./organization";
import { removeAbandonedCopies, snapshotBeforeMigration } from "./recovery";
import {
  type BookRow,
  BOOKS_ONLY,
  bookSelect,
  type CollectionRow,
  type ConflictRow,
  type DailyCandidateRow,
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
  parseAuthors,
  type ReadingStatusEventRow,
  type SourceAnnotationLink,
  type StoredImportSourceProfile,
  type SyncConflictRow,
  type TagRow,
  type ThreadPassageRow,
  type ThreadRow,
} from "./rows";
import { fingerprint, groupBy, type Prepare, readSnapshot, useWriteAheadLog, writeTransaction } from "./sqlite-utils";
import { LocalSync } from "./sync";
import { ApplyIncomingSyncChange, deviceIdentityForLibrary, ensureLocalSyncState, LEGACY_SYNC, LocalSyncState, type SyncCapabilities } from "./sync-state";
import { tombstoneBook } from "./tombstones";
import { LocalWorkLinks } from "./work-links";
import { getDailyMedia, setDailyMedia } from "./daily-media";
import { LocalWorks, requireUniqueIsbn } from "./works";
import { LocalWorkSources } from "./work-sources";

export { createDurableFile, syncFile } from "./durable-file";
export { recoverInterruptedFileReplacement, replaceFileWithRollback } from "./file-replacement";

const MAX_THREAD_DETAIL_BYTES = 8 * 1024 * 1024;
const MAX_DAILY_PASSAGE_BYTES = 1024 * 1024;
/** How long a write waits for another connection: long enough for a large import being saved there. */
const WRITE_WAIT_MS = 30_000;

/**
 * A condition on `column` for one work, or with `contained` also the works
 * inside it by their live `contains` links (a show's episodes, an album's
 * songs), so a parent's page can list its children's writing while every
 * entry stays counted at its own work.
 */
function workAndContained(column: string, contained: boolean | undefined): string {
  return contained
    ? `(${column} = ? OR ${column} IN (SELECT to_work_id FROM work_links WHERE from_work_id = ? AND kind = 'contains' AND deleted_at IS NULL))`
    : `${column} = ?`;
}

function workAndContainedParameters(id: string, contained: boolean | undefined): string[] {
  return contained ? [id, id] : [id];
}

/** Status changes, newest first, of the works `where` picks. */
function statusEventsOf(where: string): string {
  return `SELECT id, book_id, status, source, changed_at, completed_on, book_revision
    FROM reading_status_events ${where}
    ORDER BY changed_at DESC, sequence DESC`;
}

export type WholeLibrary = Pick<import("@leaflogue/contracts").LibraryExportDocument, "books" | "works" | "organizations" | "readingStatusEvents" | "noteMemberships">;

export class LocalLibrary implements Disposable,LibraryRepository, WorkRepository, WorkSourceRepository {
  readonly schemaVersion: number;
  readonly #database: DatabaseSync;
  readonly #sync: LocalSync;
  readonly #works: LocalWorks;
  readonly #mediumChanges: LocalMediumChanges;
  readonly #workLinks: LocalWorkLinks;
  readonly #noteMembership: LocalNoteMembership;
  readonly #sources: LocalWorkSources;
  /**
   * Prepared statements by their SQL, most recently used last. Reading many
   * works one by one runs the same few queries for each, so preparing each
   * query once saves most of the time. A statement a caller can stop reading
   * part-way is prepared afresh instead; one from here is always read to its end.
   */
  readonly #statements = new Map<string, StatementSync>();

  #keptHighlightOrder: { readonly version: string; readonly key: string; readonly ids: readonly string[] } | undefined;

  #statement(sql: string): StatementSync {
    const cached = this.#statements.get(sql);
    if (cached) {
      this.#statements.delete(sql);
      this.#statements.set(sql, cached);
      return cached;
    }
    const statement = this.#database.prepare(sql);
    this.#statements.set(sql, statement);
    if (this.#statements.size > 256) this.#statements.delete(this.#statements.keys().next().value!);
    return statement;
  }

  readonly #prepare: Prepare = (sql) => this.#statement(sql);

  constructor(path: string, options: { readonly readOnly?: boolean } = {}) {
    if (options.readOnly) {
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || (typeof process.getuid === "function" && info.uid !== process.getuid())) {
        throw new Error("Leaflogue library must be a regular file owned by the current user");
      }
      const database = new DatabaseSync(path, { readOnly: true, enableForeignKeyConstraints: true });
      try {
        // Set before the first read, which the app may have locked out.
        database.exec("PRAGMA busy_timeout = 5000; PRAGMA query_only = ON");
        const version = readSchemaVersion(database);
        if (version !== latestSchemaVersion) throw new Error("Open this library in the matching Leaflogue desktop app before using MCP");
        this.#database = database;
        this.#works = new LocalWorks(database);
        this.#mediumChanges = new LocalMediumChanges(database, this.#works);
        this.#noteMembership = new LocalNoteMembership(database);
        this.#workLinks = new LocalWorkLinks(database, this.#works);
        this.#sources = new LocalWorkSources(database, this.#works);
        this.#sync = new LocalSync(database, (id) => this.getBookOrganization(id));
        this.schemaVersion = version;
      } catch (error) { database.close(); throw error; }
      return;
    }
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      if (existsSync(path)) {
        const info = lstatSync(path);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error("Leaflogue library must be a regular file");
        if (typeof process.getuid === "function" && info.uid !== process.getuid()) {
          throw new Error("Leaflogue library must be owned by the current user");
        }
      }
    }
    const database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    let schemaVersion: number;
    try {
      database.exec("PRAGMA foreign_keys = ON");
      database.exec(`PRAGMA busy_timeout = ${WRITE_WAIT_MS}`);
      if (path !== ":memory:") {
        chmodSync(path, 0o600);
        // First, as they may take the space the next copy needs.
        removeAbandonedCopies(path);
        snapshotBeforeMigration(database, path);
      }
      schemaVersion = applyMigrations(database);
      ensureLocalSyncState(database, deviceIdentityForLibrary(path));
      if (path !== ":memory:") {
        useWriteAheadLog(database);
        for (const sidecar of [`${path}-wal`, `${path}-shm`]) {
          if (existsSync(sidecar)) chmodSync(sidecar, 0o600);
        }
      }
    } catch (error) {
      database.close();
      throw error;
    }
    this.#database = database;
    this.#works = new LocalWorks(database);
    this.#mediumChanges = new LocalMediumChanges(database, this.#works);
    this.#noteMembership = new LocalNoteMembership(database);
    this.#workLinks = new LocalWorkLinks(database, this.#works);
    this.#sources = new LocalWorkSources(database, this.#works);
    this.#sync = new LocalSync(database, (id) => this.getBookOrganization(id));
    this.schemaVersion = schemaVersion;
  }

  readSnapshot<T>(read: () => T): T {
    return readSnapshot(this.#database, read);
  }

  getSyncState(): LocalSyncState {
    return this.#sync.getSyncState();
  }

  countPendingSyncChanges(): number {
    return this.#sync.countPendingSyncChanges();
  }

  listPendingSyncChanges(limit = 100): readonly SyncOutboxEntry[] {
    return this.#sync.listPendingSyncChanges(limit);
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
    return this.#sync.resolvePendingSyncChanges(limit);
  }

  acknowledgeSyncChanges(
    submitted: readonly SyncOutboxEntry[],
    acknowledgement: SyncAcknowledgement,
  ): void {
    return this.#sync.acknowledgeSyncChanges(submitted, acknowledgement);
  }

  /**
   * Restore is a replacement of local history, never an incremental sync event.
   * Keep this separate from future remote-page application so restore cannot
   * inherit an obsolete cursor or resend another installation's outbox entries.
   */
  resetSyncStateAfterRestore(): void {
    return this.#sync.resetSyncStateAfterRestore();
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
    return this.#sync.bootstrapSync(cursor);
  }

  /**
   * Forget a cursor the provider no longer recognises, so the next sync pass
   * rebuilds through `bootstrapSync`. Unlike a restore, the library's history
   * is unchanged: pending work stays queued, and incoming claims stay, so state
   * another device wrote is never re-sent as this device's.
   */
  requireSyncSnapshot(): void {
    return this.#sync.requireSyncSnapshot();
  }

  /**
   * Bind replay to a provider whose exact version the caller has already
   * checked, enabling only the multimedia payloads that version stores. A
   * capability left unnamed stays off.
   */
  syncLedgerFor(capabilities: Partial<SyncCapabilities>): LocalSync {
    return new LocalSync(this.#database, (id) => this.getBookOrganization(id), { ...LEGACY_SYNC, ...capabilities });
  }

  /** Apply one provider change and advance its cursor without echoing an outbox row. */
  applyIncomingSyncedChange(input: ApplyIncomingSyncChange): SyncedChangeOutcome {
    return this.#sync.applyIncomingSyncedChange(input);
  }

  getDailyMedia() { return getDailyMedia(this.#database); }
  setDailyMedia(media: readonly WorkMedium[], expectedRevision: number) { return setDailyMedia(this.#database, media, expectedRevision); }

  createWork(input: NewWork): Work { return this.#works.createWork(input); }
  getWork(id: WorkId): Work | undefined { return this.#works.getWork(id); }
  pinQuote(input: PinQuote): Work { return this.#works.pinQuote(input); }
  getWorkSource(workId: WorkId): WorkSource | undefined { return this.#sources.getWorkSource(workId); }
  saveWorkSource(input: SaveWorkSource): WorkSource { return this.#sources.saveWorkSource(input); }
  removeWorkSource(input: RemoveWorkSource): void { this.#sources.removeWorkSource(input); }
  listWorkReferences(workId: WorkId): readonly WorkReference[] { return this.#sources.listWorkReferences(workId); }
  addWorkReference(input: NewWorkReference): WorkReference { return this.#sources.addWorkReference(input); }
  removeWorkReference(input: RemoveWorkReference): void { this.#sources.removeWorkReference(input); }
  getWorkContents(id: WorkId): WorkContents | undefined {
    const work = this.getWork(id);
    return work ? { work, ...readAnnotations(this.#prepare, id, work.medium) } : undefined;
  }

  /**
   * Every live work, archived ones included, with its writing, organization
   * and status history: what statistics, duplicates and widgets are worked out
   * from. Each kind of row is read in one query, however many works there are.
   * Call it inside `readSnapshot`, so that the queries see one state.
   */
  readWholeLibrary(): WholeLibrary {
    const annotationsOf = readAllAnnotations(this.#prepare);
    const books = this.listBooks({ includeArchived: true }).map((book) => ({ book, ...annotationsOf(book.id, "book") }));
    const works = this.listAllWorks({ includeArchived: true }).filter(({ medium }) => medium !== "book")
      .map((work) => ({ work, ...annotationsOf(work.id, work.medium) }));
    const everything = [
      ...books.map(({ book, standaloneNotes }) => ({ id: book.id, standaloneNotes })),
      ...works.map(({ work, standaloneNotes }) => ({ id: work.id, standaloneNotes })),
    ];
    const organizationOf = readAllOrganizations(this.#prepare);
    const events = groupBy(this.#statement(statusEventsOf("")).iterate() as unknown as Iterable<ReadingStatusEventRow>, (row) => row.book_id);
    const membershipOf = readAllNoteMemberships(this.#prepare);
    return {
      books,
      works,
      organizations: everything.map(({ id }) => organizationOf(id)),
      readingStatusEvents: everything.flatMap(({ id }) => (events.get(id) ?? []).map(mapReadingStatusEvent)),
      noteMemberships: everything.flatMap(({ id, standaloneNotes }) => standaloneNotes
        .map((note) => ({ workId: id, noteId: note.id, revision: note.revision, ...membershipOf(note.id) }))
        .filter(({ tagIds, threadIds }) => tagIds.length > 0 || threadIds.length > 0)),
    };
  }
  listWorks(query?: WorkQuery): WorkPage { return this.#works.listWorks(query); }

  createWorkLink(input: NewWorkLink): WorkLink { return this.#workLinks.createWorkLink(input); }
  createContainedWork(input: NewContainedWork): ContainedWork {
    // One write: if the link is refused (a film holds no episodes), the new work goes too.
    return writeTransaction(this.#database, () => {
      const work = this.#works.createWork(input.work);
      const link = this.#workLinks.createWorkLink({
        kind: "contains", fromWorkId: input.parentId, toWorkId: work.id,
        ...(input.season !== undefined ? { season: input.season } : {}),
        ...(input.number !== undefined ? { number: input.number } : {}),
        ...(input.disc !== undefined ? { disc: input.disc } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      });
      return { work: this.#works.getWork(work.id)!, link };
    });
  }
  /**
   * Add the listed episodes the show lacks in one write, each through the
   * same create-and-link step as a typed episode, so a failure leaves the
   * show as it was and adding the listing again adds nothing new.
   */
  addEpisodes(input: AddEpisodes): EpisodesAdded {
    if (!Array.isArray(input.episodes)) throw new Error("Episode listing is invalid");
    return writeTransaction(this.#database, () => {
      const show = this.#works.getWork(input.showId);
      if (!show || show.medium !== "show" || show.archived) throw new Error("Show changed elsewhere or no longer exists");
      const existing = this.#statement(
        `SELECT link.season, link.number, episode.title FROM work_links AS link
         JOIN books AS episode ON episode.id = link.to_work_id AND episode.deleted_at IS NULL
         WHERE link.from_work_id = ? AND link.kind = 'contains' AND link.deleted_at IS NULL`,
      ).all(input.showId) as unknown as { season: number | null; number: number | null; title: string }[];
      const plan = planEpisodeAdditions(existing.map((row) => ({
        title: row.title, ...(row.season === null ? {} : { season: row.season }), ...(row.number === null ? {} : { number: row.number }),
      })), input.episodes, show.coverUrl ? { coverUrl: show.coverUrl } : {});
      this.#fillContainedCovers(input.showId, show.coverUrl);
      for (const { season, number, work } of plan.add) this.createContainedWork({ parentId: input.showId, work, season, number });
      return { added: plan.add.length, kept: plan.kept };
    });
  }
  /**
   * Add the listed songs the album lacks in one write, each through the same
   * create-and-link step as a typed song, so adding the release again adds
   * nothing and a failure leaves the album as it was.
   */
  addTracks(input: AddTracks): TracksAdded {
    if (!Array.isArray(input.tracks)) throw new Error("Track listing is invalid");
    return writeTransaction(this.#database, () => {
      const album = this.#works.getWork(input.albumId);
      if (!album || album.medium !== "album" || album.archived) throw new Error("Album changed elsewhere or no longer exists");
      const existing = this.#statement(
        `SELECT link.disc, link.position, song.title FROM work_links AS link
         JOIN books AS song ON song.id = link.to_work_id AND song.deleted_at IS NULL
         WHERE link.from_work_id = ? AND link.kind = 'contains' AND link.deleted_at IS NULL`,
      ).all(input.albumId) as unknown as { disc: number | null; position: number | null; title: string }[];
      const plan = planTrackAdditions(existing.map((row) => ({
        title: row.title, ...(row.disc === null ? {} : { disc: row.disc }), ...(row.position === null ? {} : { position: row.position }),
      })), input.tracks, { authors: album.authors, ...(album.coverUrl ? { coverUrl: album.coverUrl } : {}), ...(album.releaseYear ? { releaseYear: album.releaseYear } : {}) });
      this.#fillContainedCovers(input.albumId, album.coverUrl);
      for (const { disc, position, work } of plan.add) this.createContainedWork({ parentId: input.albumId, work, disc, position });
      return { added: plan.add.length, kept: plan.kept };
    });
  }
  /**
   * Give the episodes or songs already in `parentId` that have no cover the
   * parent's, as a listing's new ones get. A cover the reader chose is kept.
   * Each change is a revision, so it syncs like an edit. Call inside a write.
   */
  #fillContainedCovers(parentId: WorkId, coverUrl: string | undefined): void {
    if (!coverUrl) return;
    this.#statement(
      `UPDATE books SET cover_url = ?, updated_at = ?, revision = revision + 1
       WHERE cover_url IS NULL AND deleted_at IS NULL AND archived = 0 AND id IN (
         SELECT to_work_id FROM work_links WHERE from_work_id = ? AND kind = 'contains' AND deleted_at IS NULL)`,
    ).run(coverUrl, Date.now(), parentId);
  }
  /**
   * Changes whenever the library does: this connection's writes and any other
   * connection's commits. Cheap to read, so a derived view can be kept until
   * the library it was read from changes.
   */
  changeVersion(): string {
    const own = this.#statement("SELECT total_changes() AS changes").get() as { changes: number };
    const others = this.#statement("PRAGMA data_version").get() as { data_version: number };
    return `${own.changes}:${others.data_version}`;
  }
  listWorkLinks(id: WorkId, query?: WorkLinkQuery): WorkLinkPage { return this.#workLinks.listWorkLinks(id, query); }
  listContainedWorks(id: WorkId): ContainedWork[] { return this.#workLinks.listContainedWorks(id); }
  listContainsLinks(): WorkLink[] { return this.#workLinks.listContainsLinks(); }
  listLiveWorkLinks(): WorkLink[] { return this.#workLinks.listLiveWorkLinks(); }
  listAllWorks(query?: Pick<WorkQuery, "medium" | "includeArchived">): Work[] { return this.#works.listAllWorks(query); }
  getWorks(ids: readonly WorkId[]): Work[] { return this.#works.getWorks(ids); }
  updateWorkLink(input: UpdateWorkLink): WorkLink { return this.#workLinks.updateWorkLink(input); }
  deleteWorkLink(input: DeleteWorkLink): void { return this.#workLinks.deleteWorkLink(input); }

  setNoteMembership(input: SetNoteMembership): NoteMembership { return this.#noteMembership.setNoteMembership(input); }
  getNoteMembership(workId: WorkId, noteId: NoteId): NoteMembership | undefined { return this.#noteMembership.getNoteMembership(workId, noteId); }

  previewWorkMediumChange(id: WorkId, medium: WorkMedium): WorkMediumChangePreview { return this.#mediumChanges.previewWorkMediumChange(id, medium); }
  changeWorkMedium(input: ChangeWorkMedium): WorkMediumChange { return this.#mediumChanges.changeWorkMedium(input); }

  createBook(input: NewBook): Book {
    const title = input.title.trim();
    if (!title) throw new Error("Book title is required");
    const authors = (input.authors ?? []).map((author) => author.trim()).filter(Boolean);
    const isbn13 = input.isbn13 === undefined ? undefined : normalizeIsbn13(input.isbn13);
    if (input.isbn13 !== undefined && !isbn13) throw new Error("ISBN-13 is invalid");

    const id = randomUUID() as BookId;
    const now = Date.now();
    writeTransaction(this.#database, () => {
      requireUniqueIsbn(this.#database, isbn13);
      this.#statement(
        `INSERT INTO books (id, title, authors_json, isbn13, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, title, JSON.stringify(authors), isbn13 ?? null, now, now);
    });
    return this.getBook(id)!;
  }

  updateBookMetadata(input: UpdateBookMetadata): Book {
    this.#works.updateBookMetadata(input);
    return this.getBook(input.id)!;
  }

  updateWorkMetadata(input: UpdateWorkMetadata): Work {
    return this.#works.updateWorkMetadata(input);
  }

  /** The most recently seen import source's values for this book, if any. */
  getMetadataSource(id: BookId): BookMetadataSource | undefined {
    const row = this.#statement(
      `SELECT import_sources.display_name, source_books.canonical_json, source_books.last_seen_at
       FROM source_books JOIN import_sources ON import_sources.id = source_books.source_id
       WHERE source_books.book_id = ?
       ORDER BY source_books.last_seen_at DESC, source_books.source_id
       LIMIT 1`,
    ).get(id) as { display_name: string; canonical_json: string; last_seen_at: number } | undefined;
    if (!row) return undefined;
    const stored = JSON.parse(row.canonical_json) as ImportBook;
    let values: NormalizedBookMetadata;
    try {
      values = normalizeBookMetadata({ ...stored, title: stored.title.trim() || "Untitled book", authors: stored.authors });
    } catch {
      return undefined;
    }
    return { sourceName: row.display_name, lastSeenAt: row.last_seen_at, values };
  }

  getBook(id: BookId): Book | undefined {
    const row = this.#statement(`${bookSelect} WHERE books.id = ? AND ${BOOKS_ONLY} AND books.deleted_at IS NULL`).get(id) as
      | BookRow
      | undefined;
    return row ? mapBook(row) : undefined;
  }

  listBooks(options: { readonly includeArchived?: boolean } = {}): Book[] {
    const rows = this.#database
      .prepare(
        `${bookSelect}
         WHERE ${BOOKS_ONLY} AND books.deleted_at IS NULL AND (? = 1 OR books.archived = 0)
         ORDER BY updated_at DESC, title COLLATE NOCASE`,
      )
      .all(options.includeArchived ? 1 : 0) as unknown as BookRow[];
    return rows.map(mapBook);
  }

  listReadingStatusHistory(id: BookId, options: { readonly limit?: number } = {}): ReadingStatusEvent[] {
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 10_000)) {
      throw new Error("Reading status history limit is invalid");
    }
    const rows = this.#statement(`${statusEventsOf("WHERE book_id = ?")} LIMIT ?`).all(id, options.limit ?? -1) as unknown as ReadingStatusEventRow[];
    return rows.map(mapReadingStatusEvent);
  }

  *iterateReadingStatusHistory(id: BookId): IterableIterator<ReadingStatusEvent> {
    const rows = this.#database.prepare(statusEventsOf("WHERE book_id = ?")).iterate(id) as Iterable<ReadingStatusEventRow>;
    for (const row of rows) yield mapReadingStatusEvent(row);
  }

  setBookReadingStatus(input: SetBookReadingStatus): BookReadingStatusChange {
    const result = this.#works.setWorkReadingStatus(input, true);
    return { changed: result.changed, book: this.getBook(input.id)!, ...(result.event ? { event: result.event } : {}) };
  }

  setWorkReadingStatus(input: SetBookReadingStatus): WorkReadingStatusChange {
    return this.#works.setWorkReadingStatus(input);
  }
  setContainedStatus(input: SetContainedStatus): ContainedStatusChange { return this.#works.setContainedStatus(input); }

  setBookCompletionDate(input: SetBookCompletionDate): Book {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
      throw new Error("Book revision is invalid");
    }
    const completedOn = validateCompletionDate(input.completedOn);
    const current = this.getBook(input.id);
    if (!current || current.archived || current.revision !== input.expectedRevision) {
      throw new Error("Book changed elsewhere or no longer exists");
    }
    if (current.status !== "finished") throw new Error("Set the book to Finished before adding a completion date");
    if (current.completedOn === completedOn) return current;
    const now = Date.now();
    const result = this.#statement(
      `UPDATE books SET completed_on = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND archived = 0 AND deleted_at IS NULL AND status = 'finished'`,
    ).run(completedOn ?? null, now, input.id, input.expectedRevision);
    if (Number(result.changes) !== 1) throw new Error("Book changed elsewhere or no longer exists");
    return this.getBook(input.id)!;
  }

  /** The thread list's figures: live passages in live works, in threads that still exist. */
  getThreadOverview(): ThreadOverview {
    const from = `FROM thread_highlights
       JOIN threads ON threads.id = thread_highlights.thread_id AND threads.deleted_at IS NULL
       JOIN highlights ON highlights.id = thread_highlights.highlight_id AND highlights.archived = 0 AND highlights.deleted = 0
       JOIN books ON books.id = highlights.book_id AND books.archived = 0 AND books.deleted_at IS NULL`;
    const rows = this.#statement(
      `SELECT thread_highlights.thread_id, count(DISTINCT highlights.book_id) AS works, max(thread_highlights.added_at) AS last_added ${from}
       GROUP BY thread_highlights.thread_id`,
    ).all() as unknown as Array<{ thread_id: string; works: number; last_added: number | null }>;
    const totals = this.#statement(
      `SELECT count(DISTINCT highlights.book_id) AS works, count(DISTINCT thread_highlights.highlight_id) AS passages ${from}`,
    ).get() as { works: number; passages: number };
    return {
      threads: rows.map((row) => ({ id: row.thread_id as ThreadId, works: Number(row.works), ...(row.last_added !== null ? { lastAddedAt: Number(row.last_added) } : {}) })),
      connectedWorks: Number(totals.works),
      threadedPassages: Number(totals.passages),
    };
  }

  listThreads(): Thread[] {
    const rows = this.#statement(
      `SELECT threads.id, threads.name, threads.description,
              threads.created_at, threads.updated_at, threads.revision,
              count(books.id) AS passage_count
       FROM threads
       LEFT JOIN thread_highlights ON thread_highlights.thread_id = threads.id
       LEFT JOIN highlights ON highlights.id = thread_highlights.highlight_id
         AND highlights.archived = 0 AND highlights.deleted = 0
       LEFT JOIN books ON books.id = highlights.book_id
         AND books.archived = 0 AND books.deleted_at IS NULL
       WHERE threads.deleted_at IS NULL
       GROUP BY threads.id
       ORDER BY threads.updated_at DESC, threads.normalized_name, threads.id
       LIMIT 101`,
    ).all() as unknown as ThreadRow[];
    if (rows.length > 100) throw new Error("Too many threads");
    return rows.map(mapThread);
  }

  listThreadHighlightMemberships(): ThreadHighlightMembership[] {
    const rows = this.#statement(
      `SELECT thread_highlights.thread_id, thread_highlights.highlight_id, thread_highlights.added_at
       FROM thread_highlights
       JOIN threads ON threads.id = thread_highlights.thread_id
       JOIN highlights ON highlights.id = thread_highlights.highlight_id
       WHERE threads.deleted_at IS NULL
         AND highlights.archived = 0 AND highlights.deleted = 0
       ORDER BY thread_highlights.thread_id, thread_highlights.added_at, thread_highlights.highlight_id
       LIMIT 50001`,
    ).all() as unknown as Array<{ thread_id: string; highlight_id: string; added_at: number }>;
    if (rows.length > 50_000) throw new Error("Too many thread memberships");
    return rows.map((row) => ({
      threadId: row.thread_id as ThreadId,
      highlightId: row.highlight_id as HighlightId,
      addedAt: row.added_at,
    }));
  }

  getThread(id: ThreadId): ThreadDetails | undefined {
    const thread = this.#findThread(id);
    if (!thread) return undefined;
    const passageStatement = this.#database.prepare(
      `SELECT thread_highlights.highlight_id, thread_highlights.added_at,
              highlights.book_id, highlights.text, highlights.colour, highlights.source_location,
              books.title AS book_title, books.authors_json
       FROM thread_highlights
       JOIN highlights ON highlights.id = thread_highlights.highlight_id
       JOIN books ON books.id = highlights.book_id
       WHERE thread_highlights.thread_id = ?
         AND highlights.archived = 0 AND highlights.deleted = 0
         AND books.archived = 0 AND books.deleted_at IS NULL
       ORDER BY thread_highlights.added_at, thread_highlights.highlight_id
       LIMIT 501`,
    );
    const rows: ThreadPassageRow[] = [];
    let payloadBytes = 0;
    for (const row of passageStatement.iterate(id) as Iterable<ThreadPassageRow>) {
      if (rows.length >= 500) throw new Error("Thread contains too many passages");
      payloadBytes += utf8Bytes(row.text, row.book_title, row.authors_json, row.source_location ?? "");
      if (payloadBytes > MAX_THREAD_DETAIL_BYTES) throw new Error("Thread detail is too large");
      rows.push(row);
    }
    const noteStatement = rows.length === 0 ? undefined : this.#database.prepare(
      `SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision
       FROM notes
       WHERE deleted = 0 AND highlight_id IN (${rows.map(() => "?").join(",")})
       ORDER BY created_at, id
       LIMIT 5001`,
    );
    const notesByHighlight = new Map<string, Note[]>();
    let noteCount = 0;
    const noteRows = noteStatement
      ? noteStatement.iterate(...rows.map((passage) => passage.highlight_id)) as Iterable<NoteRow>
      : [];
    for (const row of noteRows) {
      noteCount += 1;
      if (noteCount > 5_000) throw new Error("Thread contains too many notes");
      payloadBytes += utf8Bytes(row.markdown);
      if (payloadBytes > MAX_THREAD_DETAIL_BYTES) throw new Error("Thread detail is too large");
      const mapped = mapNote(row);
      const attached = notesByHighlight.get(row.highlight_id!) ?? [];
      attached.push(mapped);
      notesByHighlight.set(row.highlight_id!, attached);
    }
    const passages: ThreadPassage[] = rows.map((row) => {
      const authors = parseAuthors(row.authors_json, row.book_id);
      return {
        highlightId: row.highlight_id as HighlightId,
        bookId: row.book_id as BookId,
        bookTitle: row.book_title,
        authors,
        text: row.text,
        ...(row.source_location ? { sourceLocation: row.source_location } : {}),
        ...(row.colour ? { colour: row.colour } : {}),
        notes: notesByHighlight.get(row.highlight_id) ?? [],
        addedAt: row.added_at,
      };
    });
    return { thread: { ...thread, passageCount: passages.length }, passages };
  }

  getHighlightThreadIds(bookId: BookId, highlightId: HighlightId): ThreadId[] {
    this.#requireHighlight(bookId, highlightId);
    const rows = this.#statement(
      `SELECT threads.id FROM thread_highlights
       JOIN threads ON threads.id = thread_highlights.thread_id
       WHERE thread_highlights.highlight_id = ? AND threads.deleted_at IS NULL
       ORDER BY threads.normalized_name, threads.id`,
    ).all(highlightId) as unknown as Array<{ id: string }>;
    if (rows.length > 20) throw new Error("Highlight belongs to too many threads");
    return rows.map((row) => row.id as ThreadId);
  }

  createThread(input: NewThread): Thread {
    const id = randomUUID() as ThreadId;
    const name = organizationName(input.name, "Thread", MAX_THREAD_NAME_LENGTH);
    const description = organizationOptionalText(input.description, "Thread description", 1_000);
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const count = this.#statement(
        "SELECT count(*) AS count FROM threads WHERE deleted_at IS NULL",
      ).get() as { count: number };
      if (Number(count.count) >= 100) throw new Error("At most 100 threads are allowed");
      if (this.#statement(
        "SELECT 1 FROM threads WHERE normalized_name = ? AND deleted_at IS NULL",
      ).get(normalizeOrganizationName(name))) throw new Error("Thread name is already in use");
      this.#statement(
        `INSERT INTO threads
          (id, name, normalized_name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, name, normalizeOrganizationName(name), description ?? null, now, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#requireThread(id);
  }

  updateThread(input: UpdateThread): Thread {
    requireRevision(input.expectedRevision, "Thread");
    const name = organizationName(input.name, "Thread", MAX_THREAD_NAME_LENGTH);
    const description = organizationOptionalText(input.description, "Thread description", 1_000);
    const result = this.#statement(
      `UPDATE threads
       SET name = ?, normalized_name = ?, description = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM threads AS duplicate
           WHERE duplicate.normalized_name = ? AND duplicate.id != ? AND duplicate.deleted_at IS NULL)`,
    ).run(name, normalizeOrganizationName(name), description ?? null, Date.now(), input.id, input.expectedRevision,
      normalizeOrganizationName(name), input.id);
    if (Number(result.changes) !== 1) throw new Error("Thread changed elsewhere or no longer exists");
    return this.#requireThread(input.id);
  }

  deleteThread(input: DeleteThread): void {
    requireRevision(input.expectedRevision, "Thread");
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const result = this.#statement(
        `UPDATE threads SET deleted_at = ?, updated_at = ?, revision = revision + 1
         WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
      ).run(now, now, input.id, input.expectedRevision);
      if (Number(result.changes) !== 1) throw new Error("Thread changed elsewhere or no longer exists");
      this.#statement("DELETE FROM thread_highlights WHERE thread_id = ?").run(input.id);
      detachNotesFromContainer(this.#database, "thread", input.id, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  setHighlightThreadMembership(input: SetHighlightThreadMembership): ThreadMembershipReceipt {
    requireRevision(input.expectedHighlightRevision, "Highlight");
    const threadIds = [...new Set(input.threadIds)];
    if (threadIds.length > 20 || threadIds.some((id) => !isUuid(id))) {
      throw new Error("Highlight thread membership is invalid");
    }
    const now = Date.now();
    let changed: boolean;
    let highlightRevision = input.expectedHighlightRevision;
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const highlight = this.#statement(
        `SELECT highlights.revision FROM highlights
         JOIN books ON books.id = highlights.book_id
         WHERE highlights.id = ? AND highlights.book_id = ?
           AND highlights.archived = 0 AND highlights.deleted = 0
           AND books.archived = 0 AND books.deleted_at IS NULL`,
      ).get(input.highlightId, input.bookId) as { revision: number } | undefined;
      if (!highlight || highlight.revision !== input.expectedHighlightRevision) {
        throw new Error("Highlight changed elsewhere or no longer exists");
      }
      const wanted = new Set(threadIds);
      for (const threadId of threadIds) this.#requireThread(threadId);
      const existingRows = this.#statement(
        "SELECT thread_id FROM thread_highlights WHERE highlight_id = ?",
      ).all(input.highlightId) as unknown as Array<{ thread_id: string }>;
      if (existingRows.length > 20) throw new Error("Highlight belongs to too many threads");
      const existing = new Set(existingRows.map((row) => row.thread_id as ThreadId));
      const removed = [...existing].filter((id) => !wanted.has(id));
      const added = threadIds.filter((id) => !existing.has(id));
      for (const threadId of added) {
        requireThreadEntryCapacity(this.#database, threadId);
      }
      changed = removed.length > 0 || added.length > 0;
      if (changed) {
        for (const threadId of removed) {
          this.#statement(
            "DELETE FROM thread_highlights WHERE thread_id = ? AND highlight_id = ?",
          ).run(threadId, input.highlightId);
        }
        for (const threadId of added) {
          this.#statement(
            "INSERT INTO thread_highlights (thread_id, highlight_id, added_at) VALUES (?, ?, ?)",
          ).run(threadId, input.highlightId, now);
        }
        for (const threadId of new Set([...removed, ...added])) {
          this.#statement(
            "UPDATE threads SET updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL",
          ).run(now, threadId);
        }
        const result = this.#statement(
          `UPDATE highlights SET updated_at = ?, revision = revision + 1
           WHERE id = ? AND book_id = ? AND revision = ? AND archived = 0 AND deleted = 0`,
        ).run(now, input.highlightId, input.bookId, input.expectedHighlightRevision);
        if (Number(result.changes) !== 1) throw new Error("Highlight changed elsewhere or no longer exists");
        highlightRevision += 1;
      }
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return { changed, bookId: input.bookId, highlightId: input.highlightId, highlightRevision, threadIds: this.getHighlightThreadIds(input.bookId, input.highlightId) };
  }

  listDailySelections(): DailySelection[] {
    const rows = this.#statement(
      `SELECT id, local_day, timezone, highlight_id, candidate_digest,
              recent_highlight_ids_json, selected_at, updated_at, revision
       FROM daily_selections
       ORDER BY local_day DESC, timezone
       LIMIT 10001`,
    ).all() as unknown as DailySelectionRow[];
    if (rows.length > 10_000) throw new Error("Too many daily selections");
    return rows.map(mapDailySelection);
  }

  getDailyHighlight(timezone: string): DailyHighlight | undefined {
    const { localDay, timezone: canonicalTimezone } = resolveLocalDay(timezone, Date.now());
    return this.#dailyHighlightFor(localDay, canonicalTimezone);
  }

  ensureDailyHighlight(input: EnsureDailyHighlight): DailyHighlight | undefined {
    const now = Date.now();
    const { localDay, timezone } = resolveLocalDay(input.timezone, now);
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const candidates = this.#dailyCandidateRows();
      const candidateDigest = fingerprint(candidates.map(({ id, bookId }) => [id, bookId]));
      const existingRow = this.#statement(
        `SELECT id, local_day, timezone, highlight_id, candidate_digest,
                recent_highlight_ids_json, selected_at, updated_at, revision
         FROM daily_selections WHERE local_day = ? AND timezone = ?`,
      ).get(localDay, timezone) as DailySelectionRow | undefined;
      const existing = existingRow ? mapDailySelection(existingRow) : undefined;
      const currentIsEligible = existing?.highlightId !== undefined &&
        candidates.some((candidate) => candidate.id === existing.highlightId);
      const hasAlternative = existing?.highlightId !== undefined &&
        candidates.some((candidate) => candidate.id !== existing.highlightId);
      const emptySelectionIsCurrent = existing !== undefined && existing.highlightId === undefined &&
        candidates.length === 0 && existing.candidateDigest === candidateDigest;
      if (existing && (emptySelectionIsCurrent || (currentIsEligible && (!input.another || !hasAlternative)))) {
        this.#database.exec("COMMIT");
      } else {
        const previous = existing ?? this.#latestDailySelection(timezone);
        const recent = previous?.recentHighlightIds ?? [];
        const selectedId = chooseDailyHighlightId(candidates, recent, existing?.highlightId, {
          localDay,
          timezone,
          candidateDigest,
          revision: (existing?.revision ?? 0) + 1,
        });
        const nextRecent = selectedId
          ? [...recent.filter((id) => id !== selectedId), selectedId].slice(-7)
          : recent.slice(-7);
        if (existingRow) {
          const result = this.#statement(
            `UPDATE daily_selections
             SET highlight_id = ?, candidate_digest = ?, recent_highlight_ids_json = ?,
                 selected_at = ?, updated_at = ?, revision = revision + 1
             WHERE local_day = ? AND timezone = ? AND revision = ?`,
          ).run(
            selectedId ?? null, candidateDigest, JSON.stringify(nextRecent), now, now,
            localDay, timezone, existingRow.revision,
          );
          if (Number(result.changes) !== 1) throw new Error("Daily selection changed elsewhere");
        } else {
          this.#statement(
            `INSERT INTO daily_selections
              (id, local_day, timezone, highlight_id, candidate_digest,
               recent_highlight_ids_json, selected_at, updated_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(randomUUID(), localDay, timezone, selectedId ?? null, candidateDigest, JSON.stringify(nextRecent), now, now, now);
        }
        this.#database.exec("COMMIT");
      }
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#dailyHighlightFor(localDay, timezone);
  }

  listCollections(): Collection[] {
    const rows = this.#statement(
      `SELECT collections.id, collections.name, collections.description,
              collections.created_at, collections.updated_at, collections.revision,
              count(collection_books.book_id) AS book_count
       FROM collections
       LEFT JOIN collection_books ON collection_books.collection_id = collections.id
       WHERE collections.deleted_at IS NULL
       GROUP BY collections.id
       ORDER BY collections.normalized_name, collections.id`,
    ).all() as unknown as CollectionRow[];
    return rows.map(mapCollection);
  }

  listTags(): Tag[] {
    const rows = this.#statement(
      `SELECT tags.id, tags.name, tags.color, tags.created_at, tags.updated_at, tags.revision,
              (SELECT count(*) FROM book_tags WHERE book_tags.tag_id = tags.id) AS book_count,
              (SELECT count(*) FROM highlight_tags WHERE highlight_tags.tag_id = tags.id) AS highlight_count
       FROM tags
       WHERE tags.deleted_at IS NULL
       ORDER BY tags.normalized_name, tags.id`,
    ).all() as unknown as TagRow[];
    return rows.map(mapTag);
  }

  getBookOrganization(id: BookId): BookOrganization | undefined {
    if (!this.#statement("SELECT 1 FROM books WHERE id = ? AND deleted_at IS NULL").get(id)) return undefined;
    return readOrganization(this.#prepare, id);
  }

  /** Every live work's organization, archived works included, in the order `listAllWorks` gives them. */
  listOrganizations(): BookOrganization[] {
    return this.readSnapshot(() => {
      const organizationOf = readAllOrganizations(this.#prepare);
      return this.listAllWorks({ includeArchived: true }).map((work) => organizationOf(work.id));
    });
  }

  createCollection(input: NewCollection): Collection {
    const id = randomUUID() as CollectionId;
    const name = organizationName(input.name, "Collection", 120);
    const description = organizationOptionalText(input.description, "Collection description", 2_000);
    const normalizedName = normalizeOrganizationName(name);
    if (this.#statement(
      "SELECT 1 FROM collections WHERE normalized_name = ? AND deleted_at IS NULL",
    ).get(normalizedName)) throw new Error("Collection name is already in use");
    const now = Date.now();
    this.#statement(
      `INSERT INTO collections
        (id, name, normalized_name, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, name, normalizedName, description ?? null, now, now);
    return this.#requireCollection(id);
  }

  updateCollection(input: UpdateCollection): Collection {
    requireRevision(input.expectedRevision, "Collection");
    const name = organizationName(input.name, "Collection", 120);
    const description = organizationOptionalText(input.description, "Collection description", 2_000);
    const normalizedName = normalizeOrganizationName(name);
    if (this.#statement(
      "SELECT 1 FROM collections WHERE normalized_name = ? AND id != ? AND deleted_at IS NULL",
    ).get(normalizedName, input.id)) throw new Error("Collection name is already in use");
    const result = this.#statement(
      `UPDATE collections
       SET name = ?, normalized_name = ?, description = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
    ).run(name, normalizedName, description ?? null, Date.now(), input.id, input.expectedRevision);
    if (Number(result.changes) !== 1) throw new Error("Collection changed elsewhere or no longer exists");
    return this.#requireCollection(input.id);
  }

  deleteCollection(input: DeleteCollection): void {
    requireRevision(input.expectedRevision, "Collection");
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const affectedBooks = this.#statement(
        "SELECT book_id FROM collection_books WHERE collection_id = ?",
      ).all(input.id) as unknown as Array<{ book_id: string }>;
      const result = this.#statement(
        `UPDATE collections SET deleted_at = ?, updated_at = ?, revision = revision + 1
         WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
      ).run(now, now, input.id, input.expectedRevision);
      if (Number(result.changes) !== 1) throw new Error("Collection changed elsewhere or no longer exists");
      this.#statement("DELETE FROM collection_books WHERE collection_id = ?").run(input.id);
      for (const { book_id: bookId } of affectedBooks) this.#touchOrganizationBook(bookId as BookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  createTag(input: NewTag): Tag {
    const id = randomUUID() as TagId;
    const name = organizationName(input.name, "Tag", MAX_TAG_NAME_LENGTH);
    const color = organizationOptionalText(input.color, "Tag color", 32);
    const normalizedName = normalizeOrganizationName(name);
    if (this.#statement(
      "SELECT 1 FROM tags WHERE normalized_name = ? AND deleted_at IS NULL",
    ).get(normalizedName)) throw new Error("Tag name is already in use");
    const now = Date.now();
    this.#statement(
      `INSERT INTO tags (id, name, normalized_name, color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, name, normalizedName, color ?? null, now, now);
    return this.#requireTag(id);
  }

  updateTag(input: UpdateTag): Tag {
    requireRevision(input.expectedRevision, "Tag");
    const name = organizationName(input.name, "Tag", MAX_TAG_NAME_LENGTH);
    const color = organizationOptionalText(input.color, "Tag color", 32);
    const normalizedName = normalizeOrganizationName(name);
    if (this.#statement(
      "SELECT 1 FROM tags WHERE normalized_name = ? AND id != ? AND deleted_at IS NULL",
    ).get(normalizedName, input.id)) throw new Error("Tag name is already in use");
    const result = this.#statement(
      `UPDATE tags
       SET name = ?, normalized_name = ?, color = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
    ).run(name, normalizedName, color ?? null, Date.now(), input.id, input.expectedRevision);
    if (Number(result.changes) !== 1) throw new Error("Tag changed elsewhere or no longer exists");
    return this.#requireTag(input.id);
  }

  deleteTag(input: DeleteTag): void {
    requireRevision(input.expectedRevision, "Tag");
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const affectedBooks = this.#statement(
        `SELECT book_id FROM book_tags WHERE tag_id = ?
         UNION
         SELECT highlights.book_id FROM highlight_tags
         JOIN highlights ON highlights.id = highlight_tags.highlight_id
         WHERE highlight_tags.tag_id = ?`,
      ).all(input.id, input.id) as unknown as Array<{ book_id: string }>;
      const affectedHighlights = this.#statement(
        "SELECT highlight_id FROM highlight_tags WHERE tag_id = ?",
      ).all(input.id) as unknown as Array<{ highlight_id: string }>;
      const result = this.#statement(
        `UPDATE tags SET deleted_at = ?, updated_at = ?, revision = revision + 1
         WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
      ).run(now, now, input.id, input.expectedRevision);
      if (Number(result.changes) !== 1) throw new Error("Tag changed elsewhere or no longer exists");
      this.#statement("DELETE FROM book_tags WHERE tag_id = ?").run(input.id);
      this.#statement("DELETE FROM highlight_tags WHERE tag_id = ?").run(input.id);
      for (const { highlight_id: highlightId } of affectedHighlights) {
        this.#statement(
          "UPDATE highlights SET updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted = 0",
        ).run(now, highlightId);
      }
      for (const { book_id: bookId } of affectedBooks) this.#touchOrganizationBook(bookId as BookId, now);
      detachNotesFromContainer(this.#database, "tag", input.id, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  setBookCollectionMembership(input: SetBookCollectionMembership): BookOrganization {
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      this.#requireCollection(input.collectionId);
      if (input.included) this.#requireMembershipCapacity(
        "collection_books", "book_id", input.bookId, "collection_id", input.collectionId, "collections",
      );
      const result = input.included
        ? this.#statement(
          "INSERT OR IGNORE INTO collection_books (collection_id, book_id, created_at) VALUES (?, ?, ?)",
        ).run(input.collectionId, input.bookId, now)
        : this.#statement("DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?")
          .run(input.collectionId, input.bookId);
      if (Number(result.changes) === 1) {
        this.#statement("UPDATE collections SET updated_at = ?, revision = revision + 1 WHERE id = ?")
          .run(now, input.collectionId);
        this.#touchOrganizationBook(input.bookId, now);
      }
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.getBookOrganization(input.bookId)!;
  }

  setBookTagMembership(input: SetBookTagMembership): BookOrganization {
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      this.#requireTag(input.tagId);
      if (input.included) this.#requireMembershipCapacity(
        "book_tags", "book_id", input.bookId, "tag_id", input.tagId, "tags",
      );
      const result = input.included
        ? this.#statement("INSERT OR IGNORE INTO book_tags (tag_id, book_id, created_at) VALUES (?, ?, ?)")
          .run(input.tagId, input.bookId, now)
        : this.#statement("DELETE FROM book_tags WHERE tag_id = ? AND book_id = ?")
          .run(input.tagId, input.bookId);
      if (Number(result.changes) === 1) {
        this.#statement("UPDATE tags SET updated_at = ?, revision = revision + 1 WHERE id = ?")
          .run(now, input.tagId);
        this.#touchOrganizationBook(input.bookId, now);
      }
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.getBookOrganization(input.bookId)!;
  }

  setHighlightTagMembership(input: SetHighlightTagMembership): BookOrganization {
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      this.#requireHighlight(input.bookId, input.highlightId);
      if (input.expectedHighlightRevision !== undefined) {
        const current = this.#statement("SELECT revision FROM highlights WHERE id = ? AND book_id = ? AND deleted = 0")
          .get(input.highlightId, input.bookId) as { revision: number } | undefined;
        if (current?.revision !== input.expectedHighlightRevision) throw new Error("Highlight changed elsewhere or no longer exists");
      }
      this.#requireTag(input.tagId);
      if (input.included) this.#requireMembershipCapacity(
        "highlight_tags", "highlight_id", input.highlightId, "tag_id", input.tagId, "tags",
      );
      const result = input.included
        ? this.#statement("INSERT OR IGNORE INTO highlight_tags (tag_id, highlight_id, created_at) VALUES (?, ?, ?)")
          .run(input.tagId, input.highlightId, now)
        : this.#statement("DELETE FROM highlight_tags WHERE tag_id = ? AND highlight_id = ?")
          .run(input.tagId, input.highlightId);
      if (Number(result.changes) === 1) {
        this.#statement("UPDATE tags SET updated_at = ?, revision = revision + 1 WHERE id = ?")
          .run(now, input.tagId);
        this.#statement(
          "UPDATE highlights SET updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted = 0",
        ).run(now, input.highlightId);
        this.#touchOrganizationBook(input.bookId, now);
      }
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.getBookOrganization(input.bookId)!;
  }

  #requireMembershipCapacity(
    table: "collection_books" | "book_tags" | "highlight_tags",
    ownerColumn: "book_id" | "highlight_id",
    ownerId: string,
    containerColumn: "collection_id" | "tag_id",
    containerId: string,
    label: "collections" | "tags",
  ): void {
    const state = this.#statement(
      `SELECT count(*) AS count,
         max(CASE WHEN ${containerColumn} = ? THEN 1 ELSE 0 END) AS included
       FROM ${table} WHERE ${ownerColumn} = ?`,
    ).get(containerId, ownerId) as { count: number; included: number | null };
    if (state.included !== 1 && Number(state.count) >= MAX_SYNC_ORGANIZATION_MEMBERSHIPS) {
      throw new Error(`An item can belong to at most ${MAX_SYNC_ORGANIZATION_MEMBERSHIPS} ${label}`);
    }
  }

  listImportSources(provider: ImportProvider): StoredImportSourceProfile[] {
    const rows = this.#statement(
      `SELECT id, provider, display_name, path_hint_hash, updated_at
       FROM import_sources WHERE provider = ? AND retired = 0
       ORDER BY updated_at DESC, display_name COLLATE NOCASE`,
    ).all(provider) as unknown as Array<{
      id: string;
      provider: ImportProvider;
      display_name: string;
      path_hint_hash: string | null;
      updated_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      name: row.display_name,
      lastImportedAt: row.updated_at,
      ...(row.path_hint_hash ? { pathHintHash: row.path_hint_hash } : {}),
    }));
  }

  listImportConflicts(): ImportConflict[] {
    const rows = this.#statement(
      `SELECT import_conflicts.id, import_sources.display_name AS source_name,
              books.title AS book_title, import_conflicts.highlight_id,
              import_conflicts.base_json, import_conflicts.local_json,
              import_conflicts.incoming_json, import_conflicts.created_at
       FROM import_conflicts
       JOIN import_sources ON import_sources.id = import_conflicts.source_id
       JOIN books ON books.id = import_conflicts.book_id
       WHERE import_conflicts.status = 'pending'
       ORDER BY import_conflicts.created_at DESC, import_conflicts.id`,
    ).all() as unknown as ConflictRow[];
    return rows.map((row) => ({
      id: row.id as ImportConflictId,
      sourceName: row.source_name,
      bookTitle: row.book_title,
      kind: row.highlight_id ? "highlight" : "note",
      base: parseStoredAnnotation(row.base_json),
      local: parseStoredAnnotation(row.local_json),
      incoming: parseStoredAnnotation(row.incoming_json),
      createdAt: row.created_at,
    }));
  }

  resolveImportConflict(input: ResolveImportConflict): boolean {
    if (!isUuid(input.id) || !["keep-local", "use-incoming"].includes(input.resolution)) {
      throw new Error("Import conflict resolution is invalid");
    }
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const conflict = this.#statement(
        `SELECT import_conflicts.source_id, import_conflicts.provider_record_id,
                import_conflicts.book_id, import_conflicts.incoming_json,
                import_conflicts.incoming_fingerprint, import_conflicts.base_json,
                import_conflicts.local_json,
                source_annotations.highlight_id, source_annotations.note_id,
                source_annotations.attached_note_id, source_annotations.source_fingerprint,
                source_annotations.canonical_json, source_annotations.detached
         FROM import_conflicts
         JOIN source_annotations
           ON source_annotations.source_id = import_conflicts.source_id
          AND source_annotations.provider_record_id = import_conflicts.provider_record_id
         WHERE import_conflicts.id = ? AND import_conflicts.status = 'pending'`,
      ).get(input.id) as {
        source_id: string;
        provider_record_id: string;
        book_id: string;
        incoming_json: string;
        incoming_fingerprint: string;
        base_json: string;
        local_json: string;
        highlight_id: string | null;
        note_id: string | null;
        attached_note_id: string | null;
        source_fingerprint: string;
        canonical_json: string;
        detached: number;
      } | undefined;
      if (!conflict) throw new Error("Import conflict changed or no longer exists");
      const incoming = parseStoredAnnotation(conflict.incoming_json);
      const currentLocal = this.#localAnnotationSnapshot(
        conflict.book_id as BookId,
        conflict,
        parseStoredAnnotation(conflict.base_json),
      );
      if (fingerprint(currentLocal) !== fingerprint(parseStoredAnnotation(conflict.local_json))) {
        this.#statement(
          "UPDATE import_conflicts SET status = 'superseded' WHERE id = ? AND status = 'pending'",
        ).run(input.id);
        this.#statement(
          `INSERT INTO import_conflicts
            (id, source_id, provider_record_id, book_id, highlight_id, note_id,
             base_json, local_json, incoming_json, incoming_fingerprint, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          randomUUID(), conflict.source_id, conflict.provider_record_id, conflict.book_id,
          conflict.highlight_id, conflict.note_id, conflict.base_json, JSON.stringify(currentLocal),
          conflict.incoming_json, conflict.incoming_fingerprint, now,
        );
        this.#database.exec("COMMIT");
        return false;
      }
      let attachedNoteId = conflict.attached_note_id;
      if (input.resolution === "use-incoming") {
        attachedNoteId = this.#applyIncomingConflict(conflict, incoming, now);
        this.#touchBook(conflict.book_id as BookId, now);
      }
      this.#statement(
        `UPDATE source_annotations
         SET source_fingerprint = ?, canonical_json = ?, last_seen_at = ?,
             detached = ?, attached_note_id = ?
         WHERE source_id = ? AND provider_record_id = ?`,
      ).run(
        conflict.incoming_fingerprint,
        conflict.incoming_json,
        now,
        input.resolution === "keep-local" ? 1 : 0,
        attachedNoteId,
        conflict.source_id,
        conflict.provider_record_id,
      );
      this.#statement(
        `UPDATE import_conflicts SET status = 'superseded'
         WHERE source_id = ? AND provider_record_id = ? AND status = 'pending' AND id != ?`,
      ).run(conflict.source_id, conflict.provider_record_id, input.id);
      const resolved = this.#statement(
        `UPDATE import_conflicts
         SET status = 'resolved', resolution = ?, resolved_at = ?
         WHERE id = ? AND status = 'pending'`,
      ).run(input.resolution, now, input.id);
      if (Number(resolved.changes) !== 1) throw new Error("Import conflict changed or no longer exists");
      this.#database.exec("COMMIT");
      return true;
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Pending sync conflicts beside what the library holds now. Each carries the
   * revision it was read at, so a resolution applies only to the state shown.
   */
  listSyncConflicts(limit = MAX_SYNC_CONFLICT_PAGE): SyncConflictPage {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SYNC_CONFLICT_PAGE) {
      throw new Error("Sync conflict page size is invalid");
    }
    const localDeviceId = this.getSyncState().deviceId;
    const rows = this.#statement(
      `SELECT id, entity_type, entity_id, book_id, losing_body, losing_device_id, created_at
       FROM sync_conflicts WHERE status = 'pending'
       ORDER BY created_at DESC, id LIMIT ?`,
    ).all(limit) as unknown as SyncConflictRow[];
    const total = Number((this.#statement(
      "SELECT count(*) AS count FROM sync_conflicts WHERE status = 'pending'",
    ).get() as { count: number }).count);
    return {
      total,
      conflicts: rows.map((row) => {
        const current = this.#syncConflictTarget(row);
        return {
          id: row.id as SyncConflictId,
          kind: row.entity_type,
          bookId: current.bookId as BookId,
          ...(current.bookTitle === undefined ? {} : { bookTitle: current.bookTitle }),
          preservedBody: row.losing_body,
          preservedOnThisDevice: row.losing_device_id === localDeviceId,
          ...(current.body === undefined ? {} : { currentBody: current.body }),
          ...(current.passageText === undefined ? {} : { passageText: current.passageText }),
          restore: current.restore,
          currentRevision: current.revision,
          createdAt: row.created_at,
        };
      }),
    };
  }

  /**
   * Restore a preserved body under a new identity, which syncs like any other
   * local creation, or discard it. The winning item is never overwritten.
   * Either way the stored copy is cleared, but the fingerprint stays so a
   * redelivered change cannot raise the same review again. Returns false when
   * the item changed since it was shown.
   */
  resolveSyncConflict(input: ResolveSyncConflict): boolean {
    if (!isUuid(input.id) || !["restore", "discard"].includes(input.resolution) ||
        !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new Error("Sync conflict resolution is invalid");
    }
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const row = this.#statement(
        `SELECT id, entity_type, entity_id, book_id, losing_body, losing_device_id, created_at
         FROM sync_conflicts WHERE id = ? AND status = 'pending'`,
      ).get(input.id) as SyncConflictRow | undefined;
      if (!row) throw new Error("Sync conflict changed or no longer exists");
      const target = this.#syncConflictTarget(row);
      if (target.revision !== input.expectedRevision) {
        this.#database.exec("COMMIT");
        return false;
      }
      if (input.resolution === "restore") {
        if (target.restore === "unavailable") throw new Error("This item's book is not available to restore into");
        const bookId = target.bookId as BookId;
        if (row.entity_type === "highlight") {
          const text = requiredText(row.losing_body, "Highlight", 100_000);
          const previous = this.#statement(
            "SELECT source_location, source_created_at FROM highlights WHERE id = ?",
          ).get(row.entity_id) as { source_location: string | null; source_created_at: number | null } | undefined;
          this.#statement(
            `INSERT INTO highlights (id, book_id, text, source_location, source_created_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(randomUUID(), bookId, text, previous?.source_location ?? null, previous?.source_created_at ?? null, now, now);
        } else {
          const markdown = requiredNote(row.losing_body);
          // Rejoin the note's passage when it still has room; otherwise keep
          // the writing as a note on the book rather than refusing it.
          const passage = this.#statement(
            `SELECT notes.highlight_id AS id FROM notes
             JOIN highlights ON highlights.id = notes.highlight_id
             WHERE notes.id = ? AND highlights.book_id = ? AND highlights.deleted = 0 AND highlights.archived = 0`,
          ).get(row.entity_id, bookId) as { id: string } | undefined;
          const room = passage && Number((this.#statement(
            "SELECT count(*) AS count FROM notes WHERE highlight_id = ? AND deleted = 0",
          ).get(passage.id) as { count: number }).count) < MAX_NOTES_PER_HIGHLIGHT;
          this.#statement(
            `INSERT INTO notes (id, book_id, highlight_id, markdown, origin, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'reader', ?, ?)`,
          ).run(randomUUID(), bookId, room ? passage.id : null, markdown, now, now);
        }
        this.#touchBook(bookId, now);
      }
      const resolved = this.#statement(
        `UPDATE sync_conflicts SET status = 'resolved', losing_body = '', winning_body = NULL
         WHERE id = ? AND status = 'pending'`,
      ).run(input.id);
      if (Number(resolved.changes) !== 1) throw new Error("Sync conflict changed or no longer exists");
      this.#database.exec("COMMIT");
      return true;
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  #syncConflictTarget(row: SyncConflictRow): {
    bookId: string;
    bookTitle?: string;
    body?: string;
    passageText?: string;
    restore: SyncConflict["restore"];
    revision: number;
  } {
    const entity = this.#statement(row.entity_type === "highlight"
      ? "SELECT book_id, text AS body, deleted, revision, NULL AS highlight_id FROM highlights WHERE id = ?"
      : "SELECT book_id, markdown AS body, deleted, revision, highlight_id FROM notes WHERE id = ?",
    ).get(row.entity_id) as { book_id: string; body: string; deleted: number; revision: number; highlight_id: string | null } | undefined;
    const tombstone = entity ? undefined : this.#statement(
      "SELECT book_id, revision FROM sync_tombstones WHERE entity_type = ? AND entity_id = ?",
    ).get(row.entity_type, row.entity_id) as { book_id: string; revision: number } | undefined;
    // A merge moves the live row, so its book outranks the one recorded with the conflict.
    const bookId = entity?.book_id ?? tombstone?.book_id ?? row.book_id;
    const book = this.#statement(
      "SELECT title, archived FROM books WHERE id = ? AND deleted_at IS NULL",
    ).get(bookId) as { title: string; archived: number } | undefined;
    const present = entity !== undefined && entity.deleted === 0;
    const passage = entity?.highlight_id ? this.#statement(
      "SELECT text FROM highlights WHERE id = ? AND deleted = 0",
    ).get(entity.highlight_id) as { text: string } | undefined : undefined;
    return {
      bookId,
      ...(book ? { bookTitle: book.title } : {}),
      ...(present ? { body: entity.body } : {}),
      ...(passage ? { passageText: passage.text } : {}),
      restore: !book || book.archived === 1 ? "unavailable" : "copy",
      revision: entity?.revision ?? tombstone?.revision ?? 0,
    };
  }

  /** Bounded note reads for local read-only integrations; never load all book passages. */
  listStandaloneNotes(id: BookId, options: { readonly limit: number; readonly offset: number }): readonly Note[] {
    if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 51 || !Number.isInteger(options.offset) || options.offset < 0 || options.offset > 100000) throw new Error("Note page is invalid");
    return (this.#statement(
      "SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision FROM notes WHERE book_id = ? AND highlight_id IS NULL AND deleted = 0 ORDER BY created_at, id LIMIT ? OFFSET ?",
    ).all(id, options.limit, options.offset) as unknown as NoteRow[]).map(mapNote);
  }

  /** One quote by its id, with the work it belongs to; nothing for a deleted or archived one. */
  getQuote(id: HighlightId): { readonly id: HighlightId; readonly bookId: BookId; readonly bookTitle: string; readonly medium: WorkMedium; readonly text: string; readonly revision: number } | undefined {
    if (!isUuid(id)) return undefined;
    const row = this.#statement(
      `SELECT highlights.id, highlights.book_id, highlights.text, highlights.revision, books.title AS book_title, books.medium
       FROM highlights JOIN books ON books.id = highlights.book_id
       WHERE highlights.id = ? AND highlights.archived = 0 AND highlights.deleted = 0 AND books.archived = 0 AND books.deleted_at IS NULL`,
    ).get(id) as { id: HighlightId; book_id: BookId; text: string; revision: number; book_title: string; medium: WorkMedium } | undefined;
    return row && { id: row.id, bookId: row.book_id, bookTitle: row.book_title, medium: row.medium, text: row.text, revision: row.revision };
  }

  /** Reflections on whole works, newest first, from works still on the shelf. */
  listReflections(query: ReflectionQuery): ReflectionPage {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_HIGHLIGHT_PAGE || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000 ||
        (query.medium !== undefined && query.medium !== "any" && !(WORK_MEDIA as readonly string[]).includes(query.medium)) ||
        (query.bookId !== undefined && !isUuid(query.bookId))) {
      throw new Error("Reflection query is invalid");
    }
    const conditions = ["notes.highlight_id IS NULL", "notes.deleted = 0", "books.deleted_at IS NULL", "books.archived = 0"];
    const parameters: (string | number)[] = [];
    if (query.bookId) { conditions.push(workAndContained("notes.book_id", query.includeContained)); parameters.push(...workAndContainedParameters(query.bookId, query.includeContained)); }
    if (query.medium !== undefined && query.medium !== "any") { conditions.push("books.medium = ?"); parameters.push(query.medium); }
    const rows = this.#statement(
      `SELECT notes.id, notes.book_id, notes.highlight_id, notes.markdown, notes.origin, notes.created_at, notes.updated_at, notes.revision,
              books.title AS book_title, books.authors_json, books.medium
       FROM notes JOIN books ON books.id = notes.book_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY notes.created_at DESC, notes.id DESC LIMIT ? OFFSET ?`,
    ).all(...parameters, limit + 1, offset) as unknown as (NoteRow & { book_title: string; authors_json: string; medium: WorkMedium })[];
    return {
      entries: rows.slice(0, limit).map((row) => ({
        ...mapNote(row),
        bookTitle: row.book_title,
        authors: JSON.parse(row.authors_json) as string[],
        ...(row.medium === "book" ? {} : { medium: row.medium }),
      })),
      hasMore: rows.length > limit,
    };
  }

  getBookContents(id: BookId): BookContents | undefined {
    const book = this.getBook(id);
    if (!book) return undefined;
    return { book, ...readAnnotations(this.#prepare, id, "book") };
  }

  listHighlights(query: HighlightQuery): HighlightPage {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_HIGHLIGHT_PAGE ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      throw new Error("Highlight page is invalid");
    }
    const search = query.search?.trim() ?? "";
    if (search.length > MAX_HIGHLIGHT_SEARCH_LENGTH) throw new Error("Highlight search is invalid");
    if (query.sort !== undefined && !["oldest", "newest", "updated", "relevance"].includes(query.sort)) {
      throw new Error("Highlight sort is invalid");
    }
    if (query.sort === "relevance" && !search) throw new Error("Relevance sorting requires a search");
    if ((query.dateFrom !== undefined && !Number.isSafeInteger(query.dateFrom)) ||
        (query.dateBefore !== undefined && !Number.isSafeInteger(query.dateBefore))) {
      throw new Error("Highlight date filter is invalid");
    }
    if (query.medium !== undefined && query.medium !== "any" && !(WORK_MEDIA as readonly string[]).includes(query.medium)) {
      throw new Error("Highlight medium is invalid");
    }
    // One work's own quotes come whatever its medium. The shared list holds the
    // medium asked for, or every one; left unasked, it keeps to books as the web server does.
    const conditions = ["highlights.archived = 0", "highlights.deleted = 0", "books.archived = 0"];
    const parameters: (string | number)[] = [];
    if (!query.bookId && query.medium !== "any") {
      conditions.push("books.medium = ?");
      parameters.push(query.medium ?? "book");
    }
    const imported = "EXISTS (SELECT 1 FROM source_annotations WHERE source_annotations.highlight_id = highlights.id)";
    if (query.bookId) {
      conditions.push(workAndContained("highlights.book_id", query.includeContained));
      parameters.push(...workAndContainedParameters(query.bookId, query.includeContained));
    }
    let escapedSearch = "";
    if (search) {
      escapedSearch = search.replace(/[\\%_]/gu, (character) => `\\${character}`);
      const pattern = `%${escapedSearch}%`;
      conditions.push(`(highlights.text LIKE ? ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM notes WHERE notes.highlight_id = highlights.id AND notes.deleted = 0
        AND notes.markdown LIKE ? ESCAPE '\\'))`);
      parameters.push(pattern, pattern);
    }
    if (query.source === "imported") conditions.push(imported);
    if (query.source === "manual") conditions.push(`NOT ${imported}`);
    const noted = "EXISTS (SELECT 1 FROM notes WHERE notes.highlight_id = highlights.id AND notes.deleted = 0)";
    if (query.notes === "with") conditions.push(noted);
    if (query.notes === "without") conditions.push(`NOT ${noted}`);
    if (query.tagId) {
      conditions.push("EXISTS (SELECT 1 FROM highlight_tags WHERE highlight_tags.highlight_id = highlights.id AND highlight_tags.tag_id = ?)");
      parameters.push(query.tagId);
    }
    if (query.dateFrom !== undefined || query.dateBefore !== undefined) {
      const from = query.dateFrom ?? Number.MIN_SAFE_INTEGER;
      const before = query.dateBefore ?? Number.MAX_SAFE_INTEGER;
      if (query.dateKind === "imported") {
        conditions.push(`EXISTS (SELECT 1 FROM source_annotations WHERE source_annotations.highlight_id = highlights.id
          AND source_annotations.last_seen_at >= ? AND source_annotations.last_seen_at < ?)`);
      } else {
        conditions.push("COALESCE(highlights.source_created_at, highlights.created_at) >= ? AND COALESCE(highlights.source_created_at, highlights.created_at) < ?");
      }
      parameters.push(from, before);
    }
    const orderParameters: string[] = [];
    const relevanceOrder = `CASE
      WHEN highlights.text = ? COLLATE NOCASE THEN 0
      WHEN highlights.text LIKE ? ESCAPE '\\' THEN 1
      WHEN highlights.text LIKE ? ESCAPE '\\' THEN 2
      WHEN EXISTS (SELECT 1 FROM notes WHERE notes.highlight_id = highlights.id AND notes.deleted = 0 AND notes.markdown = ? COLLATE NOCASE) THEN 3
      WHEN EXISTS (SELECT 1 FROM notes WHERE notes.highlight_id = highlights.id AND notes.deleted = 0 AND notes.markdown LIKE ? ESCAPE '\\') THEN 4
      ELSE 5 END,
      highlights.updated_at DESC, highlights.id DESC`;
    if (query.sort === "relevance") {
      orderParameters.push(search, `${escapedSearch}%`, `%${escapedSearch}%`, search, `${escapedSearch}%`);
    }
    const order = query.sort === "relevance"
      ? relevanceOrder
      : query.sort === "newest"
      ? "COALESCE(highlights.source_created_at, highlights.created_at) DESC, highlights.created_at DESC, highlights.id DESC"
      : query.sort === "updated"
        ? "highlights.updated_at DESC, highlights.id DESC"
        : "COALESCE(highlights.source_created_at, highlights.created_at), highlights.created_at, highlights.id";
    return this.readSnapshot(() => {
      const found = this.#highlightOrder(
        `SELECT highlights.id FROM highlights JOIN books ON books.id = highlights.book_id
         WHERE ${conditions.join(" AND ")} ORDER BY ${order}`,
        [...parameters, ...orderParameters], offset, limit + 1);
      const ids = found.slice(0, limit);
      let page: (HighlightRow & { book_title: string; authors_json: string; medium: WorkMedium; imported: number })[] = [];
      const notesByHighlight = new Map<string, Note[]>();
      const tagsByHighlight = new Map<string, TagId[]>();
      if (ids.length > 0) {
        const placeholders = ids.map(() => "?").join(", ");
        const rows = new Map((this.#statement(
          `SELECT highlights.id, highlights.book_id, highlights.text, highlights.colour, highlights.source_location,
                  highlights.location_json, highlights.source_created_at, highlights.created_at, highlights.updated_at,
                  highlights.revision, books.title AS book_title, books.authors_json, books.medium,
                  ${imported} AS imported
           FROM highlights JOIN books ON books.id = highlights.book_id
           WHERE highlights.id IN (${placeholders})`,
        ).all(...ids) as unknown as typeof page).map((row) => [row.id, row]));
        page = ids.map((id) => rows.get(id)!);
        const notes = (this.#statement(
          `SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision
           FROM notes WHERE highlight_id IN (${placeholders}) AND deleted = 0
           ORDER BY created_at, id`,
        ).all(...ids) as unknown as NoteRow[]).map(mapNote);
        for (const note of notes) {
          const attached = notesByHighlight.get(note.highlightId!) ?? [];
          attached.push(note);
          notesByHighlight.set(note.highlightId!, attached);
        }
        const tagRows = this.#statement(
          `SELECT highlight_tags.highlight_id, highlight_tags.tag_id
           FROM highlight_tags JOIN tags ON tags.id = highlight_tags.tag_id
           WHERE highlight_tags.highlight_id IN (${placeholders})
           ORDER BY tags.name COLLATE NOCASE`,
        ).all(...ids) as unknown as { highlight_id: string; tag_id: string }[];
        for (const row of tagRows) {
          const tagIds = tagsByHighlight.get(row.highlight_id) ?? [];
          tagIds.push(row.tag_id as TagId);
          tagsByHighlight.set(row.highlight_id, tagIds);
        }
      }
      return {
        entries: page.map((row) => ({
          id: row.id as HighlightId,
          bookId: row.book_id as BookId,
          text: row.text,
          ...(row.source_location ? { sourceLocation: row.source_location } : {}),
          ...(row.location_json ? { location: normalizeQuoteLocation(row.medium, JSON.parse(row.location_json)) } : {}),
          ...(row.colour ? { colour: row.colour } : {}),
          ...(row.source_created_at !== null ? { sourceCreatedAt: row.source_created_at } : {}),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          revision: row.revision,
          notes: notesByHighlight.get(row.id) ?? [],
          bookTitle: row.book_title,
          authors: parseAuthors(row.authors_json, row.book_id),
          ...(row.medium === "book" ? {} : { medium: row.medium }),
          imported: row.imported === 1,
          tagIds: tagsByHighlight.get(row.id) ?? [],
        })),
        hasMore: found.length > limit,
      };
    });
  }

  /**
   * The ids of one page of quotes, in order. A list reads on page by page, and
   * reads every page again after a change; sorting the whole library for each
   * one took most of the time, so past the first page the order is worked out
   * once and kept until the library changes.
   */
  #highlightOrder(sql: string, parameters: readonly (string | number)[], offset: number, count: number): readonly string[] {
    const version = this.changeVersion();
    const key = JSON.stringify([sql, parameters]);
    const kept = this.#keptHighlightOrder;
    if (kept?.version === version && kept.key === key) return kept.ids.slice(offset, offset + count);
    const ids = (limit: number) => (this.#statement(`${sql} LIMIT ?`).all(...parameters, limit) as { id: string }[]).map(({ id }) => id);
    // Most lists and searches are never read past their first page.
    if (offset === 0) return ids(count);
    const all = ids(-1);
    this.#keptHighlightOrder = { version, key, ids: all };
    return all.slice(offset, offset + count);
  }

  createHighlight(input: NewHighlight): BookContents["highlights"][number] {
    const colour = normalizeHighlightColour(input.colour);
    const text = requiredText(input.text, "Highlight", 100_000);
    const sourceLocation = optionalText(input.sourceLocation, 2_000);
    const noteMarkdown = input.noteMarkdown === undefined ? undefined : requiredNote(input.noteMarkdown);
    const id = randomUUID() as HighlightId;
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      const location = input.location === undefined ? undefined : normalizeQuoteLocation(this.getWork(input.bookId)!.medium, input.location);
      this.#statement(
        `INSERT INTO highlights
          (id, book_id, text, source_location, location_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, input.bookId, text, sourceLocation ?? null, location ? JSON.stringify(location) : null, now, now);
      if (colour) this.#statement("UPDATE highlights SET colour = ? WHERE id = ?").run(colour, id);
      if (noteMarkdown) {
        this.#statement(
          `INSERT INTO notes (id, book_id, highlight_id, markdown, origin, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'reader', ?, ?)`,
        ).run(randomUUID(), input.bookId, id, noteMarkdown, now, now);
      }
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#requireHighlight(input.bookId, id);
  }

  updateHighlight(input: UpdateHighlight): BookContents["highlights"][number] {
    const colour = normalizeHighlightColour(input.colour);
    const previous = this.#requireHighlight(input.bookId, input.id);
    const text = requiredText(input.text, "Highlight", 100_000);
    const location = input.location === undefined ? previous.location
      : input.location === null ? undefined : normalizeQuoteLocation(this.getWork(input.bookId)!.medium, input.location);
    const sourceLocation = optionalText(input.sourceLocation, 2_000);
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
      throw new Error("Highlight revision is invalid");
    }
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const result = this.#statement(
        `UPDATE highlights
         SET text = ?, source_location = ?, location_json = ?, colour = COALESCE(?, colour), updated_at = ?, revision = revision + 1
         WHERE id = ? AND book_id = ? AND revision = ? AND archived = 0 AND deleted = 0`,
      ).run(text, sourceLocation ?? null, location ? JSON.stringify(location) : null, colour ?? null, now, input.id, input.bookId, input.expectedRevision);
      if (Number(result.changes) !== 1) throw new Error("Highlight changed elsewhere or no longer exists");
      if (text !== previous.text || sourceLocation !== previous.sourceLocation || JSON.stringify(location) !== JSON.stringify(previous.location)) this.#statement(
        "UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?",
      ).run(input.id);
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#requireHighlight(input.bookId, input.id);
  }

  createNote(input: NewNote): Note {
    const markdown = requiredNote(input.markdown);
    const id = randomUUID() as NoteId;
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      if (input.highlightId) this.#requireHighlight(input.bookId, input.highlightId);
      if (input.highlightId) {
        const count = this.#statement(
          "SELECT COUNT(*) AS count FROM notes WHERE highlight_id = ? AND deleted = 0",
        ).get(input.highlightId) as { count: number };
        if (Number(count.count) >= MAX_NOTES_PER_HIGHLIGHT) {
          throw new Error(`A passage can have at most ${MAX_NOTES_PER_HIGHLIGHT} active notes`);
        }
      }
      this.#statement(
        `INSERT INTO notes
          (id, book_id, highlight_id, markdown, origin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, input.bookId, input.highlightId ?? null, markdown, input.origin ?? "reader", now, now);
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#requireNote(input.bookId, id);
  }

  updateNote(input: UpdateNote): Note {
    const markdown = requiredNote(input.markdown);
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
      throw new Error("Note revision is invalid");
    }
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const importedAttachment = this.#statement(
        `SELECT highlight_id FROM notes
         WHERE id = ? AND book_id = ? AND revision = ? AND origin = 'import' AND deleted = 0`,
      ).get(input.id, input.bookId, input.expectedRevision) as { highlight_id: string | null } | undefined;
      const result = this.#statement(
        `UPDATE notes
         SET markdown = ?, origin = 'reader', updated_at = ?, revision = revision + 1
         WHERE id = ? AND book_id = ? AND revision = ? AND deleted = 0`,
      ).run(markdown, now, input.id, input.bookId, input.expectedRevision);
      if (Number(result.changes) !== 1) throw new Error("Note changed elsewhere or no longer exists");
      this.#statement("UPDATE source_annotations SET detached = 1 WHERE note_id = ?").run(input.id);
      if (importedAttachment?.highlight_id) {
        this.#statement("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?")
          .run(importedAttachment.highlight_id);
      }
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#requireNote(input.bookId, input.id);
  }

  deleteHighlight(input: DeleteHighlight): AnnotationDeletionReceipt {
    requireRevision(input.expectedRevision, "Highlight");
    const now = Date.now();
    let notesDeleted: number;
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      const result = this.#statement(
        `UPDATE highlights SET deleted = 1, updated_at = ?, revision = revision + 1
         WHERE id = ? AND book_id = ? AND revision = ? AND archived = 0 AND deleted = 0`,
      ).run(now, input.id, input.bookId, input.expectedRevision);
      if (Number(result.changes) !== 1) throw new Error("Highlight changed elsewhere or no longer exists");
      const notes = this.#statement(
        `UPDATE notes SET deleted = 1, updated_at = ?, revision = revision + 1
         WHERE highlight_id = ? AND deleted = 0`,
      ).run(now, input.id);
      notesDeleted = Number(notes.changes);
      // Memberships go with the passage, and every container whose contents
      // changed advances, exactly as an explicit removal would.
      const threads = this.#statement(
        "SELECT thread_id FROM thread_highlights WHERE highlight_id = ?",
      ).all(input.id) as unknown as Array<{ thread_id: string }>;
      this.#statement("DELETE FROM thread_highlights WHERE highlight_id = ?").run(input.id);
      for (const { thread_id: threadId } of threads) {
        this.#statement("UPDATE threads SET updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL")
          .run(now, threadId);
      }
      const tags = this.#statement(
        "SELECT tag_id FROM highlight_tags WHERE highlight_id = ?",
      ).all(input.id) as unknown as Array<{ tag_id: string }>;
      this.#statement("DELETE FROM highlight_tags WHERE highlight_id = ?").run(input.id);
      for (const { tag_id: tagId } of tags) {
        this.#statement("UPDATE tags SET updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL")
          .run(now, tagId);
      }
      // The reader's deletion outranks later imports of the same record, and
      // any review still waiting for it no longer has anything to decide.
      this.#statement("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?").run(input.id);
      this.#statement(
        "UPDATE import_conflicts SET status = 'superseded' WHERE highlight_id = ? AND status = 'pending'",
      ).run(input.id);
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return {
      bookId: input.bookId,
      bookRevision: this.getWork(input.bookId)!.revision,
      revision: input.expectedRevision + 1,
      notesDeleted,
      complete: true,
    };
  }

  deleteNote(input: DeleteNote): AnnotationDeletionReceipt {
    requireRevision(input.expectedRevision, "Note");
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      const note = this.#statement(
        `SELECT highlight_id, origin FROM notes
         WHERE id = ? AND book_id = ? AND revision = ? AND deleted = 0`,
      ).get(input.id, input.bookId, input.expectedRevision) as { highlight_id: string | null; origin: string } | undefined;
      if (!note) throw new Error("Note changed elsewhere or no longer exists");
      this.#statement(
        "UPDATE notes SET deleted = 1, updated_at = ?, revision = revision + 1 WHERE id = ?",
      ).run(now, input.id);
      this.#statement("UPDATE source_annotations SET detached = 1 WHERE note_id = ?").run(input.id);
      this.#statement(
        "UPDATE import_conflicts SET status = 'superseded' WHERE note_id = ? AND status = 'pending'",
      ).run(input.id);
      // An imported note attached to a passage is re-supplied with that
      // passage; detaching the passage keeps a later import from restoring it.
      if (note.origin === "import" && note.highlight_id) {
        this.#statement("UPDATE source_annotations SET detached = 1 WHERE highlight_id = ?").run(note.highlight_id);
      }
      detachNoteMemberships(this.#database, input.id, now);
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return { bookId: input.bookId, bookRevision: this.getWork(input.bookId)!.revision, revision: input.expectedRevision + 1, notesDeleted: 1, complete: true };
  }

  getHighlightSource(bookId: BookId, highlightId: HighlightId): HighlightSource | undefined {
    const origin = this.#latestHighlightOrigin(bookId, highlightId);
    if (!origin) return undefined;
    const highlight = this.#requireHighlight(bookId, highlightId);
    const attached = origin.link.attached_note_id
      ? highlight.notes.find(({ id }) => id === origin.link.attached_note_id)?.markdown
      : undefined;
    const sourceNote = importedNoteBody(origin.annotation.note);
    const differs = highlight.location !== undefined || highlight.text !== origin.annotation.text ||
      (highlight.sourceLocation ?? undefined) !== origin.annotation.location ||
      attached !== sourceNote;
    return {
      sourceName: origin.sourceName,
      text: origin.annotation.text ?? "",
      ...(origin.annotation.location ? { location: origin.annotation.location } : {}),
      ...(sourceNote ? { note: sourceNote } : {}),
      differs,
      resetToken: this.#highlightResetToken(origin),
    };
  }

  /**
   * Replace an edited passage (and its imported note) with the latest imported
   * original, then let future imports update it again. The change is an
   * ordinary revision-checked edit, so it syncs like any other.
   */
  resetHighlightToSource(input: ResetHighlightToSource): BookContents["highlights"][number] {
    requireRevision(input.expectedRevision, "Highlight");
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      this.#requireActiveBook(input.bookId);
      const origin = this.#latestHighlightOrigin(input.bookId, input.id);
      if (!origin?.annotation.text) throw new Error("This passage has no imported original");
      if (input.resetToken !== this.#highlightResetToken(origin)) {
        throw new Error("The imported original or its attached note changed after it was reviewed");
      }
      const result = this.#statement(
        `UPDATE highlights SET text = ?, source_location = ?, source_created_at = ?, location_json = NULL, updated_at = ?, revision = revision + 1
         WHERE id = ? AND book_id = ? AND revision = ? AND archived = 0 AND deleted = 0`,
      ).run(
        origin.annotation.text, origin.annotation.location ?? null, origin.annotation.createdAt ?? null, now,
        input.id, input.bookId, input.expectedRevision,
      );
      if (Number(result.changes) !== 1) throw new Error("Highlight changed elsewhere or no longer exists");
      const attachedNoteId = this.#reconcileImportedNote(
        input.bookId, input.id, origin.link.attached_note_id, origin.annotation.note, now, { notesCreated: 0 },
      );
      this.#statement(
        `UPDATE source_annotations
         SET detached = 0, attached_note_id = ?, source_fingerprint = ?, canonical_json = ?, last_seen_at = ?
         WHERE source_id = ? AND provider_record_id = ?`,
      ).run(attachedNoteId, fingerprint(origin.annotation), JSON.stringify(origin.annotation), now, origin.sourceId, origin.providerRecordId);
      this.#statement(
        "UPDATE import_conflicts SET status = 'superseded' WHERE highlight_id = ? AND status = 'pending'",
      ).run(input.id);
      this.#touchBook(input.bookId, now);
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
    return this.#requireHighlight(input.bookId, input.id);
  }

  #latestHighlightOrigin(bookId: BookId, highlightId: HighlightId) {
    const link = this.#statement(
      `SELECT source_annotations.source_id, source_annotations.provider_record_id,
              source_annotations.source_fingerprint, source_annotations.canonical_json,
              source_annotations.highlight_id, source_annotations.note_id,
              source_annotations.attached_note_id, source_annotations.detached,
              import_sources.display_name
       FROM source_annotations
       JOIN import_sources ON import_sources.id = source_annotations.source_id
       JOIN highlights ON highlights.id = source_annotations.highlight_id
       WHERE source_annotations.highlight_id = ? AND highlights.book_id = ? AND highlights.deleted = 0
       ORDER BY source_annotations.last_seen_at DESC LIMIT 1`,
    ).get(highlightId, bookId) as (SourceAnnotationLink & { source_id: string; provider_record_id: string; display_name: string }) | undefined;
    if (!link) return undefined;
    // A pending review holds the newest version the source sent.
    const pending = this.#statement(
      `SELECT incoming_json FROM import_conflicts
       WHERE source_id = ? AND provider_record_id = ? AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
    ).get(link.source_id, link.provider_record_id) as { incoming_json: string } | undefined;
    return {
      link,
      sourceId: link.source_id,
      providerRecordId: link.provider_record_id,
      sourceName: link.display_name,
      annotation: parseStoredAnnotation(pending?.incoming_json ?? link.canonical_json),
    };
  }

  #highlightResetToken(origin: {
    readonly link: SourceAnnotationLink;
    readonly sourceId: string;
    readonly providerRecordId: string;
    readonly annotation: ImportAnnotation;
  }): string {
    const note = origin.link.attached_note_id ? this.#statement(
      "SELECT id, markdown, origin, revision, deleted FROM notes WHERE id = ?",
    ).get(origin.link.attached_note_id) as {
      id: string;
      markdown: string;
      origin: string;
      revision: number;
      deleted: number;
    } | undefined : undefined;
    return fingerprint({
      sourceId: origin.sourceId,
      providerRecordId: origin.providerRecordId,
      annotation: origin.annotation,
      attachedNote: note ?? null,
    });
  }

  deleteBook(input: DeleteBook): void {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw new Error("Book revision is invalid");
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const book = this.#statement("SELECT revision, archived FROM books WHERE id = ? AND deleted_at IS NULL").get(input.id) as { revision: number; archived: number } | undefined;
      if (!book || book.archived !== 1 || book.revision !== input.expectedRevision) throw new Error("Only an unchanged archived item can be deleted");
      const now = Date.now();
      // Episodes live only on their show's page, so they go with it. Songs keep their own place on the shelf.
      const episodes = this.#statement(
        `SELECT child.id, child.revision FROM work_links
         JOIN books AS child ON child.id = work_links.to_work_id AND child.deleted_at IS NULL AND child.medium = 'episode'
         WHERE work_links.kind = 'contains' AND work_links.from_work_id = ? AND work_links.deleted_at IS NULL`,
      ).all(input.id) as unknown as Array<{ id: string; revision: number }>;
      tombstoneBook(this.#database, input.id, book.revision, now);
      for (const episode of episodes) tombstoneBook(this.#database, episode.id, episode.revision, now);
      this.#database.exec("COMMIT");
    } catch (error) { this.#database.exec("ROLLBACK"); throw error; }
  }

  setBookArchived(input: SetBookArchived): BookArchiveChange {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
      throw new Error("Book revision is invalid");
    }
    const now = Date.now();
    const result = this.#statement(
      `UPDATE books SET archived = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND archived != ? AND deleted_at IS NULL
       RETURNING id, archived, revision, updated_at`,
    ).get(input.archived ? 1 : 0, now, input.id, input.expectedRevision, input.archived ? 1 : 0) as
      | { id: string; archived: number; revision: number; updated_at: number }
      | undefined;
    if (!result) throw new Error("Book changed elsewhere or is already in that shelf");
    return {
      bookId: result.id as BookId,
      archived: result.archived === 1,
      revision: result.revision,
      updatedAt: result.updated_at,
    };
  }

  mergeBooks(input: MergeBooks): MergeBooksReceipt {
    if (input.sourceBookId === input.targetBookId) throw new Error("Choose two different books");
    if (![input.expectedSourceRevision, input.expectedTargetRevision].every((revision) => Number.isSafeInteger(revision) && revision > 0)) {
      throw new Error("Book revision is invalid");
    }
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      for (const [table, containerColumn, label] of [
        ["collection_books", "collection_id", "collections"],
        ["book_tags", "tag_id", "tags"],
      ] as const) {
        const union = this.#statement(
          `SELECT count(DISTINCT ${containerColumn}) AS count FROM ${table} WHERE book_id IN (?, ?)`,
        ).get(input.sourceBookId, input.targetBookId) as { count: number };
        if (Number(union.count) > MAX_SYNC_ORGANIZATION_MEMBERSHIPS) {
          throw new Error(`A merged book can belong to at most ${MAX_SYNC_ORGANIZATION_MEMBERSHIPS} ${label}`);
        }
      }
      const target = this.#statement(
        `UPDATE books SET updated_at = ?, revision = revision + 1
         WHERE id = ? AND revision = ? AND archived = 0 AND deleted_at IS NULL AND medium = 'book'
         RETURNING status, completed_on, revision`,
      ).get(now, input.targetBookId, input.expectedTargetRevision) as
        | { status: ReadingStatus; completed_on: string | null; revision: number }
        | undefined;
      if (!target) throw new Error("Target book changed or no longer exists");

      const source = this.#statement(
        `UPDATE books SET archived = 1, updated_at = ?, revision = revision + 1
         WHERE id = ? AND revision = ? AND archived = 0 AND deleted_at IS NULL AND medium = 'book'
         RETURNING revision`,
      ).get(now, input.sourceBookId, input.expectedSourceRevision) as { revision: number } | undefined;
      if (!source) throw new Error("Source book changed or no longer exists");

      const affectedCollections = this.#statement(
        "SELECT collection_id AS id FROM collection_books WHERE book_id = ?",
      ).all(input.sourceBookId) as unknown as Array<{ id: string }>;
      const affectedTags = this.#statement(
        "SELECT tag_id AS id FROM book_tags WHERE book_id = ?",
      ).all(input.sourceBookId) as unknown as Array<{ id: string }>;

      const highlights = this.#statement(
        `UPDATE highlights SET book_id = ?, updated_at = ?, revision = revision + 1
         WHERE book_id = ?`,
      ).run(input.targetBookId, now, input.sourceBookId);
      const notes = this.#statement(
        `UPDATE notes SET book_id = ?, updated_at = ?, revision = revision + 1
         WHERE book_id = ?`,
      ).run(input.targetBookId, now, input.sourceBookId);
      this.#statement("UPDATE source_books SET book_id = ? WHERE book_id = ?")
        .run(input.targetBookId, input.sourceBookId);
      this.#statement("UPDATE import_conflicts SET book_id = ? WHERE book_id = ? AND status = 'pending'")
        .run(input.targetBookId, input.sourceBookId);
      this.#statement("UPDATE sync_conflicts SET book_id = ? WHERE book_id = ? AND status = 'pending'")
        .run(input.targetBookId, input.sourceBookId);
      const statusEvents = this.#statement(
        "SELECT count(*) AS count FROM reading_status_events WHERE book_id IN (?, ?)",
      ).get(input.sourceBookId, input.targetBookId) as { count: number };
      if (Number(statusEvents.count) + 1 > MAX_STATUS_EVENTS_PER_BOOK) {
        throw new Error(`A merged book can keep at most ${MAX_STATUS_EVENTS_PER_BOOK} reading-status changes`);
      }
      this.#statement("UPDATE reading_status_events SET book_id = ? WHERE book_id = ?")
        .run(input.targetBookId, input.sourceBookId);
      if (statusEvents.count > 0) {
        this.#statement(
          `INSERT INTO reading_status_events
            (id, book_id, status, source, changed_at, completed_on, book_revision)
           VALUES (?, ?, ?, 'merge', ?, ?, ?)`,
        ).run(randomUUID(), input.targetBookId, target.status, now, target.completed_on, target.revision);
      }
      this.#statement(
        `INSERT OR IGNORE INTO collection_books (collection_id, book_id, created_at)
         SELECT collection_id, ?, created_at FROM collection_books WHERE book_id = ?`,
      ).run(input.targetBookId, input.sourceBookId);
      this.#statement("DELETE FROM collection_books WHERE book_id = ?").run(input.sourceBookId);
      this.#statement(
        `INSERT OR IGNORE INTO book_tags (tag_id, book_id, created_at)
         SELECT tag_id, ?, created_at FROM book_tags WHERE book_id = ?`,
      ).run(input.targetBookId, input.sourceBookId);
      this.#statement("DELETE FROM book_tags WHERE book_id = ?").run(input.sourceBookId);
      for (const { id } of affectedCollections) {
        this.#statement("UPDATE collections SET updated_at = ?, revision = revision + 1 WHERE id = ?")
          .run(now, id);
      }
      for (const { id } of affectedTags) {
        this.#statement("UPDATE tags SET updated_at = ?, revision = revision + 1 WHERE id = ?")
          .run(now, id);
      }
      this.#database.exec("COMMIT");
      return {
        sourceBookId: input.sourceBookId,
        targetBookId: input.targetBookId,
        highlightsMoved: Number(highlights.changes),
        notesMoved: Number(notes.changes),
        sourceRevision: source.revision,
        targetRevision: target.revision,
      };
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  /** Candidate selection is reviewed by the reader; metadata alone never merges books. */
  reviewImportBooks(document: ImportDocument, provider: ImportProvider): ImportBookMatch[] {
    const byTitle = new Map<string, Book[]>();
    const byIsbn = new Map<string, Book[]>();
    const all = new Map<BookId, Book>();
    for (const book of this.listBooks({ includeArchived: true })) {
      all.set(book.id, book);
      const title = normalizeBookText(book.title);
      byTitle.set(title, [...(byTitle.get(title) ?? []), book]);
      if (book.isbn13) byIsbn.set(book.isbn13, [...(byIsbn.get(book.isbn13) ?? []), book]);
    }
    const incomingIds = new Set(document.books.map((book) => book.providerRecordId));
    const sourceLinks = new Map<string, { sourceId: string; bookId: BookId }[]>();
    for (const row of this.#database.prepare("SELECT provider_record_id, source_id, book_id FROM source_books JOIN import_sources ON import_sources.id=source_books.source_id WHERE import_sources.provider=? AND import_sources.retired=0").iterate(provider) as Iterable<{ provider_record_id: string; source_id: string; book_id: BookId }>) {
      if (!incomingIds.has(row.provider_record_id) || !all.has(row.book_id)) continue;
      sourceLinks.set(row.provider_record_id, [...(sourceLinks.get(row.provider_record_id) ?? []), { sourceId: row.source_id, bookId: row.book_id }]);
    }
    // Metadata can have been edited on the first computer. Build a bounded
    // lookup of the incoming quotation/date keys and scan existing passages once.
    const wanted = new Set<string>();
    const keysByBook = new Map<string, Set<string>>();
    for (const annotation of document.annotations) {
      if (!annotation.text || annotation.createdAt === undefined) continue;
      const key = fingerprint([annotation.text, annotation.createdAt]);
      wanted.add(key);
      const keys = keysByBook.get(annotation.bookProviderRecordId) ?? new Set<string>();
      keys.add(key); keysByBook.set(annotation.bookProviderRecordId, keys);
    }
    const evidence = new Map<string, Set<BookId>>();
    if (all.size && wanted.size) for (const row of this.#database.prepare("SELECT book_id, text, source_created_at FROM highlights WHERE source_created_at IS NOT NULL AND deleted=0").iterate() as Iterable<{ book_id: BookId; text: string; source_created_at: number }>) {
      if (!all.has(row.book_id)) continue;
      const key = fingerprint([row.text, row.source_created_at]);
      if (!wanted.has(key)) continue;
      const ids = evidence.get(key) ?? new Set<BookId>(); ids.add(row.book_id); evidence.set(key, ids);
    }
    const works = this.#importWorkCandidates(document);
    return document.books.flatMap((incoming) => {
      const links = sourceLinks.get(incoming.providerRecordId) ?? [];
      if (document.library || incoming.work) {
        const found = works(incoming);
        for (const link of links) {
          const linkedWork = this.getWork(link.bookId);
          if (linkedWork) found.candidates.set(linkedWork.id, linkedWork);
        }
        return found.candidates.size ? [{
          providerRecordId: incoming.providerRecordId, links, confident: found.confident || links.length > 0,
          candidates: [...found.candidates.values()].slice(0, 20).map(({ id, title, authors, archived, releaseYear }) => ({ bookId: id, title, authors, archived, ...(releaseYear !== undefined ? { releaseYear } : {}) })),
        }] : [];
      }
      const authors = new Set(incoming.authors.map(normalizeBookText));
      const isbn = incoming.isbn13 ? normalizeIsbn13(incoming.isbn13) : undefined;
      const candidates = new Map<BookId, Book>();
      let isbnMatch = false;
      for (const book of [...(isbn ? byIsbn.get(isbn) ?? [] : []), ...(byTitle.get(normalizeBookText(incoming.title)) ?? [])]) {
        if (isbn && book.isbn13 && isbn !== book.isbn13) continue;
        const sameIsbn = Boolean(isbn && isbn === book.isbn13);
        if (!sameIsbn && (!authors.size || !book.authors.some((author) => authors.has(normalizeBookText(author))))) continue;
        isbnMatch ||= sameIsbn;
        candidates.set(book.id, book);
      }
      const passageMatches = new Set<BookId>();
      for (const key of keysByBook.get(incoming.providerRecordId) ?? []) for (const id of evidence.get(key) ?? []) passageMatches.add(id);
      if (passageMatches.size) {
        candidates.clear();
        for (const id of passageMatches) candidates.set(id, all.get(id)!);
      }
      for (const link of links) candidates.set(link.bookId, all.get(link.bookId)!);
      const confident = passageMatches.size > 0 || links.length > 0 || isbnMatch;
      return candidates.size ? [{ providerRecordId: incoming.providerRecordId, links, confident, candidates: [...candidates.values()].slice(0, 20).map(({ id, title, authors, archived }) => ({ bookId: id, title, authors, archived })) }] : [];
    });
  }

  /**
   * Matching for films, shows, music, games and Leaflogue exports. A record
   * whose Leaflogue id is a live work here is that work, for certain. Otherwise
   * a work of the same medium and title is offered; it is chosen for the reader
   * only when it is the one such work and both carry the same year (remakes
   * share a title, not a year). A book from an export without an id match
   * falls back to the title-and-author rule, which is never chosen alone.
   */
  #importWorkCandidates(document: ImportDocument): (incoming: ImportBook) => { candidates: Map<BookId, Work>; confident: boolean } {
    const byTitle = new Map<string, Work[]>();
    for (const row of this.#database.prepare("SELECT id, medium, title FROM books WHERE deleted_at IS NULL").iterate() as Iterable<{ id: BookId; medium: WorkMedium; title: string }>) {
      const key = `${row.medium}\u0000${normalizeBookText(row.title)}`;
      byTitle.set(key, [...(byTitle.get(key) ?? []), row as never]);
    }
    const cache = new Map<BookId, Work | undefined>();
    const work = (id: BookId) => cache.has(id) ? cache.get(id) : cache.set(id, this.getWork(id)).get(id);
    return (incoming) => {
      const medium = importedMedium(incoming);
      const candidates = new Map<BookId, Work>();
      const byId = document.library && isUuid(incoming.providerRecordId) ? work(incoming.providerRecordId as BookId) : undefined;
      if (byId?.medium === medium) return { candidates: candidates.set(byId.id, byId), confident: true };
      const sameTitle = (byTitle.get(`${medium}\u0000${normalizeBookText(incoming.title)}`) ?? []).flatMap(({ id }) => work(id) ?? []);
      const year = incoming.work?.releaseYear;
      const sameYear = sameTitle.filter((candidate) => year === undefined || candidate.releaseYear === undefined || candidate.releaseYear === year);
      if (medium === "book") {
        const authors = new Set(incoming.authors.map(normalizeBookText));
        for (const book of sameTitle) if (authors.size && book.authors.some((author) => authors.has(normalizeBookText(author)))) candidates.set(book.id, book);
        return { candidates, confident: false };
      }
      for (const candidate of sameYear) candidates.set(candidate.id, candidate);
      return { candidates, confident: sameYear.length === 1 && year !== undefined && sameYear[0]!.releaseYear === year };
    };
  }

  importDocument(input: {
    readonly document: ImportDocument;
    readonly bookSelections?: readonly ImportBookSelection[];
    readonly fileName: string;
    readonly provider: ImportProvider;
    readonly source: {
      readonly id: string;
      readonly name?: string;
      readonly pathHintHash?: string;
    };
    readonly warnings: readonly ImportWarning[];
  }): ImportReceipt {
    assertUniqueImportIds(input.document);
    const receipt = {
      booksCreated: 0,
      booksReused: 0,
      highlightsCreated: 0,
      annotationsUpdated: 0,
      notesCreated: 0,
      conflictsCreated: 0,
    };
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const sourceId = this.#sourceId(input.provider, input.source, now);
      const localBooks = new Map<string, BookId>();
      const selections = new Map((input.bookSelections ?? []).map((selection) => [selection.providerRecordId, selection.bookId]));
      if (selections.size !== (input.bookSelections?.length ?? 0) || [...selections.keys()].some((id) => !input.document.books.some((book) => book.providerRecordId === id))) throw new Error("Import book selection is invalid.");
      const recoveredBooks = new Set<BookId>();
      const library = input.document.library;
      // Works, quotes and reflections this import added, for organisation that follows them.
      const addedRecords = new Set<string>();
      const adoptedHighlights = new Set<string>();
      const adoptedNotes = new Set<string>();
      const incomingPassages = new Map<string, number>();
      for (const annotation of input.document.annotations) {
        const key = fingerprint([annotation.bookProviderRecordId, annotation.text, annotation.createdAt]);
        incomingPassages.set(key, (incomingPassages.get(key) ?? 0) + 1);
      }

      for (const incoming of input.document.books) {
        const linked = this.#database
          .prepare("SELECT book_id FROM source_books WHERE source_id = ? AND provider_record_id = ?")
          .get(sourceId, incoming.providerRecordId) as { book_id: string } | undefined;
        let bookId: BookId;
        const existing = library ? existingLibraryWork(this.#database, incoming.providerRecordId) : undefined;
        if (linked) {
          bookId = linked.book_id as BookId;
          receipt.booksReused += 1;
          // The book keeps the reader's metadata; only the remembered source
          // values advance, so a later field reset offers the newest ones.
          this.#statement(
            `UPDATE source_books SET source_fingerprint = ?, canonical_json = ?, last_seen_at = ?
             WHERE source_id = ? AND provider_record_id = ?`,
          ).run(fingerprint(incoming), JSON.stringify(incoming), now, sourceId, incoming.providerRecordId);
        } else {
          const selected = selections.get(incoming.providerRecordId);
          if (selected) {
            if (!isUuid(selected) || !this.#statement("SELECT id FROM books WHERE id=? AND medium=? AND deleted_at IS NULL").get(selected, importedMedium(incoming))) throw new Error("The reviewed book is no longer available.");
            bookId = selected;
            recoveredBooks.add(bookId);
            receipt.booksReused += 1;
          } else if (existing?.deleted && selected === undefined) {
            // Deleted here after it was exported: it stays deleted, with its writing.
            continue;
          } else if (existing && selected === undefined) {
            bookId = existing.id;
            receipt.booksReused += 1;
          } else {
            bookId = importedRecordId(this.#database, "books", library ? incoming.providerRecordId : undefined) as BookId;
            insertImportedWork(this.#database, incoming, bookId, now, Boolean(library));
            addedRecords.add(incoming.providerRecordId);
            receipt.booksCreated += 1;
          }
          this.#statement(
            `INSERT INTO source_books
              (source_id, provider_record_id, book_id, source_fingerprint, canonical_json, last_seen_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          ).run(
            sourceId,
            incoming.providerRecordId,
            bookId,
            fingerprint(incoming),
            JSON.stringify(incoming),
            now,
          );
        }
        localBooks.set(incoming.providerRecordId, bookId);
      }

      for (const incoming of input.document.annotations) {
        const bookId = localBooks.get(incoming.bookProviderRecordId);
        if (!bookId && library) continue;
        if (!bookId) throw new Error("Import annotation refers to an unavailable book");
        if (library) {
          // A Leaflogue export names each record by id: one already here is kept as it is.
          const added = importLibraryRecord(this.#database, incoming, bookId, now);
          if (added) addedRecords.add(incoming.providerRecordId);
          if (added === "highlight") receipt.highlightsCreated += 1;
          if (added === "note") receipt.notesCreated += 1;
          continue;
        }
        const incomingFingerprint = fingerprint(incoming);
        const linked = this.#statement(
          `SELECT source_fingerprint, canonical_json, highlight_id, note_id, attached_note_id, detached
           FROM source_annotations WHERE source_id = ? AND provider_record_id = ?`,
        ).get(sourceId, incoming.providerRecordId) as SourceAnnotationLink | undefined;

        if (linked) {
          if (linked.source_fingerprint === incomingFingerprint) continue;
          if (this.#linkedAnnotationDeleted(linked)) {
            // The reader deleted this record; a changed source must neither
            // restore it nor raise a conflict about something no longer kept.
            this.#statement(
              "UPDATE source_annotations SET last_seen_at = ? WHERE source_id = ? AND provider_record_id = ?",
            ).run(now, sourceId, incoming.providerRecordId);
            continue;
          }
          if (linked.detached === 1) {
            if (this.#recordImportConflict(sourceId, incoming.providerRecordId, bookId, linked, incoming, incomingFingerprint, now)) {
              receipt.conflictsCreated += 1;
            }
            continue;
          }
          if (incoming.text && linked.highlight_id) {
            const update = this.#statement(
              `UPDATE highlights SET text = ?, source_location = ?, source_created_at = ?,
                 updated_at = ?, revision = revision + 1 WHERE id = ? AND book_id = ?`,
            ).run(
              incoming.text,
              incoming.location ?? null,
              incoming.createdAt ?? null,
              now,
              linked.highlight_id,
              bookId,
            );
            if (Number(update.changes) !== 1) throw new Error("Imported highlight moved or no longer exists");
            const attachedNoteId = this.#reconcileImportedNote(bookId, linked.highlight_id, linked.attached_note_id, incoming.note, now, receipt);
            this.#statement(
              "UPDATE source_annotations SET attached_note_id = ? WHERE source_id = ? AND provider_record_id = ?",
            ).run(attachedNoteId, sourceId, incoming.providerRecordId);
          } else if (!incoming.text && importedNoteBody(incoming.note) && linked.note_id) {
            const update = this.#statement(
              `UPDATE notes SET markdown = ?, updated_at = ?, revision = revision + 1
               WHERE id = ? AND book_id = ? AND highlight_id IS NULL AND origin = 'import'
                 AND deleted = 0 AND markdown != ?`,
            ).run(requiredNote(importedNoteBody(incoming.note)!), now, linked.note_id, bookId, requiredNote(importedNoteBody(incoming.note)!));
            if (Number(update.changes) !== 1 && !this.#importedNoteMatches(linked.note_id, bookId, requiredNote(importedNoteBody(incoming.note)!))) {
              throw new Error("Imported note moved, changed, or no longer exists");
            }
          } else if (!incoming.text && !importedNoteBody(incoming.note) && linked.note_id) {
            // A blank source value means "no incoming note", not permission to
            // destroy the last imported body. Retain it until a non-blank
            // source revision replaces it or the reader explicitly deletes it.
          } else {
            throw new Error("An imported annotation changed between note and highlight form");
          }
          this.#updateSourceAnnotation(sourceId, incoming.providerRecordId, incomingFingerprint, incoming, now);
          receipt.annotationsUpdated += 1;
          continue;
        }

        // A synced book has no local import provenance on a new installation.
        // Adopt a unique quotation/source-date match; keep any local location edit.
        // Repeated passages need a unique exact location as well.
        if (recoveredBooks.has(bookId) && incoming.text && incoming.createdAt !== undefined) {
          type ExistingPassage = { id: string; deleted: number; source_location: string | null };
          const exact = this.#statement(
            "SELECT id, deleted, source_location FROM highlights WHERE book_id=? AND text=? AND source_created_at=? AND source_location IS ? LIMIT 2",
          ).all(bookId, incoming.text, incoming.createdAt, incoming.location ?? null) as ExistingPassage[];
          const fallback = exact.length === 0 && incomingPassages.get(fingerprint([incoming.bookProviderRecordId, incoming.text, incoming.createdAt])) === 1
            ? this.#statement("SELECT id, deleted, source_location FROM highlights WHERE book_id=? AND text=? AND source_created_at=? LIMIT 2").all(bookId, incoming.text, incoming.createdAt) as ExistingPassage[] : [];
          const match = exact.length === 1 ? exact[0] : fallback.length === 1 ? fallback[0] : undefined;
          if (match && !adoptedHighlights.has(match.id)) {
            adoptedHighlights.add(match.id);
            const notes = importedNoteBody(incoming.note) ? this.#statement(
              "SELECT id FROM notes WHERE book_id=? AND highlight_id=? AND markdown=? AND origin='import' AND deleted=0 LIMIT 2",
            ).all(bookId, match.id, importedNoteBody(incoming.note)!) as { id: string }[] : [];
            // A highlight that has ever had a reflection here (kept, rewritten, which
            // makes it the reader's own, or deleted) has the reader's answer already:
            // the import must not bring the source's text back as a new one.
            const handled = this.#statement("SELECT 1 FROM notes WHERE book_id=? AND highlight_id=? LIMIT 1").get(bookId, match.id) !== undefined;
            const attachedNoteId = notes.length === 1 && !adoptedNotes.has(notes[0]!.id) ? notes[0]!.id
              : match.deleted || handled ? null : this.#reconcileImportedNote(bookId, match.id, null, incoming.note, now, receipt);
            if (attachedNoteId) adoptedNotes.add(attachedNoteId);
            this.#insertSourceAnnotation(sourceId, incoming.providerRecordId, match.id, null, attachedNoteId, incomingFingerprint, incoming, now);
            if (match.source_location !== (incoming.location ?? null)) this.#statement("UPDATE source_annotations SET detached=1 WHERE source_id=? AND provider_record_id=?").run(sourceId, incoming.providerRecordId);
            continue;
          }
        }

        if (recoveredBooks.has(bookId) && !incoming.text && importedNoteBody(incoming.note)) {
          const notes = this.#statement(
            "SELECT id FROM notes WHERE book_id=? AND highlight_id IS NULL AND markdown=? AND origin='import' LIMIT 2",
          ).all(bookId, importedNoteBody(incoming.note)!) as { id: string }[];
          if (notes.length === 1 && !adoptedNotes.has(notes[0]!.id)) {
            adoptedNotes.add(notes[0]!.id);
            this.#insertSourceAnnotation(sourceId, incoming.providerRecordId, null, notes[0]!.id, null, incomingFingerprint, incoming, now);
            continue;
          }
        }

        if (incoming.text) {
          const highlightId = randomUUID();
          this.#statement(
            `INSERT INTO highlights
              (id, book_id, text, source_location, source_created_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            highlightId,
            bookId,
            incoming.text,
            incoming.location ?? null,
            incoming.createdAt ?? null,
            now,
            now,
          );
          const attachedNoteId = this.#reconcileImportedNote(bookId, highlightId, null, incoming.note, now, receipt);
          this.#insertSourceAnnotation(sourceId, incoming.providerRecordId, highlightId, null, attachedNoteId, incomingFingerprint, incoming, now);
          receipt.highlightsCreated += 1;
        } else if (importedNoteBody(incoming.note)) {
          const noteId = randomUUID();
          this.#statement(
            `INSERT INTO notes (id, book_id, highlight_id, markdown, origin, created_at, updated_at)
             VALUES (?, ?, NULL, ?, 'import', ?, ?)`,
          ).run(noteId, bookId, requiredNote(importedNoteBody(incoming.note)!), now, now);
          this.#insertSourceAnnotation(sourceId, incoming.providerRecordId, null, noteId, null, incomingFingerprint, incoming, now);
          receipt.notesCreated += 1;
        }
      }

      if (library) restoreLibraryOrganisation(this.#database, library, localBooks, addedRecords, now);
      this.#statement(
        `INSERT INTO import_runs
          (id, source_id, file_name, provider, format_version, status, books_created,
           books_reused, highlights_created, annotations_updated, notes_created,
           warnings_json, created_at, conflicts_created)
         VALUES (?, ?, ?, ?, ?, 'committed', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(), sourceId, input.fileName, input.provider, input.document.formatVersion,
        receipt.booksCreated, receipt.booksReused, receipt.highlightsCreated,
        receipt.annotationsUpdated, receipt.notesCreated, JSON.stringify(input.warnings), now,
        receipt.conflictsCreated,
      );
      this.#database.exec("COMMIT");
      return receipt;
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  async backupTo(path: string): Promise<void> {
    await backup(this.#database, path);
  }

  #dailyCandidateRows(): DailyCandidateRow[] {
    const { media } = this.getDailyMedia();
    if (media.length === 0) return [];
    const rows = this.#statement(
      `SELECT highlights.id, highlights.book_id AS bookId
       FROM highlights
       JOIN books ON books.id = highlights.book_id
       WHERE highlights.archived = 0 AND highlights.deleted = 0
         AND length(trim(highlights.text)) > 0
         AND books.archived = 0 AND books.deleted_at IS NULL
         AND books.medium IN (${media.map(() => "?").join(",")})
       ORDER BY highlights.book_id, highlights.id
       LIMIT 10001`,
    ).all(...media) as unknown as Array<{ id: string; bookId: string }>;
    if (rows.length > 10_000 || new Set(rows.map((row) => row.bookId)).size > 500) {
      throw new Error("Library is too large for daily selection");
    }
    return rows.map((row) => ({ id: row.id as HighlightId, bookId: row.bookId as BookId }));
  }

  #dailyHighlightFor(localDay: string, timezone: string): DailyHighlight | undefined {
    const row = this.#statement(
      `SELECT id, local_day, timezone, highlight_id, candidate_digest,
              recent_highlight_ids_json, selected_at, updated_at, revision
       FROM daily_selections WHERE local_day = ? AND timezone = ?`,
    ).get(localDay, timezone) as DailySelectionRow | undefined;
    if (!row?.highlight_id) return undefined;
    const candidates = this.#dailyCandidateRows();
    if (!candidates.some(({ id }) => id === row.highlight_id)) return undefined;
    const passage = this.#dailyPassage(row.highlight_id as HighlightId);
    if (!passage) return undefined;
    return {
      selection: mapDailySelection(row),
      passage,
      hasAlternatives: candidates.some((candidate) => candidate.id !== row.highlight_id),
    };
  }

  #latestDailySelection(timezone: string): DailySelection | undefined {
    const row = this.#statement(
      `SELECT id, local_day, timezone, highlight_id, candidate_digest,
              recent_highlight_ids_json, selected_at, updated_at, revision
       FROM daily_selections WHERE timezone = ?
       ORDER BY local_day DESC LIMIT 1`,
    ).get(timezone) as DailySelectionRow | undefined;
    return row ? mapDailySelection(row) : undefined;
  }

  #dailyPassage(highlightId: HighlightId): DailyPassage | undefined {
    const row = this.#statement(
      `SELECT highlights.book_id, highlights.text, highlights.colour, highlights.source_location, highlights.location_json,
              books.title AS book_title, books.authors_json, books.medium
       FROM highlights
       JOIN books ON books.id = highlights.book_id
       WHERE highlights.id = ? AND highlights.archived = 0 AND highlights.deleted = 0
         AND books.archived = 0 AND books.deleted_at IS NULL`,
    ).get(highlightId) as {
      book_id: string;
      text: string;
      colour: import("@leaflogue/contracts").HighlightColour | null;
      source_location: string | null;
      location_json: string | null;
      book_title: string;
      authors_json: string;
      medium: WorkMedium;
    } | undefined;
    if (!row) return undefined;
    let payloadBytes = utf8Bytes(row.text, row.book_title, row.authors_json, row.source_location ?? "", row.location_json ?? "");
    if (payloadBytes > MAX_DAILY_PASSAGE_BYTES) throw new Error("Daily passage is too large");
    const noteRows = this.#database.prepare(
      `SELECT id, book_id, highlight_id, markdown, origin, created_at, updated_at, revision
       FROM notes WHERE highlight_id = ? AND deleted = 0
       ORDER BY created_at, id LIMIT 101`,
    ).iterate(highlightId) as Iterable<NoteRow>;
    const notes: Note[] = [];
    for (const noteRow of noteRows) {
      if (notes.length >= 100) throw new Error("Daily passage contains too many notes");
      payloadBytes += utf8Bytes(noteRow.markdown);
      if (payloadBytes > MAX_DAILY_PASSAGE_BYTES) throw new Error("Daily passage is too large");
      notes.push(mapNote(noteRow));
    }
    return {
      highlightId,
      bookId: row.book_id as BookId,
      bookTitle: row.book_title,
      authors: parseAuthors(row.authors_json, row.book_id),
      text: row.text,
      ...(row.source_location ? { sourceLocation: row.source_location } : {}),
      ...(row.medium !== "book" ? { medium: row.medium } : {}),
      ...(row.location_json ? { location: normalizeQuoteLocation(row.medium, JSON.parse(row.location_json)) } : {}),
      ...(row.colour ? { colour: row.colour } : {}),
      notes,
    };
  }

  #requireActiveBook(id: BookId): void {
    const row = this.#statement("SELECT id FROM books WHERE id = ? AND archived = 0 AND deleted_at IS NULL").get(id);
    if (!row) throw new Error("Book no longer exists");
  }

  /** True when a live imported note already holds exactly this body. */
  #importedNoteMatches(noteId: string, bookId: BookId, markdown: string): boolean {
    const row = this.#statement(
      `SELECT 1 AS present FROM notes
       WHERE id = ? AND book_id = ? AND highlight_id IS NULL AND origin = 'import'
         AND deleted = 0 AND markdown = ?`,
    ).get(noteId, bookId, markdown);
    return row !== undefined;
  }

  #linkedAnnotationDeleted(linked: SourceAnnotationLink): boolean {
    const row = linked.highlight_id
      ? this.#statement("SELECT deleted FROM highlights WHERE id = ?").get(linked.highlight_id)
      : linked.note_id
        ? this.#statement("SELECT deleted FROM notes WHERE id = ?").get(linked.note_id)
        : undefined;
    return (row as { deleted: number } | undefined)?.deleted === 1;
  }

  #touchBook(id: BookId, now: number): void {
    const result = this.#statement(
      "UPDATE books SET updated_at = ?, revision = revision + 1 WHERE id = ? AND archived = 0 AND deleted_at IS NULL",
    ).run(now, id);
    if (Number(result.changes) !== 1) throw new Error("Book no longer exists");
  }

  #touchOrganizationBook(id: BookId, now: number): void {
    const result = this.#statement(
      "UPDATE books SET updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL",
    ).run(now, id);
    if (Number(result.changes) !== 1) throw new Error("Book no longer exists");
  }

  #requireCollection(id: CollectionId): Collection {
    const row = this.#statement(
      `SELECT collections.id, collections.name, collections.description,
              collections.created_at, collections.updated_at, collections.revision,
              count(collection_books.book_id) AS book_count
       FROM collections
       LEFT JOIN collection_books ON collection_books.collection_id = collections.id
       WHERE collections.id = ? AND collections.deleted_at IS NULL
       GROUP BY collections.id`,
    ).get(id) as CollectionRow | undefined;
    if (!row) throw new Error("Collection no longer exists");
    return mapCollection(row);
  }

  #requireTag(id: TagId): Tag {
    const row = this.#statement(
      `SELECT tags.id, tags.name, tags.color, tags.created_at, tags.updated_at, tags.revision,
              (SELECT count(*) FROM book_tags WHERE book_tags.tag_id = tags.id) AS book_count,
              (SELECT count(*) FROM highlight_tags WHERE highlight_tags.tag_id = tags.id) AS highlight_count
       FROM tags
       WHERE tags.id = ? AND tags.deleted_at IS NULL`,
    ).get(id) as TagRow | undefined;
    if (!row) throw new Error("Tag no longer exists");
    return mapTag(row);
  }

  #findThread(id: ThreadId): Thread | undefined {
    const row = this.#statement(
      `SELECT threads.id, threads.name, threads.description,
              threads.created_at, threads.updated_at, threads.revision,
              count(books.id) AS passage_count
       FROM threads
       LEFT JOIN thread_highlights ON thread_highlights.thread_id = threads.id
       LEFT JOIN highlights ON highlights.id = thread_highlights.highlight_id
         AND highlights.archived = 0 AND highlights.deleted = 0
       LEFT JOIN books ON books.id = highlights.book_id
         AND books.archived = 0 AND books.deleted_at IS NULL
       WHERE threads.id = ? AND threads.deleted_at IS NULL
       GROUP BY threads.id`,
    ).get(id) as ThreadRow | undefined;
    return row ? mapThread(row) : undefined;
  }

  #requireThread(id: ThreadId): Thread {
    const thread = this.#findThread(id);
    if (!thread) throw new Error("Thread no longer exists");
    return thread;
  }

  #annotationsForWork(bookId: BookId): Omit<BookContents, "book"> | undefined {
    const root = this.#statement("SELECT medium FROM books WHERE id = ? AND deleted_at IS NULL").get(bookId) as { medium: string } | undefined;
    return root ? readAnnotations(this.#prepare, bookId, root.medium) : undefined;
  }

  #requireHighlight(bookId: BookId, highlightId: HighlightId): BookContents["highlights"][number] {
    const highlight = this.#annotationsForWork(bookId)?.highlights.find((candidate) => candidate.id === highlightId);
    if (!highlight) throw new Error("Highlight no longer exists");
    return highlight;
  }

  #requireNote(bookId: BookId, noteId: NoteId): Note {
    const contents = this.#annotationsForWork(bookId);
    const note = contents && [
      ...contents.standaloneNotes,
      ...contents.highlights.flatMap((highlight) => highlight.notes),
    ].find((candidate) => candidate.id === noteId);
    if (!note) throw new Error("Note no longer exists");
    return note;
  }

  #sourceId(
    provider: ImportProvider,
    source: { readonly id: string; readonly name?: string; readonly pathHintHash?: string },
    now: number,
  ): string {
    if (!isUuid(source.id)) throw new Error("Import source identifier is invalid");
    if (source.pathHintHash !== undefined && !/^[0-9a-f]{64}$/.test(source.pathHintHash)) {
      throw new Error("Import source path hint is invalid");
    }
    const existing = this.#statement(
      "SELECT id, provider, retired FROM import_sources WHERE id = ?",
    ).get(source.id) as { id: string; provider: string; retired: number } | undefined;
    if (existing) {
      if (existing.retired) throw new Error("This import source is retained history; choose an active source");
      if (existing.provider !== provider) throw new Error("Import source belongs to another provider");
      this.#statement(
        "UPDATE import_sources SET path_hint_hash = COALESCE(?, path_hint_hash), updated_at = ? WHERE id = ?",
      ).run(source.pathHintHash ?? null, now, existing.id);
      return existing.id;
    }
    const name = requiredText(source.name ?? "", "Import source name", 200);
    this.#statement(
      `INSERT INTO import_sources
        (id, provider, external_identity, display_name, path_hint_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(source.id, provider, `profile:${source.id}`, name, source.pathHintHash ?? null, now, now);
    return source.id;
  }

  #reconcileImportedNote(
    bookId: BookId,
    highlightId: string,
    attachedNoteId: string | null,
    markdown: string | undefined,
    now: number,
    receipt: { notesCreated: number },
  ): string | null {
    const body = importedNoteBody(markdown);
    const normalizedMarkdown = body === undefined ? undefined : requiredNote(body);
    const existing = attachedNoteId ? this.#statement(
      "SELECT id, markdown, deleted FROM notes WHERE id = ? AND highlight_id = ?",
    ).get(attachedNoteId, highlightId) as { id: string; markdown: string; deleted: number } | undefined : undefined;
    if (!normalizedMarkdown) {
      if (existing) {
        this.#statement(
          "UPDATE notes SET deleted = 1, updated_at = ?, revision = revision + 1 WHERE id = ?",
        ).run(now, existing.id);
      }
      return existing?.id ?? null;
    }
    if (existing) {
      // Re-padding a source note is not a change to the note the reader keeps,
      // so nothing is rewritten and no revision or sync entry is spent on it.
      if (existing.deleted === 0 && existing.markdown === normalizedMarkdown) return existing.id;
      if (existing.deleted === 1) this.#requireImportedNoteCapacity(highlightId);
      this.#statement(
        `UPDATE notes SET markdown = ?, origin = 'import', deleted = 0,
           updated_at = ?, revision = revision + 1 WHERE id = ?`,
      ).run(normalizedMarkdown, now, existing.id);
      return existing.id;
    } else {
      this.#requireImportedNoteCapacity(highlightId);
      const id = randomUUID();
      this.#statement(
        `INSERT INTO notes (id, book_id, highlight_id, markdown, origin, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'import', ?, ?)`,
      ).run(id, bookId, highlightId, normalizedMarkdown, now, now);
      receipt.notesCreated += 1;
      return id;
    }
  }

  #requireImportedNoteCapacity(highlightId: string): void {
    requireNoteCapacity(this.#database, highlightId,
      `A passage can have at most ${MAX_NOTES_PER_HIGHLIGHT} active notes; delete one before importing its source note`);
  }

  #recordImportConflict(
    sourceId: string,
    providerRecordId: string,
    bookId: BookId,
    linked: SourceAnnotationLink,
    incoming: ImportAnnotation,
    incomingFingerprint: string,
    now: number,
  ): boolean {
    const repeated = this.#statement(
      `SELECT id FROM import_conflicts
       WHERE source_id = ? AND provider_record_id = ?
         AND incoming_fingerprint = ? AND status = 'pending'`,
    ).get(sourceId, providerRecordId, incomingFingerprint);
    this.#statement(
      "UPDATE source_annotations SET last_seen_at = ? WHERE source_id = ? AND provider_record_id = ?",
    ).run(now, sourceId, providerRecordId);
    if (repeated) return false;

    const base = parseStoredAnnotation(linked.canonical_json);
    const local = this.#localAnnotationSnapshot(bookId, linked, base);
    this.#statement(
      `UPDATE import_conflicts SET status = 'superseded'
       WHERE source_id = ? AND provider_record_id = ? AND status = 'pending'`,
    ).run(sourceId, providerRecordId);
    this.#statement(
      `INSERT INTO import_conflicts
        (id, source_id, provider_record_id, book_id, highlight_id, note_id,
         base_json, local_json, incoming_json, incoming_fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(), sourceId, providerRecordId, bookId, linked.highlight_id, linked.note_id,
      linked.canonical_json, JSON.stringify(local), JSON.stringify(incoming), incomingFingerprint, now,
    );
    return true;
  }

  #localAnnotationSnapshot(
    bookId: BookId,
    linked: SourceAnnotationLink,
    base: ImportAnnotation,
  ): ImportAnnotation {
    if (linked.highlight_id) {
      const highlight = this.#statement(
        `SELECT text, source_location, source_created_at FROM highlights
         WHERE id = ? AND book_id = ? AND deleted = 0`,
      ).get(linked.highlight_id, bookId) as {
        text: string;
        source_location: string | null;
        source_created_at: number | null;
      } | undefined;
      if (!highlight) throw new Error("Imported highlight moved or no longer exists");
      const attached = linked.attached_note_id ? this.#statement(
        "SELECT markdown FROM notes WHERE id = ? AND book_id = ? AND deleted = 0",
      ).get(linked.attached_note_id, bookId) as { markdown: string } | undefined : undefined;
      return {
        providerRecordId: base.providerRecordId,
        bookProviderRecordId: base.bookProviderRecordId,
        text: highlight.text,
        ...(attached ? { note: attached.markdown } : {}),
        ...(highlight.source_location ? { location: highlight.source_location } : {}),
        ...(highlight.source_created_at !== null ? { createdAt: highlight.source_created_at } : {}),
      };
    }
    if (linked.note_id) {
      const note = this.#statement(
        "SELECT markdown FROM notes WHERE id = ? AND book_id = ? AND highlight_id IS NULL AND deleted = 0",
      ).get(linked.note_id, bookId) as { markdown: string } | undefined;
      if (!note) throw new Error("Imported note moved or no longer exists");
      return {
        providerRecordId: base.providerRecordId,
        bookProviderRecordId: base.bookProviderRecordId,
        note: note.markdown,
      };
    }
    throw new Error("Import provenance is invalid");
  }

  #applyIncomingConflict(
    conflict: {
      readonly book_id: string;
      readonly highlight_id: string | null;
      readonly note_id: string | null;
      readonly attached_note_id: string | null;
    },
    incoming: ImportAnnotation,
    now: number,
  ): string | null {
    if (conflict.highlight_id && incoming.text) {
      const updated = this.#statement(
        `UPDATE highlights SET text = ?, source_location = ?, source_created_at = ?,
           updated_at = ?, revision = revision + 1
         WHERE id = ? AND book_id = ? AND deleted = 0`,
      ).run(
        incoming.text,
        incoming.location ?? null,
        incoming.createdAt ?? null,
        now,
        conflict.highlight_id,
        conflict.book_id,
      );
      if (Number(updated.changes) !== 1) throw new Error("Imported highlight moved or no longer exists");
      return this.#reconcileImportedNote(
        conflict.book_id as BookId,
        conflict.highlight_id,
        conflict.attached_note_id,
        incoming.note,
        now,
        { notesCreated: 0 },
      );
    }
    if (conflict.note_id && !incoming.text && importedNoteBody(incoming.note)) {
      const updated = this.#statement(
        `UPDATE notes SET markdown = ?, origin = 'import', updated_at = ?, revision = revision + 1
         WHERE id = ? AND book_id = ? AND highlight_id IS NULL AND deleted = 0`,
      ).run(requiredNote(importedNoteBody(incoming.note)!), now, conflict.note_id, conflict.book_id);
      if (Number(updated.changes) !== 1) throw new Error("Imported note moved or no longer exists");
      return null;
    }
    throw new Error("Imported annotation changed between note and highlight form");
  }

  #updateSourceAnnotation(
    sourceId: string,
    providerRecordId: string,
    sourceFingerprint: string,
    canonical: unknown,
    now: number,
  ): void {
    this.#statement(
      `UPDATE source_annotations SET source_fingerprint = ?, canonical_json = ?, last_seen_at = ?
       WHERE source_id = ? AND provider_record_id = ?`,
    ).run(sourceFingerprint, JSON.stringify(canonical), now, sourceId, providerRecordId);
  }

  #insertSourceAnnotation(
    sourceId: string,
    providerRecordId: string,
    highlightId: string | null,
    noteId: string | null,
    attachedNoteId: string | null,
    sourceFingerprint: string,
    canonical: unknown,
    now: number,
  ): void {
    this.#statement(
      `INSERT INTO source_annotations
        (source_id, provider_record_id, highlight_id, note_id, attached_note_id,
         source_fingerprint, canonical_json, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(sourceId, providerRecordId, highlightId, noteId, attachedNoteId, sourceFingerprint, JSON.stringify(canonical), now);
  }

  close(): void {
    this.#database.close();
  }

  /**
   * Closes the library with every change in the file itself, so its log can be
   * discarded. A plain close leaves changes in the log while another process,
   * such as an agent's MCP server, is reading. If one still is after five
   * seconds, this throws and the library stays open.
   */
  closeForReplacement(): void {
    this.#database.exec("PRAGMA busy_timeout = 5000");
    const checkpoint = this.#database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number } | undefined;
    if (checkpoint?.busy) {
      this.#database.exec(`PRAGMA busy_timeout = ${WRITE_WAIT_MS}`);
      throw new Error(LIBRARY_BEING_READ);
    }
    this.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

function utf8Bytes(...values: readonly string[]): number {
  return values.reduce((total, value) => total + Buffer.byteLength(value, "utf8"), 0);
}

function parseStoredAnnotation(json: string): ImportAnnotation {
  const value = JSON.parse(json) as unknown;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Stored import annotation is invalid");
  }
  const input = value as Record<string, unknown>;
  if (typeof input.providerRecordId !== "string" || !input.providerRecordId ||
      typeof input.bookProviderRecordId !== "string" || !input.bookProviderRecordId) {
    throw new Error("Stored import annotation is invalid");
  }
  for (const field of ["text", "note", "location"] as const) {
    if (input[field] !== undefined && typeof input[field] !== "string") {
      throw new Error("Stored import annotation is invalid");
    }
  }
  if (input.createdAt !== undefined &&
      (typeof input.createdAt !== "number" || !Number.isSafeInteger(input.createdAt))) {
    throw new Error("Stored import annotation is invalid");
  }
  if (!input.text && !input.note) throw new Error("Stored import annotation is invalid");
  return {
    providerRecordId: input.providerRecordId,
    bookProviderRecordId: input.bookProviderRecordId,
    ...(typeof input.text === "string" ? { text: input.text } : {}),
    ...(typeof input.note === "string" ? { note: input.note } : {}),
    ...(typeof input.location === "string" ? { location: input.location } : {}),
    ...(typeof input.createdAt === "number" ? { createdAt: input.createdAt } : {}),
  };
}

/**
 * What an import stores for a source note. Whitespace-only notes carry nothing,
 * so they read as absent rather than failing the whole import, and comparing a
 * stored note against this — never against the raw source — keeps padding from
 * being reported as a reader's edit.
 */
function importedNoteBody(value: string | undefined): string | undefined {
  const body = value?.trim();
  return body ? body : undefined;
}

export { applyMigrations, latestSchemaVersion, migrations } from "./migrations";

export { compressUpgradeCopies, MAX_BACKUP_BYTES, recoverLibraryAfterRollback, stageLibraryBackup, validateLibraryBackup, type LibraryRollbackRecovery } from "./recovery";
export type { ApplyIncomingSyncChange, LocalSyncState, SyncCapabilities } from "./sync-state";
