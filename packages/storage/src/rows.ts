import type {
  Book,
  BookId,
  Collection,
  CollectionId,
  DailySelection,
  DailySelectionId,
  HighlightId,
  ImportSourceProfile,
  Note,
  NoteId,
  ReadingStatus,
  ReadingStatusEvent,
  ReadingStatusEventId,
  ReadingStatusSource,
  Tag,
  TagId,
  Thread,
  ThreadId,
} from "@leaflogue/contracts";
import {
  isUuid,
} from "@leaflogue/contracts";

export interface BookRow {
  id: string;
  title: string;
  authors_json: string;
  description: string | null;
  publisher: string | null;
  series: string | null;
  series_number: string | null;
  language: string | null;
  isbn13: string | null;
  cover_url: string | null;
  status: ReadingStatus;
  completed_on: string | null;
  archived: number;
  created_at: number;
  updated_at: number;
  revision: number;
  highlight_count: number;
}

export interface HighlightRow {
  location_json?: string | null;
  colour: import("@leaflogue/contracts").HighlightColour | null;
  id: string;
  book_id: string;
  text: string;
  source_location: string | null;
  source_created_at: number | null;
  created_at: number;
  updated_at: number;
  revision: number;
}

export interface ReadingStatusEventRow {
  id: string;
  book_id: string;
  status: ReadingStatus;
  source: ReadingStatusSource;
  changed_at: number;
  completed_on: string | null;
  book_revision: number;
}

export interface NoteRow {
  id: string;
  book_id: string;
  highlight_id: string | null;
  markdown: string;
  origin: "reader" | "import" | "ai";
  created_at: number;
  updated_at: number;
  revision: number;
}

export interface CollectionRow {
  id: string;
  name: string;
  description: string | null;
  book_count: number;
  created_at: number;
  updated_at: number;
  revision: number;
}

export interface TagRow {
  id: string;
  name: string;
  color: string | null;
  book_count: number;
  highlight_count: number;
  created_at: number;
  updated_at: number;
  revision: number;
}

export interface ThreadRow {
  id: string;
  name: string;
  description: string | null;
  passage_count: number;
  created_at: number;
  updated_at: number;
  revision: number;
}

export interface DailySelectionRow {
  id: string;
  local_day: string;
  timezone: string;
  highlight_id: string | null;
  candidate_digest: string;
  recent_highlight_ids_json: string;
  selected_at: number;
  updated_at: number;
  revision: number;
  created_at?: number;
}

export interface DailyCandidateRow {
  readonly id: HighlightId;
  readonly bookId: BookId;
}

export interface ThreadPassageRow {
  colour: import("@leaflogue/contracts").HighlightColour | null;
  highlight_id: string;
  added_at: number;
  book_id: string;
  text: string;
  source_location: string | null;
  book_title: string;
  authors_json: string;
}

export interface ConflictRow {
  id: string;
  source_name: string;
  book_title: string;
  highlight_id: string | null;
  base_json: string;
  local_json: string;
  incoming_json: string;
  created_at: number;
}

export interface SyncConflictRow {
  id: string;
  entity_type: "highlight" | "note";
  entity_id: string;
  book_id: string;
  losing_body: string;
  losing_device_id: string | null;
  created_at: number;
}

export type StoredImportSourceProfile = ImportSourceProfile & {
  readonly pathHintHash?: string;
};

export interface SourceAnnotationLink {
  readonly source_fingerprint: string;
  readonly canonical_json: string;
  readonly highlight_id: string | null;
  readonly note_id: string | null;
  readonly attached_note_id: string | null;
  readonly detached: number;
}

export function mapCollection(row: CollectionRow): Collection {
  return {
    id: row.id as CollectionId,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    bookCount: Number(row.book_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

export function mapTag(row: TagRow): Tag {
  return {
    id: row.id as TagId,
    name: row.name,
    ...(row.color ? { color: row.color } : {}),
    bookCount: Number(row.book_count),
    highlightCount: Number(row.highlight_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

export function mapThread(row: ThreadRow): Thread {
  return {
    id: row.id as ThreadId,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    passageCount: Number(row.passage_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

export function mapDailySelection(row: DailySelectionRow): DailySelection {
  if (!isUuid(row.id)) throw new Error("Stored daily selection identifier is invalid");
  const recent = JSON.parse(row.recent_highlight_ids_json) as unknown;
  if (!Array.isArray(recent) || recent.length > 7 ||
      !recent.every((id) => typeof id === "string" && isUuid(id))) {
    throw new Error("Stored daily selection history is invalid");
  }
  return {
    id: row.id as DailySelectionId,
    localDay: row.local_day,
    timezone: row.timezone,
    ...(row.highlight_id ? { highlightId: row.highlight_id as HighlightId } : {}),
    candidateDigest: row.candidate_digest,
    recentHighlightIds: recent as HighlightId[],
    selectedAt: row.selected_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

export function mapReadingStatusEvent(row: ReadingStatusEventRow): ReadingStatusEvent {
  return {
    id: row.id as ReadingStatusEventId,
    bookId: row.book_id as BookId,
    status: row.status,
    source: row.source,
    changedAt: row.changed_at,
    ...(row.completed_on ? { completedOn: row.completed_on } : {}),
    bookRevision: row.book_revision,
  };
}

export function mapBook(row: BookRow): Book {
  const authors = parseAuthors(row.authors_json, row.id);
  return {
    id: row.id as BookId,
    title: row.title,
    authors,
    ...(row.description ? { description: row.description } : {}),
    ...(row.publisher ? { publisher: row.publisher } : {}),
    ...(row.series ? { series: row.series } : {}),
    ...(row.series_number ? { seriesNumber: row.series_number } : {}),
    ...(row.language ? { language: row.language } : {}),
    ...(row.isbn13 ? { isbn13: row.isbn13 } : {}),
    ...(row.cover_url ? { coverUrl: row.cover_url } : {}),
    status: row.status,
    ...(row.completed_on ? { completedOn: row.completed_on } : {}),
    archived: row.archived === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
    highlightCount: row.highlight_count,
  };
}

export function parseAuthors(json: string, bookId: string): string[] {
  const authors = JSON.parse(json) as unknown;
  if (!Array.isArray(authors) || !authors.every((author) => typeof author === "string")) {
    throw new Error(`Book ${bookId} has invalid authors`);
  }
  return authors;
}

export function mapNote(row: NoteRow): Note {
  return {
    id: row.id as NoteId,
    bookId: row.book_id as BookId,
    ...(row.highlight_id ? { highlightId: row.highlight_id as HighlightId } : {}),
    markdown: row.markdown,
    origin: row.origin,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

/**
 * Book-facing reads see books only (ADR 0010). The root table holds every
 * medium, so sync and the work APIs read it without this predicate.
 */
export const BOOKS_ONLY = "books.medium = 'book'";

export const bookSelect = `SELECT books.*,
  (SELECT count(*) FROM highlights
   WHERE highlights.book_id = books.id AND highlights.deleted = 0 AND highlights.archived = 0)
  AS highlight_count
  FROM books`;
