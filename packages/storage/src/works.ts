import type { ContainedStatusChange, NewWork, PinQuote, SetContainedStatus, Work, WorkId, WorkPage, WorkQuery } from "@leaflogue/contracts";
import { requireRevision, type ReadingStatus, type ReadingStatusEvent, type ReadingStatusEventId, type SetBookReadingStatus, type UpdateBookMetadata, type UpdateWorkMetadata, type WorkMetadata, type WorkReadingStatusChange } from "@leaflogue/contracts";
import { bookAsWork, getWorkAdapter, showStatusAfterEpisode, normalizeBookMetadata, normalizeWorkDetails, normalizeWorkMetadata, type NormalizedBookMetadata } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { bookSelect, mapBook, type BookRow } from "./rows";
import { writeTransaction } from "./sqlite-utils";
import { requireStatusHistoryCapacity } from "./status-history";

/** The most works one listing returns; far beyond any personal library. */
const MAX_LISTED_WORKS = 100_000;

interface WorkRow extends BookRow {
  medium: string;
  release_year: number | null;
  details_json: string;
  /** The pin, kept only when it still names a live quote of this work. */
  live_pin: string | null;
}

/** Works read with their pin resolved: a pin whose quote was deleted or moved simply is not shown. */
const workSelect = bookSelect.replace(" FROM books", `,
  (SELECT highlights.id FROM highlights
   WHERE highlights.id = books.pinned_highlight_id AND highlights.book_id = books.id AND highlights.deleted = 0)
  AS live_pin
  FROM books`);

/** One live book per ISBN-13, whether it is being created or edited. Call inside the write transaction. */
export function requireUniqueIsbn(database: DatabaseSync, isbn13: string | undefined, excludingId = ""): void {
  if (isbn13 && database.prepare("SELECT id FROM books WHERE isbn13 = ? AND id != ? AND deleted_at IS NULL").get(isbn13, excludingId)) {
    throw new Error("Another book already has that ISBN-13");
  }
}

/** Work persistence on the owning library connection. No reader, provider or transport state. */
export class LocalWorks  {
  constructor(private readonly database: DatabaseSync) {}

