import type {
  Book,
  BookContents,
  BookId,
  Highlight,
  HighlightId,
  HighlightMutationResult,
  LibraryDuplicates,
  LibraryExportDocument,
  LibraryStatistics,
  Note,
  NoteMembership,
  ReadingStatus,
  ReadingStatusEvent,
  TagId,
  Thread,
  ThreadHighlightMembership,
  ThreadId,
  Work,
  WorkContents,
  WorkDetailsByMedium,
  WorkLink,
  WorkMedium,
} from "@leaflogue/contracts";
import { WORK_MEDIA } from "@leaflogue/contracts";
import { groupBy } from "./group-by";
import { bookAsWork } from "./works";

/**
 * A library as a hosted backend's rows (the same from apps/server and
 * Convex), and how they become the document the desktop computes statistics
 * and duplicates from. The web client and apps/server both build it here, so
 * they always count the same way.
 */

export interface WireBook {
  readonly id: BookId;
  readonly title: string;
  readonly authors: readonly string[];
  readonly description?: string;
  readonly publisher?: string;
  readonly series?: string;
  readonly seriesNumber?: string;
  readonly language?: string;
  readonly isbn13?: string;
  readonly coverUrl?: string;
  /** Left out for books; Convex's work reads name every other medium. */
  readonly medium?: WorkMedium;
  readonly releaseYear?: number;
  readonly details?: WorkDetailsByMedium[WorkMedium];
  /** The quote kept at the top of the work, when one is pinned. */
  readonly pinnedHighlightId?: HighlightId;
  readonly status: ReadingStatus;
  readonly completedOn?: string;
  readonly archived: boolean;
  readonly deletedAt?: number;
  readonly highlightCount?: number;
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** A raw row from `reading:listHighlights`, with its quote location when it has one. */
export interface WireHighlightRow extends HighlightMutationResult {
  readonly archived: boolean;
  readonly deletedAt?: number;
}

/** A raw row from `reading:listNotes`. */
export interface WireNoteRow extends Note {
  readonly deletedAt?: number;
}

export interface WireThread {
  readonly id: ThreadId;
  readonly name: string;
  readonly description?: string;
  readonly passageCount: number;
  readonly revision: number;
  readonly updatedAt: number;
  readonly createdAt?: number;
}

const OPTIONAL_BOOK_FIELDS = ["description", "publisher", "series", "seriesNumber", "language", "isbn13", "coverUrl", "completedOn"] as const;

/** Only the fields a `Book` has: the wire shape also carries counts and memberships. */
export function toBook(book: WireBook, highlightCount = book.highlightCount ?? 0): Book {
  const details: Partial<Record<typeof OPTIONAL_BOOK_FIELDS[number], string>> = {};
  for (const key of OPTIONAL_BOOK_FIELDS) if (book[key] !== undefined) details[key] = book[key];
  return {
    id: book.id,
    title: book.title,
    authors: book.authors,
    ...details,
    status: book.status,
    archived: book.archived,
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
    revision: book.revision,
    highlightCount,
  };
}

/**
 * A row as a work of its medium. Books keep every book field; another medium
 * leaves out what only books have, and a song has no status of its own, as
 * the desktop's works do. An episode has one: watched or not.
 */
export function toWork(wire: WireBook, highlightCount = wire.highlightCount ?? 0): Work {
  return bookAsWork(toBook(wire, highlightCount), {
    medium: wire.medium ?? "book",
    details: wire.details ?? {},
    ...(wire.releaseYear !== undefined ? { releaseYear: wire.releaseYear } : {}),
    ...(wire.pinnedHighlightId !== undefined ? { pinnedHighlightId: wire.pinnedHighlightId } : {}),
  });
}

export function toHighlight(result: HighlightMutationResult, notes: readonly Note[]): Highlight {
  return {
    id: result.id,
    bookId: result.bookId,
    text: result.text,
    ...(result.colour !== undefined ? { colour: result.colour } : {}),
    ...(result.sourceLocation !== undefined ? { sourceLocation: result.sourceLocation } : {}),
    ...(result.location !== undefined ? { location: result.location } : {}),
    ...(result.sourceCreatedAt !== undefined ? { sourceCreatedAt: result.sourceCreatedAt } : {}),
    createdAt: result.createdAt,
    updatedAt: result.updatedAt,
    revision: result.revision,
    notes,
  };
}

// The backend does not keep when a thread was created; its last change is the closest it has.
export function toThread(thread: WireThread): Thread {
  return {
    id: thread.id,
    name: thread.name,
    ...(thread.description !== undefined ? { description: thread.description } : {}),
    passageCount: thread.passageCount,
    createdAt: thread.createdAt ?? thread.updatedAt,
    updatedAt: thread.updatedAt,
    revision: thread.revision,
  };
}

function byTime<T extends { readonly createdAt: number; readonly id: string }>(a: T, b: T): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function plainNote(note: WireNoteRow): Note {
  return {
    id: note.id,
    bookId: note.bookId,
    ...(note.highlightId ? { highlightId: note.highlightId } : {}),
    markdown: note.markdown,
    origin: note.origin,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    revision: note.revision,
  };
}

/** Group a book's live passages and notes the way the desktop orders them. */
export function assembleContents(book: WireBook, highlightRows: readonly WireHighlightRow[], noteRows: readonly WireNoteRow[]): BookContents {
  const notes = noteRows.filter((note) => note.deletedAt === undefined).map(plainNote).sort(byTime);
  const byHighlight = new Map<string, Note[]>();
  const standaloneNotes: Note[] = [];
  for (const note of notes) {
    if (note.highlightId) byHighlight.set(note.highlightId, [...(byHighlight.get(note.highlightId) ?? []), note]);
    else standaloneNotes.push(note);
  }
  const highlights: Highlight[] = highlightRows
    .filter((row) => !row.archived && row.deletedAt === undefined)
    .sort((a, b) => (a.sourceCreatedAt ?? a.createdAt) - (b.sourceCreatedAt ?? b.createdAt) || byTime(a, b))
    .map((row) => toHighlight(row, byHighlight.get(row.id) ?? []));
  return { book: toBook(book, highlights.length), highlights, standaloneNotes };
}

/** The same, for a work of any medium. */
export function assembleWorkContents(work: WireBook, highlightRows: readonly WireHighlightRow[], noteRows: readonly WireNoteRow[]): WorkContents {
  const { highlights, standaloneNotes } = assembleContents(work, highlightRows, noteRows);
  return { work: toWork(work, highlights.length), highlights, standaloneNotes };
}

/** Reflections with a tag or a thread, each once, as the desktop's export lists them. */
function noteMemberships(notes: readonly WireNoteRow[], tagRows: HostedLibraryRows["noteTags"], threadRows: HostedLibraryRows["threadNotes"]): NoteMembership[] {
  const tags = groupBy(tagRows, (row) => row.noteId);
  const threads = groupBy(threadRows, (row) => row.noteId);
  return notes.filter((note) => note.deletedAt === undefined && !note.highlightId && (tags.has(note.id) || threads.has(note.id)))
    .map((note) => ({
      workId: note.bookId, noteId: note.id, revision: note.revision,
      tagIds: (tags.get(note.id) ?? []).map(({ tagId }) => tagId).sort(),
      threadIds: (threads.get(note.id) ?? []).map(({ threadId }) => threadId).sort(),
    }));
}

type Deletable<T> = T & { readonly deletedAt?: number };

/** Every row statistics and duplicates read, deleted ones included. */
export interface HostedLibraryRows {
  readonly books: readonly WireBook[];
  readonly highlights: readonly WireHighlightRow[];
  readonly notes: readonly WireNoteRow[];
  readonly readingStatusEvents: readonly (Omit<ReadingStatusEvent, "bookRevision"> & { readonly bookRevision?: number })[];
  readonly threads: readonly Deletable<Omit<WireThread, "passageCount">>[];
  readonly threadHighlights: readonly Deletable<ThreadHighlightMembership>[];
  readonly workLinks: readonly Deletable<WorkLink>[];
  readonly noteTags: readonly { readonly noteId: string; readonly tagId: TagId }[];
  readonly threadNotes: readonly { readonly noteId: string; readonly threadId: ThreadId }[];
  readonly librarySettings: readonly { readonly key: string; readonly value: readonly WorkMedium[] }[];
}

/** What the pages show that counts the whole library, as `browse:overview` answers it. */
export interface LibraryOverview {
  readonly statistics: LibraryStatistics;
  readonly duplicates: LibraryDuplicates;
}

/**
 * The document the desktop's export writes, with only what statistics and
 * duplicates read filled in: books and other works with their passages and
 * notes, reading-status events, threads and the quotes in them. Deleted rows
 * are left out; archived ones stay, as on the desktop.
 */
export function hostedLibraryDocument(rows: HostedLibraryRows): LibraryExportDocument {
  const highlightsByBook = groupBy(rows.highlights, (row) => row.bookId);
  const notesByBook = groupBy(rows.notes, (row) => row.bookId);
  const live = rows.books.filter((book) => book.deletedAt === undefined);
  const liveIds = new Set(live.map(({ id }) => id));
  const rowsOf = (book: WireBook) => [book, highlightsByBook.get(book.id) ?? [], notesByBook.get(book.id) ?? []] as const;
  // As in the desktop's export, `books` holds books and `works` every other medium.
  const isBook = (book: WireBook) => (book.medium ?? "book") === "book";
  return {
    format: "leaflogue-library",
    formatVersion: 5,
    exportedAt: new Date().toISOString(),
    works: live.filter((book) => !isBook(book)).map((book) => assembleWorkContents(...rowsOf(book))),
    // A link counts while both its works are live, as on the desktop.
    workLinks: rows.workLinks.filter((link) => link.deletedAt === undefined && liveIds.has(link.fromWorkId) && liveIds.has(link.toWorkId))
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out: only live links are kept.
      .map(({ deletedAt, ...link }) => link as WorkLink),
    noteMemberships: noteMemberships(rows.notes, rows.noteTags, rows.threadNotes),
    dailyMedia: { media: rows.librarySettings.find(({ key }) => key === "daily.media")?.value ?? WORK_MEDIA },
    books: live.filter(isBook).map((book) => assembleContents(...rowsOf(book))),
    collections: [],
    tags: [],
    organizations: [],
    readingStatusEvents: rows.readingStatusEvents.map((event) => ({ ...event, bookRevision: event.bookRevision ?? 0 })),
    // Statistics count threads; how many passages each holds is not exported.
    threads: rows.threads.filter((thread) => thread.deletedAt === undefined).map((thread): Thread => toThread({ ...thread, passageCount: 0 })),
    // Statistics look for threads whose quotes span media.
    threadHighlightMemberships: rows.threadHighlights.filter((row) => row.deletedAt === undefined)
      .map(({ threadId, highlightId, addedAt }) => ({ threadId, highlightId, addedAt })),
    dailySelections: [],
  };
}
