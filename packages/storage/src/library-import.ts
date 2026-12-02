import type { BookId, ImportAnnotation, ImportBook, ImportContainer, ImportLibrary, NewWorkLink, WorkMedium } from "@leaflogue/contracts";
import {
  MAX_NOTES_PER_HIGHLIGHT, MAX_SYNC_ORGANIZATION_MEMBERSHIPS, MAX_THREADS_PER_HIGHLIGHT,
  normalizeHighlightColour, normalizeOrganizationName, organizationName, organizationOptionalText, requiredNote, requiredText,
} from "@leaflogue/contracts";
import { getWorkAdapter, normalizeQuoteLocation, normalizeWorkLinkBetween, normalizeWorkMetadata, validateCompletionDate, workLinkSlotHolders } from "@leaflogue/domain";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { requireThreadEntryCapacity } from "./membership-capacity";
import { setDailyMedia, getDailyMedia } from "./daily-media";
import { requireStatusHistoryCapacity } from "./status-history";
import { liveLinksInto } from "./work-links";

/**
 * The parts of the shared import transaction that only multimedia works and
 * Leaflogue exports need. `LocalLibrary.importDocument` owns the transaction,
 * source provenance and receipts; these helpers only write rows inside it.
 */

type IdTable = "books" | "highlights" | "notes" | "collections" | "tags" | "threads" | "work_links" | "reading_status_events";
const TOMBSTONE_TYPE: Partial<Record<IdTable, string>> = {
  books: "book", highlights: "highlight", notes: "note", collections: "collection", tags: "tag", threads: "thread", work_links: "work-link",
};
const STATUS_SOURCES = new Set(["reader", "merge", "kindle", "kobo", "portable", "goodreads", "letterboxd"]);

/** Whether this library has ever held a record with this id, live, deleted, or only as a sync tombstone. */
export function idInUse(database: DatabaseSync, table: IdTable, id: string): boolean {
  if (database.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) return true;
  const type = TOMBSTONE_TYPE[table];
  return type !== undefined && database.prepare("SELECT 1 FROM sync_tombstones WHERE entity_type = ? AND entity_id = ?").get(type, id) !== undefined;
}

/**
 * The id for a record an import creates: its Leaflogue id when this library
 * has never used it, so a library restored from an export keeps its ids and a
 * second import finds everything by id.
 */
export function importedRecordId(database: DatabaseSync, table: IdTable, candidate: string | undefined): string {
  return candidate && !idInUse(database, table, candidate) ? candidate : randomUUID();
}

/** A live or deleted record with this id, so an import can keep a work, or keep a deleted one deleted. */
export function existingLibraryWork(database: DatabaseSync, id: string): { readonly id: BookId; readonly deleted: boolean } | undefined {
  const row = database.prepare("SELECT id, deleted_at FROM books WHERE id = ?").get(id) as { id: string; deleted_at: number | null } | undefined;
  if (row) return { id: row.id as BookId, deleted: row.deleted_at !== null };
  return idInUse(database, "books", id) ? { id: id as BookId, deleted: true } : undefined;
}

/** The medium an imported record names; a record without one is a book. */
export function importedMedium(incoming: Pick<ImportBook, "work">): WorkMedium {
  return incoming.work?.medium ?? "book";
}

/**
 * Insert one new work for an import. Device imports keep their original book
 * row exactly; films, shows, music, games and Leaflogue exports pass through
 * the same metadata rules as the work editor, so an import can never store a
 * work the editor would refuse.
 */