  createWork(input: NewWork): Work {
    const metadata = normalizeWorkMetadata(input);
    const id = randomUUID() as WorkId;
    const now = Date.now();
    writeTransaction(this.database, () => {
      requireUniqueIsbn(this.database, metadata.isbn13);
      this.database.prepare(
        `INSERT INTO books (id, medium, title, authors_json, description, publisher, series, series_number,
           language, isbn13, cover_url, release_year, details_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, metadata.medium, metadata.title, JSON.stringify(metadata.authors), metadata.description ?? null,
        metadata.publisher ?? null, metadata.series ?? null, metadata.seriesNumber ?? null, metadata.language ?? null,
        metadata.isbn13 ?? null, metadata.coverUrl ?? null, metadata.releaseYear ?? null, JSON.stringify(metadata.details), now, now);
    });
    return this.getWork(id)!;
  }

  updateBookMetadata(input: UpdateBookMetadata): void {
    this.writeMetadata(input, normalizeBookMetadata(input));
  }

  updateWorkMetadata(input: UpdateWorkMetadata): Work {
    const { id, expectedRevision, ...fields } = input;
    const metadata = normalizeWorkMetadata(fields);
    this.writeMetadata({ id, expectedRevision }, metadata, metadata);
    return this.getWork(id)!;
  }

  private writeMetadata(input: { id: WorkId; expectedRevision: number }, metadata: NormalizedBookMetadata, workMetadata?: WorkMetadata): void {
    const label = workMetadata ? "Work" : "Book";
    requireRevision(input.expectedRevision, label);
    writeTransaction(this.database, () => {
      const current = this.database.prepare(
        "SELECT medium FROM books WHERE id = ? AND revision = ? AND archived = 0 AND deleted_at IS NULL",
      ).get(input.id, input.expectedRevision) as { medium: string } | undefined;
      if (!current || current.medium !== (workMetadata?.medium ?? "book")) throw new Error(`${label} changed elsewhere or no longer exists`);
      requireUniqueIsbn(this.database, metadata.isbn13, input.id);
      this.database.prepare(
        `UPDATE books SET title = ?, authors_json = ?, description = ?, publisher = ?, series = ?, series_number = ?,
          language = ?, isbn13 = ?, cover_url = ?, updated_at = ?, revision = revision + 1
          ${workMetadata ? ", release_year = ?, details_json = ?" : ""} WHERE id = ?`,
      ).run(metadata.title, JSON.stringify(metadata.authors), metadata.description ?? null, metadata.publisher ?? null,
        metadata.series ?? null, metadata.seriesNumber ?? null, metadata.language ?? null, metadata.isbn13 ?? null,
        metadata.coverUrl ?? null, Date.now(), ...(workMetadata ? [workMetadata.releaseYear ?? null, JSON.stringify(workMetadata.details)] : []), input.id);
    });
  }

  setWorkReadingStatus(input: SetBookReadingStatus, bookOnly = false): WorkReadingStatusChange {
    const label = bookOnly ? "Book" : "Work";
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
      throw new Error(`${label} revision is invalid`);
    }
    if (!["unread", "reading", "finished", "paused"].includes(input.status)) {
      throw new Error("Reading status is invalid");
    }
    const current = this.getWork(input.id);
    if (current && (bookOnly ? current.medium !== "book" : !getWorkAdapter(current.medium).statuses.some(({ value }) => value === input.status))) {
      throw new Error("Work status is unsupported for this medium");
    }
    if (!current || current.archived || current.revision !== input.expectedRevision) {
      throw new Error(`${label} changed elsewhere or no longer exists`);
    }
    if (current.status === input.status) return { changed: false, work: current };
    const now = Date.now();
    return writeTransaction(this.database, () => {
      const event = this.recordStatus(input.id, input.status, input.expectedRevision, now, label);
      const parent = current.medium === "episode" ? this.followShow(input.id, input.status, now) : undefined;
      // A show marked watched has had every episode watched; marking it anything else leaves them as they are.
      if (current.medium === "show" && input.status === "finished") this.markEpisodes(input.id, "finished", now);
      const work = this.getWork(input.id);
      if (!work) throw new Error(`${label} no longer exists`);
      return { changed: true, work, event, ...(parent ? { parent } : {}) };
    });
  }

  /**
   * Mark every live episode of a show watched or not watched in one write,
   * each with its own dated history entry as if clicked, then move the show
   * once, as the last of those clicks would have.
   */
  setContainedStatus(input: SetContainedStatus): ContainedStatusChange {
    if (input.status !== "finished" && input.status !== "unread") throw new Error("Episode status is invalid");
    return writeTransaction(this.database, () => {
      const show = this.getWork(input.parentId);
      if (!show || show.medium !== "show" || show.archived) throw new Error("Show changed elsewhere or no longer exists");
      const now = Date.now();
      const marked = this.markEpisodes(input.parentId, input.status, now);
      if (marked.length > 0) this.followShow(marked.at(-1)!, input.status, now);
      return { changed: marked.length, parent: this.getWork(input.parentId)! };
    });
  }

  /**
   * Give every live episode of a show `status`, each with its own dated
   * history entry, leaving those already there as they were. Returns the
   * episodes changed. Call inside a write.
   */
  private markEpisodes(showId: WorkId, status: ReadingStatus, now: number): WorkId[] {
    const episodes = this.database.prepare(
      `SELECT episode.id, episode.revision FROM work_links AS link
       JOIN books AS episode ON episode.id = link.to_work_id
       WHERE link.from_work_id = ? AND link.kind = 'contains' AND link.deleted_at IS NULL
         AND episode.medium = 'episode' AND episode.archived = 0 AND episode.deleted_at IS NULL AND episode.status <> ?`,
    ).all(showId, status) as unknown as { id: WorkId; revision: number }[];
    for (const episode of episodes) this.recordStatus(episode.id, status, episode.revision, now, "Episode");
    return episodes.map(({ id }) => id);
  }

  /**
   * Set one work's status at the revision the caller read and add the dated
   * history entry for it, as the reader's own change. Call inside a write.
   */
  private recordStatus(id: WorkId, status: ReadingStatus, expectedRevision: number, now: number, label: string): ReadingStatusEvent {
    const completedOn = status === "finished" ? new Date(now).toISOString().slice(0, 10) : undefined;
    const eventId = randomUUID() as ReadingStatusEventId;
    requireStatusHistoryCapacity(this.database, [id], 1);
    const updated = this.database.prepare(
      `UPDATE books
       SET status = ?, completed_on = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND archived = 0 AND deleted_at IS NULL
       RETURNING revision`,
    ).get(status, completedOn ?? null, now, id, expectedRevision) as { revision: number } | undefined;
    if (!updated) throw new Error(`${label} changed elsewhere or no longer exists`);
    this.database.prepare(
      `INSERT INTO reading_status_events
        (id, book_id, status, source, changed_at, completed_on, book_revision)
       VALUES (?, ?, ?, 'reader', ?, ?, ?)`,
    ).run(eventId, id, status, now, completedOn ?? null, updated.revision);
    return { id: eventId, bookId: id, status, source: "reader", changedAt: now, ...(completedOn ? { completedOn } : {}), bookRevision: updated.revision };
  }

  /**
   * Move an episode's show along with it, by `showStatusAfterEpisode`, in the
   * same write and at the same moment: the show's history then shows the
   * reader's own action. An archived show is kept as it was.
   */
  private followShow(episodeId: WorkId, status: ReadingStatus, now: number): WorkReadingStatusChange["parent"] {
    const show = this.database.prepare(
      `SELECT show.id, show.status, show.revision FROM work_links AS link
       JOIN books AS show ON show.id = link.from_work_id
       WHERE link.to_work_id = ? AND link.kind = 'contains' AND link.deleted_at IS NULL
         AND show.medium = 'show' AND show.archived = 0 AND show.deleted_at IS NULL
       LIMIT 1`,
    ).get(episodeId) as { id: WorkId; status: ReadingStatus; revision: number } | undefined;
    if (!show) return undefined;
    const episodes = (this.database.prepare(
      `SELECT episode.status FROM work_links AS link
       JOIN books AS episode ON episode.id = link.to_work_id
       WHERE link.from_work_id = ? AND link.kind = 'contains' AND link.deleted_at IS NULL
         AND episode.archived = 0 AND episode.deleted_at IS NULL`,
    ).all(show.id) as unknown as { status: ReadingStatus }[]).map((row) => row.status);
    const next = showStatusAfterEpisode(show.status, status, episodes);
    if (!next) return undefined;
    const event = this.recordStatus(show.id, next, show.revision, now, "Show");
    return { work: this.getWork(show.id)!, event };
  }

  pinQuote(input: PinQuote): Work {
    requireRevision(input.expectedRevision, "Work");
    writeTransaction(this.database, () => {
      if (input.highlightId !== null && !this.database.prepare(
        "SELECT 1 FROM highlights WHERE id = ? AND book_id = ? AND deleted = 0",
      ).get(input.highlightId, input.workId)) throw new Error("That quote is not in this work");
      const updated = this.database.prepare(
        `UPDATE books SET pinned_highlight_id = ?, updated_at = ?, revision = revision + 1
         WHERE id = ? AND revision = ? AND archived = 0 AND deleted_at IS NULL`,
      ).run(input.highlightId, Date.now(), input.workId, input.expectedRevision);
      if (updated.changes !== 1) throw new Error("Work changed elsewhere or no longer exists");
    });
    return this.getWork(input.workId)!;
  }

  getWork(id: WorkId): Work | undefined {
    const row = this.database.prepare(`${workSelect} WHERE books.id = ? AND books.deleted_at IS NULL`).get(id) as WorkRow | undefined;
    return row ? this.mapWork(row) : undefined;
  }

  /** Live works by id, read in a few queries rather than one per id; missing ids are left out. */
  getWorks(ids: readonly WorkId[]): Work[] {
    const works: Work[] = [];
    // SQLite caps bound parameters, so long lists are read in slices.
    for (let start = 0; start < ids.length; start += 500) {
      const slice = ids.slice(start, start + 500);
      const rows = this.database.prepare(`${workSelect} WHERE books.id IN (${slice.map(() => "?").join(", ")}) AND books.deleted_at IS NULL`)
        .all(...slice) as unknown as WorkRow[];
      works.push(...rows.map((row) => this.mapWork(row)));
    }
    return works;
  }

  listWorks(query: WorkQuery = {}): WorkPage {
    const limit = query.limit ?? 60;
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      throw new Error("Work page is invalid");
    }
    const medium = query.medium === undefined ? undefined : getWorkAdapter(query.medium).medium;
    const rows = this.database.prepare(
      `${workSelect} WHERE books.deleted_at IS NULL ${query.includeArchived ? "" : "AND books.archived = 0"}
       ${medium ? "AND books.medium = ?" : ""} ORDER BY books.updated_at DESC, books.id LIMIT ? OFFSET ?`,
    ).all(...(medium ? [medium] : []), limit + 1, offset) as unknown as WorkRow[];
    return { items: rows.slice(0, limit).map((row) => this.mapWork(row)), hasMore: rows.length > limit };
  }

  /**
   * Every live work at once, newest change first: one query in place of a
   * page-by-page walk, which scanned past every earlier page each time.
   */
  listAllWorks(query: Pick<WorkQuery, "medium" | "includeArchived"> = {}): Work[] {
    const medium = query.medium === undefined ? undefined : getWorkAdapter(query.medium).medium;
    const rows = this.database.prepare(
      `${workSelect} WHERE books.deleted_at IS NULL ${query.includeArchived ? "" : "AND books.archived = 0"}
       ${medium ? "AND books.medium = ?" : ""} ORDER BY books.updated_at DESC, books.id LIMIT ${MAX_LISTED_WORKS + 1}`,
    ).all(...(medium ? [medium] : [])) as unknown as WorkRow[];
    if (rows.length > MAX_LISTED_WORKS) throw new Error("This library is too large to list at once");
    return rows.map((row) => this.mapWork(row));
  }

  private mapWork(row: WorkRow): Work {
    const { medium } = getWorkAdapter(row.medium);
    return bookAsWork(mapBook(row), {
      medium,
      details: normalizeWorkDetails(medium, JSON.parse(row.details_json)),
      ...(row.release_year === null ? {} : { releaseYear: row.release_year }),
      ...(row.live_pin ? { pinnedHighlightId: row.live_pin } : {}),
    });
  }
}