export function insertImportedWork(database: DatabaseSync, incoming: ImportBook, id: string, now: number, fromLibrary: boolean): void {
  const medium = importedMedium(incoming);
  const policy = getWorkAdapter(medium);
  const status = incoming.status && (policy.statuses.length ? policy.statuses.some(({ value }) => value === incoming.status) : incoming.status === "unread")
    ? incoming.status : "unread";
  const completedOn = status === "finished" ? validateCompletionDate(incoming.completedOn) ?? null : null;
  if (!fromLibrary && !incoming.work) {
    database.prepare(
      `INSERT INTO books (id, title, authors_json, description, publisher, series, series_number, language, isbn13, status, completed_on, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, incoming.title.trim() || "Untitled book", JSON.stringify(incoming.authors), incoming.description ?? null, incoming.publisher ?? null,
      incoming.series ?? null, incoming.seriesNumber ?? null, incoming.language ?? null, incoming.isbn13 ?? null, status, completedOn, now, now);
    return;
  }
  const book = medium === "book" ? Object.fromEntries((["publisher", "series", "seriesNumber", "isbn13"] as const)
    .filter((field) => incoming[field] !== undefined).map((field) => [field, incoming[field]])) : {};
  const metadata = normalizeWorkMetadata({
    medium, title: incoming.title, authors: incoming.authors, ...book,
    ...(incoming.description !== undefined ? { description: incoming.description } : {}),
    ...(incoming.language !== undefined ? { language: incoming.language } : {}),
    ...(incoming.coverUrl !== undefined ? { coverUrl: incoming.coverUrl } : {}),
    ...(incoming.work?.releaseYear !== undefined ? { releaseYear: incoming.work.releaseYear } : {}),
    ...(incoming.work?.details !== undefined ? { details: incoming.work.details } : {}),
  } as never) as ReturnType<typeof normalizeWorkMetadata> & { publisher?: string; series?: string; seriesNumber?: string; isbn13?: string };
  const addedAt = pastOrNow(incoming.addedAt, now);
  database.prepare(
    `INSERT INTO books (id, medium, title, authors_json, description, publisher, series, series_number, language, isbn13, cover_url,
       release_year, details_json, status, completed_on, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, metadata.medium, metadata.title, JSON.stringify(metadata.authors), metadata.description ?? null, metadata.publisher ?? null,
    metadata.series ?? null, metadata.seriesNumber ?? null, metadata.language ?? null, metadata.isbn13 ?? null, metadata.coverUrl ?? null,
    metadata.releaseYear ?? null, JSON.stringify(metadata.details), status, completedOn, incoming.archived ? 1 : 0, addedAt, now);
}

/** A passage keeps at most this many reflections; imports obey the same limit as the editor. */
export function requireNoteCapacity(database: DatabaseSync, highlightId: string, message: string): void {
  const count = database.prepare("SELECT COUNT(*) AS count FROM notes WHERE highlight_id = ? AND deleted = 0").get(highlightId) as { count: number };
  if (Number(count.count) >= MAX_NOTES_PER_HIGHLIGHT) throw new Error(message);
}

/**
 * One quote or reflection from a Leaflogue export, recognised by its id. A
 * record this library already has (or deleted) is left exactly as it is;
 * otherwise it is added with its id, position, colour, author and dates.
 * Returns whether it was added.
 */
export function importLibraryRecord(database: DatabaseSync, incoming: ImportAnnotation, bookId: BookId, now: number): "highlight" | "note" | undefined {
  if (incoming.text !== undefined) {
    if (idInUse(database, "highlights", incoming.providerRecordId)) return undefined;
    const { medium } = database.prepare("SELECT medium FROM books WHERE id = ?").get(bookId) as { medium: WorkMedium };
    const location = incoming.quoteLocation === undefined ? undefined : normalizeQuoteLocation(medium, incoming.quoteLocation);
    database.prepare(
      `INSERT INTO highlights (id, book_id, text, source_location, location_json, colour, source_created_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(incoming.providerRecordId, bookId, requiredText(incoming.text, "Highlight", 200_000), incoming.location ?? null,
      location ? JSON.stringify(location) : null, normalizeHighlightColour(incoming.colour) ?? null, incoming.createdAt ?? null, pastOrNow(incoming.addedAt, now), now);
    return "highlight";
  }
  if (incoming.note === undefined || idInUse(database, "notes", incoming.providerRecordId)) return undefined;
  let highlightId: string | null = null;
  if (incoming.quoteRecordId) {
    const quote = database.prepare("SELECT id FROM highlights WHERE id = ? AND book_id = ? AND deleted = 0").get(incoming.quoteRecordId, bookId);
    // The reader deleted the quote here; its reflections stay deleted with it.
    if (!quote) return undefined;
    highlightId = incoming.quoteRecordId;
    requireNoteCapacity(database, highlightId, `A passage can have at most ${MAX_NOTES_PER_HIGHLIGHT} active notes`);
  }
  database.prepare(
    `INSERT INTO notes (id, book_id, highlight_id, markdown, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(incoming.providerRecordId, bookId, highlightId, requiredNote(incoming.note), incoming.origin ?? "import", pastOrNow(incoming.addedAt, now), now);
  return "note";
}

/**
 * The organisation a Leaflogue export carries: collections, tags, threads,
 * links between works, status history, pinned quotes and daily media.
 *
 * Containers are matched by id, then by name, so a library's own "Favourites"
 * tag is reused rather than duplicated. Memberships, history and pins are
 * applied only to the works, quotes and reflections this import added:
 * anything already in the library keeps its organisation as the reader left
 * it. Links are added when both works are here and the place is free. A
 * container, link or record the reader deleted here stays deleted.
 */
export function restoreLibraryOrganisation(
  database: DatabaseSync,
  library: ImportLibrary,
  works: ReadonlyMap<string, BookId>,
  added: ReadonlySet<string>,
  now: number,
): void {
  const containers = {
    collections: resolveContainers(database, "collections", library.collections.map(({ description, ...container }) => ({ ...container, extra: description })), now),
    tags: resolveContainers(database, "tags", library.tags.map(({ color, ...container }) => ({ ...container, extra: color })), now),
    threads: resolveContainers(database, "threads", library.threads.map(({ description, ...container }) => ({ ...container, extra: description })), now),
  };
  const touched = new Set<string>();
  for (const membership of library.memberships) {
    if (!added.has(membership.recordId)) continue;
    const owner = ownerOf(database, membership.recordId, works);
    if (!owner) continue;
    for (const id of mapIds(membership.collectionIds, containers.collections)) if (owner.kind === "work") addMembership(database, "collection_books", "collection_id", "book_id", id, owner.id, now, touched, "collections");
    for (const id of mapIds(membership.tagIds, containers.tags)) {
      const table = owner.kind === "work" ? "book_tags" : owner.kind === "highlight" ? "highlight_tags" : "note_tags";
      addMembership(database, table, "tag_id", owner.kind === "work" ? "book_id" : owner.kind === "highlight" ? "highlight_id" : "note_id", id, owner.id, now, touched, "tags");
    }
    for (const [exportedId, id] of mapIdPairs(membership.threadIds, containers.threads)) {
      if (owner.kind === "work") continue;
      const table = owner.kind === "highlight" ? "thread_highlights" : "thread_notes";
      const column = owner.kind === "highlight" ? "highlight_id" : "note_id";
      const threads = database.prepare(`SELECT count(*) AS count FROM ${table} WHERE ${column} = ?`).get(owner.id) as { count: number };
      if (Number(threads.count) >= MAX_THREADS_PER_HIGHLIGHT) continue;
      requireThreadEntryCapacity(database, id);
      const addedAt = pastOrNow(membership.threadAddedAt?.[exportedId], now);
      const result = database.prepare(`INSERT OR IGNORE INTO ${table} (thread_id, ${column}, added_at) VALUES (?, ?, ?)`).run(id, owner.id, addedAt);
      if (Number(result.changes) === 1) touched.add(`threads:${id}`);
    }
  }
  // Existing containers that gained members advance once, as an editor change would.
  for (const key of touched) {
    const [table, id] = key.split(":") as ["collections" | "tags" | "threads", string];
    if (!containers[table].created.has(id)) database.prepare(`UPDATE ${table} SET updated_at = ?, revision = revision + 1 WHERE id = ?`).run(now, id);
  }
  restoreStatusHistory(database, library, works, added);
  restoreWorkLinks(database, library, works, now);
  for (const { bookRecordId, quoteRecordId } of library.pins) {
    const workId = works.get(bookRecordId);
    if (!workId || !added.has(bookRecordId)) continue;
    database.prepare(`UPDATE books SET pinned_highlight_id = ? WHERE id = ? AND EXISTS
      (SELECT 1 FROM highlights WHERE id = ? AND book_id = ? AND deleted = 0)`).run(quoteRecordId, workId, quoteRecordId, workId);
  }
  // A library that never chose its daily media takes the exported choice; a chosen one is kept.
  const daily = getDailyMedia(database);
  if (library.dailyMedia?.length && daily.revision === 0) setDailyMedia(database, library.dailyMedia, 0);
}

type ContainerTable = "collections" | "tags" | "threads";
interface ResolvedContainers { readonly ids: ReadonlyMap<string, string>; readonly created: ReadonlySet<string> }

function resolveContainers(
  database: DatabaseSync, table: ContainerTable,
  incoming: readonly (ImportContainer & { readonly extra: string | undefined })[], now: number,
): ResolvedContainers {
  const label = table === "collections" ? "Collection" : table === "tags" ? "Tag" : "Thread";
  const extraColumn = table === "tags" ? "color" : "description";
  const ids = new Map<string, string>();
  const created = new Set<string>();
  for (const container of incoming) {
    const byId = database.prepare(`SELECT id, deleted_at FROM ${table} WHERE id = ?`).get(container.id) as { id: string; deleted_at: number | null } | undefined;
    if (byId?.deleted_at === null) { ids.set(container.id, byId.id); continue; }
    if (byId || idInUse(database, table, container.id)) continue;
    const name = organizationName(container.name, label, table === "tags" ? 80 : 120);
    const normalized = normalizeOrganizationName(name);
    const byName = database.prepare(`SELECT id FROM ${table} WHERE normalized_name = ? AND deleted_at IS NULL`).get(normalized) as { id: string } | undefined;
    if (byName) { ids.set(container.id, byName.id); continue; }
    if (table === "threads" && Number((database.prepare("SELECT count(*) AS count FROM threads WHERE deleted_at IS NULL").get() as { count: number }).count) >= 100) {
      throw new Error("At most 100 threads are allowed");
    }
    const extra = organizationOptionalText(container.extra, `${label} ${extraColumn}`, table === "tags" ? 32 : table === "collections" ? 2_000 : 1_000);
    database.prepare(`INSERT INTO ${table} (id, name, normalized_name, ${extraColumn}, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(container.id, name, normalized, extra ?? null, pastOrNow(container.createdAt, now), now);
    ids.set(container.id, container.id);
    created.add(container.id);
  }
  return { ids, created };
}

function mapIds(ids: readonly string[] | undefined, containers: ResolvedContainers): string[] {
  return mapIdPairs(ids, containers).map(([, id]) => id);
}

/** Exported container ids paired with the container each stands for here; removed ones drop out. */
function mapIdPairs(ids: readonly string[] | undefined, containers: ResolvedContainers): [string, string][] {
  return (ids ?? []).flatMap((id): [string, string][] => {
    const local = containers.ids.get(id);
    return local ? [[id, local]] : [];
  });
}

/** An exported time is kept when it is a real past moment; anything else becomes the import time. */
export function pastOrNow(value: number | undefined, now: number): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 && value <= now ? value : now;
}

function ownerOf(database: DatabaseSync, recordId: string, works: ReadonlyMap<string, BookId>): { kind: "work" | "highlight" | "note"; id: string } | undefined {
  const work = works.get(recordId);
  if (work) return { kind: "work", id: work };
  if (database.prepare("SELECT 1 FROM highlights WHERE id = ? AND deleted = 0").get(recordId)) return { kind: "highlight", id: recordId };
  if (database.prepare("SELECT 1 FROM notes WHERE id = ? AND deleted = 0").get(recordId)) return { kind: "note", id: recordId };
  return undefined;
}

function addMembership(
  database: DatabaseSync, table: "collection_books" | "book_tags" | "highlight_tags" | "note_tags",
  containerColumn: "collection_id" | "tag_id", ownerColumn: "book_id" | "highlight_id" | "note_id",
  containerId: string, ownerId: string, now: number, touched: Set<string>, containerTable: "collections" | "tags",
): void {
  const count = database.prepare(`SELECT count(*) AS count FROM ${table} WHERE ${ownerColumn} = ?`).get(ownerId) as { count: number };
  if (Number(count.count) >= MAX_SYNC_ORGANIZATION_MEMBERSHIPS) return;
  const result = database.prepare(`INSERT OR IGNORE INTO ${table} (${containerColumn}, ${ownerColumn}, created_at) VALUES (?, ?, ?)`).run(containerId, ownerId, now);
  if (Number(result.changes) === 1) touched.add(`${containerTable}:${containerId}`);
}

/** History is grow-only and keyed by event id, so a repeated import adds nothing. */
function restoreStatusHistory(database: DatabaseSync, library: ImportLibrary, works: ReadonlyMap<string, BookId>, added: ReadonlySet<string>): void {
  const byWork = new Map<BookId, ImportLibrary["statusEvents"][number][]>();
  for (const event of library.statusEvents) {
    const workId = works.get(event.bookId);
    if (!workId || !added.has(event.bookId) || !STATUS_SOURCES.has(event.source) || idInUse(database, "reading_status_events", event.id)) continue;
    byWork.set(workId, [...(byWork.get(workId) ?? []), event]);
  }
  const insert = database.prepare(
    `INSERT INTO reading_status_events (id, book_id, status, source, changed_at, completed_on, book_revision) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const [workId, events] of byWork) {
    requireStatusHistoryCapacity(database, [workId], events.length);
    for (const event of events) {
      insert.run(event.id, workId, event.status, event.source, event.changedAt, validateCompletionDate(event.completedOn) ?? null, event.bookRevision);
    }
  }
}

/**
 * A link is added when both works are here, it was never deleted here, and
 * its place is free: an episode already in another show, or two works
 * already linked the same way, keep what this library has.
 */
function restoreWorkLinks(database: DatabaseSync, library: ImportLibrary, works: ReadonlyMap<string, BookId>, now: number): void {
  const mediumOf = database.prepare("SELECT medium FROM books WHERE id = ? AND deleted_at IS NULL");
  for (const incoming of library.workLinks) {
    const fromWorkId = works.get(incoming.fromWorkId);
    const toWorkId = works.get(incoming.toWorkId);
    if (!fromWorkId || !toWorkId || idInUse(database, "work_links", incoming.id)) continue;
    const from = mediumOf.get(fromWorkId) as { medium: WorkMedium } | undefined;
    const to = mediumOf.get(toWorkId) as { medium: WorkMedium } | undefined;
    if (!from || !to) continue;
    let link: NewWorkLink;
    try {
      link = normalizeWorkLinkBetween({ ...incoming, fromWorkId, toWorkId }, from.medium, to.medium);
    } catch {
      continue; // A work whose medium changed here no longer fits the link.
    }
    if (workLinkSlotHolders(link, to.medium, liveLinksInto(database, link.toWorkId)).length > 0) continue;
    const createdAt = pastOrNow(incoming.createdAt, now);
    database.prepare(
      `INSERT INTO work_links (id, kind, from_work_id, to_work_id, season, number, disc, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(incoming.id, link.kind, link.fromWorkId, link.toWorkId, link.season ?? null, link.number ?? null, link.disc ?? null, link.position ?? null, createdAt, now);
  }
}
